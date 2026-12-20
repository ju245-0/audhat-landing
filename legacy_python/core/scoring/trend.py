"""상담가 추이 그래프의 자료 계산: 세션(시도)마다 활동 점수, 세션 총점, 청각 요소별 값, 반응시간 중앙값을 모은다.

- 점수는 저장된 값이 아니라 볼 때마다 원자료(scoring.json)와 상담가 정정에서 현재 채점 설정(audhat_config.yaml)으로 다시 계산한다
  (core.scoring.session.evaluate). 가중치가 바뀌면 과거 기록도 새 기준으로 보인다. 계산이 느릴 때를 위해 (파일 수정 시각, 설정 해시)가
  같으면 이전 계산 결과를 쓰고, 설정 파일이 바뀌면 다시 계산한다.
- 엔진 점수 S는 이미 0~100이라 따로 정규화하지 않는다. allocation_score는 쓰지 않는다.
- 일반 기록만 쓴다(테스트 모드 기록은 넣지 않는다).
- 세션 = 하루 흐름 세션(flow/)이다. 통합 이전의 옛 기록(하루 흐름 세션이 없는 활동 기록)은 같은 날짜끼리 묶어 "이전 기록" 세션 하나로 본다.
- 점수가 없는 활동(지시키 누르기 정렬 실패, 음성 인식 신뢰도 부족, 음원 팩 오류, 원자료가 없는 옛 기록, 중단으로 기록이 없는 활동)은
  그 세션에서 점을 찍지 않고 세션 총점 평균에서도 뺀다. 일부만 끝낸 활동(partial)은 완료한 문항만으로 계산해 포함하고 "일부 완료"로 표시한다.
"""
from __future__ import annotations

import hashlib
import json
import statistics
from calendar import monthrange
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional

from core.integration import config as integration_config
from core.integration.storage import DATA_DIR, IntegrationStore, ReportRepository
from core.scoring import records
from core.constructs import indicators as construct_indicators
from core.constructs import matrix as construct_matrix
from core.constructs.element_scores import element_scores
from core.scoring.engine import APP_TO_CONFIG, ELEMENT_KEYS, load_config
from core.scoring.session import evaluate
from core.store.flow_sessions import FlowSessionRepository

APP_ACTIVITIES = ("voice_response", "cheonggi_baekgi", "dictation", "recall_answer", "song_word")
NEW_ACTIVITIES = construct_indicators.NEW_ACTIVITIES  # [v2] 청기백기, 모양 방향 바꾸기, 소음 속 듣기(테스트·시연 기록에서 나온다)
CATALOG_OF_APP = construct_indicators.CATALOG_OF_APP
BUTTON_ACTIVITIES = ("voice_response", "cheonggi_baekgi", "song_word")  # 반응시간(누름 기준)을 점수와 별도로 보여 주는 활동
INSUFFICIENT = "자료 부족"

KIND_NORMAL, KIND_TEST, KIND_DEMO = "normal", "test", "demo"
FLOW_MODE_OF_KIND = {KIND_NORMAL: "daily", KIND_TEST: "test", KIND_DEMO: "demo"}  # flow 세션 기록의 mode 값
KIND_LABELS = {KIND_NORMAL: "일반", KIND_TEST: "테스트", KIND_DEMO: "시연"}

_cache: dict[str, tuple[tuple, "ActivityPoint"]] = {}


def record_kind(payload: dict) -> str:
    """활동 결과 사본(result.json)이 어느 기록인지: 시연(demo_mode) > 테스트(test_mode) > 일반."""
    if payload.get("demo_mode"):
        return KIND_DEMO
    if payload.get("test_mode"):
        return KIND_TEST
    return KIND_NORMAL


def clear_cache() -> None:
    _cache.clear()


def config_hash(cfg: dict) -> str:
    """채점 설정 내용의 해시. 설정 파일을 고치면 값이 바뀌어 캐시된 점수를 쓰지 않고 다시 계산한다."""
    return hashlib.sha256(json.dumps(cfg, sort_keys=True, default=str, ensure_ascii=False).encode("utf-8")).hexdigest()[:16]


@dataclass
class ActivityPoint:
    activity_id: str
    score: Optional[float]               # 0~100. 없으면 점을 찍지 않는다
    reason: Optional[str] = None         # 점수가 없는 이유(자료 부족 사유)
    partial: bool = False                # 일부 완료(완료한 문항만으로 계산)
    corrected: bool = False              # 상담가 정정이 반영됨
    status: str = ""
    started: str = ""                    # 활동 세션 시작 시각(같은 활동이 한 세션에 여러 번이면 가장 나중 것을 쓴다)
    L: dict = field(default_factory=dict)  # 요소별 오류 부담(점수가 있을 때만)
    X: dict = field(default_factory=dict)  # 요소별 최대 가능 부담
    rts: list = field(default_factory=list)  # 반응시간(ms, 버튼 활동만)
    indicators: dict = field(default_factory=dict)  # [v2] 지표값(config/activity_indicators.json의 지표 id). 요소 점수의 재료
    level: str = ""  # [v2] 플레이한 난이도 표시("v1_default" 또는 "레벨 3"). 단계가 다른 값은 바로 비교하지 않는다


@dataclass
class SessionPoint:
    key: str
    session_id: str
    date: str                            # YYYY-MM-DD
    order: int                           # 그날의 세션 순서(1부터). 옛 기록은 0
    kind: str                            # "flow" | "legacy"
    started_at: str
    status: str = ""
    activities: dict = field(default_factory=dict)  # activity_id -> ActivityPoint

    @property
    def scored(self) -> list:
        return [a for a in self.activities.values() if a.score is not None]

    @property
    def total(self) -> Optional[float]:
        """세션 총점 = 점수가 있는 활동 점수의 평균(활동마다 같은 비중)."""
        scored = self.scored
        return sum(a.score for a in scored) / len(scored) if scored else None

    @property
    def partial_any(self) -> bool:
        return any(a.partial for a in self.scored)

    @property
    def corrected_any(self) -> bool:
        return any(a.corrected for a in self.scored)

    def elements(self, cfg: dict) -> dict:
        """요소별 {"score", "index", "R"}. 요소 점수 = 정규화한 지표값의 가중 평균(core/constructs/element_scores.py). 가중치 미설정·자료 없음은 None(점을 찍지 않는다).
        index는 점수와 같은 값(높을수록 좋음), R = 1 - 점수/100은 옛 화면 호환용이다."""
        indicators = {CATALOG_OF_APP.get(aid, aid): point.indicators for aid, point in self.activities.items() if point.score is not None and point.indicators}
        result = element_scores(indicators, cfg)
        out = {}
        for key in ELEMENT_KEYS:
            r = result.get(key)
            out[key] = None if not r or r["status"] != "ok" else {"score": r["score"], "index": r["score"], "R": 1 - r["score"] / 100}
        return out

    def rt_median(self, activity_id: str) -> Optional[float]:
        point = self.activities.get(activity_id)
        return statistics.median(point.rts) if point and point.rts else None


def session_label(point: SessionPoint, style: str | None = None) -> str:
    """가로축 이름. config.GRAPH_SESSION_LABEL: "date-order" = 10/29-1, "date" = 10/29(하루 한 세션 운영 때)."""
    style = style or integration_config.GRAPH_SESSION_LABEL
    day = f"{int(point.date[5:7])}/{int(point.date[8:10])}"
    if point.kind == "legacy":
        return f"{day} 이전"
    return f"{day}-{point.order}" if style == "date-order" else day


def session_title(point: SessionPoint) -> str:
    """점에 마우스를 올렸을 때 보이는 세션 이름."""
    base = f"{point.date} " + ("이전 기록" if point.kind == "legacy" else f"{point.order}번째 세션")
    return f"{base} ({point.session_id})" if point.kind == "flow" else base


# ------------------------------------------------------------------ 활동 하나의 점수 계산(캐시)
def _signature(folder: Path, cfg_hash: str) -> tuple:
    names = ["result.json"]
    number = 1
    while (folder / records.record_name(number)).exists():
        names += [records.record_name(number), records.corrections_name(number)]
        number += 1
    stamp = []
    for name in names:
        path = folder / name
        try:
            stat = path.stat()
            stamp.append((name, stat.st_mtime_ns, stat.st_size))
        except OSError:
            stamp.append((name, None, None))
    return (cfg_hash, tuple(stamp))


def activity_point(cfg: dict, cfg_hash: str, folder: Path, payload: dict, app_activity: str, use_cache: bool = True) -> Optional[ActivityPoint]:
    """활동 세션 하나의 점수. 원자료(scoring.json)가 없는 옛 기록은 None(계산할 수 없으므로 점을 찍지 않는다)."""
    key = str(folder)
    signature = _signature(folder, cfg_hash)
    if use_cache and key in _cache and _cache[key][0] == signature:
        return _cache[key][1]
    parts = records.load_records(folder)
    if not parts:
        return _new_activity_point(folder, payload, app_activity) if app_activity in NEW_ACTIVITIES else None
    evaluations = []
    for part, record in parts:
        corrections = records.effective_corrections(records.load_correction_log(folder, part))
        evaluations.append(evaluate(cfg, record, corrections))
    scored = [ev for ev in evaluations if ev["score"] and not ev["insufficient"]]
    status = str(payload.get("status") or "")
    started = str(payload.get("started_at") or "")
    if scored:
        score = sum(ev["score"]["S"] for ev in scored) / len(scored)  # 노래는 곡마다 점수를 내고 평균한다
        point = ActivityPoint(
            app_activity, score, None, partial=status == "partial", corrected=any(ev["corrections_applied"] for ev in scored), status=status, started=started,
            L={k: sum((ev["elements"]["L"] or {}).get(k, 0.0) for ev in scored) for k in ELEMENT_KEYS},
            X={k: sum((ev["elements"]["X"] or {}).get(k, 0.0) for ev in scored) for k in ELEMENT_KEYS},
            rts=[v for ev in scored if not ev["rt"].get("record_only") for v in ev["d"]["rt"]] if app_activity in BUTTON_ACTIVITIES else [],
            indicators=construct_indicators.from_evaluations(CATALOG_OF_APP[app_activity], scored), level=level_label(payload))
    else:
        reasons = [ev["insufficient"] for ev in evaluations if ev["insufficient"]]
        point = ActivityPoint(app_activity, None, reasons[0] if reasons else INSUFFICIENT, partial=status == "partial", status=status, started=started,
                              level=level_label(payload))
    _cache[key] = (signature, point)
    return point


def level_label(payload: dict) -> str:
    """플레이한 난이도 표시: 기록의 settings_snapshot.difficulty(프리셋 이름 또는 레벨)."""
    snap = ((payload or {}).get("settings_snapshot") or {}).get("difficulty") or {}
    if snap.get("level") is not None:
        return f"레벨 {snap['level']}"
    return str(snap.get("preset") or "")


def _new_activity_point(folder: Path, payload: dict, app_activity: str) -> Optional[ActivityPoint]:
    """새 활동은 채점 기록(scoring.json) 대신 시행 기록(trials.json)에서 지표를 계산한다. 점수(활동 점수) = 정확도."""
    from core.integration.schema import CommonTrial

    path = folder / "trials.json"
    if not path.is_file():
        return None
    try:
        trials = [CommonTrial.from_dict(t) for t in json.loads(path.read_text(encoding="utf-8"))]
    except (OSError, ValueError, TypeError):
        return None
    indicators = construct_indicators.from_trials(app_activity, trials)
    accuracy = indicators.get("accuracy")
    status = str(payload.get("status") or "")
    rts = [t.response_delay_sec * 1000 for t in trials if t.response_delay_sec is not None and not t.invalid and not (t.detail or {}).get("practice")]
    return ActivityPoint(app_activity, accuracy, None if accuracy is not None else INSUFFICIENT, partial=status == "partial", status=status,
                         started=str(payload.get("started_at") or ""), rts=rts, indicators=indicators, level=level_label(payload))


# ------------------------------------------------------------------ 세션 모으기
def _started(payload: dict) -> str:
    return str(payload.get("started_at") or "")


def build_sessions(user_id: str, data_dir: Path = DATA_DIR, cfg: dict | None = None, use_cache: bool = True,
                   kind: str = KIND_NORMAL) -> list[SessionPoint]:
    """한 계정의 세션 목록(시작 시각순). kind: "normal" 일반 기록만, "test" 테스트 모드(0000) 기록만, "demo" 시연 모드(0001) 기록만.
    세 기록은 저장 위치가 달라 data_dir로 나뉘고, 표시(mode, test_mode, demo_mode)도 한 번 더 걸러서 섞이지 않게 한다.
    점수가 없는 세션도 자리는 남는다(점만 없다)."""
    cfg = cfg or load_config()
    cfg_hash = config_hash(cfg)
    data_dir = Path(data_dir)
    wanted_mode = FLOW_MODE_OF_KIND[kind]
    flow_sessions = [s for s in FlowSessionRepository(data_dir).list_sessions(user_id) if (s.get("mode") or "daily") == wanted_mode]
    by_id: dict[str, SessionPoint] = {}
    per_day: dict[str, int] = {}
    for record in sorted(flow_sessions, key=lambda s: (s.get("started_at") or "", s.get("session_id", ""))):
        day = str(record.get("date") or str(record.get("started_at") or "")[:10])
        per_day[day] = per_day.get(day, 0) + 1
        by_id[record["session_id"]] = SessionPoint(
            key=record["session_id"], session_id=record["session_id"], date=day, order=per_day[day], kind="flow",
            started_at=str(record.get("started_at") or ""), status=str(record.get("status") or ""))
    legacy: dict[str, SessionPoint] = {}
    repository = ReportRepository(IntegrationStore(data_dir), include_test=kind != KIND_NORMAL)  # 일반 조회는 테스트·시연 기록을 빼고 준다
    for app_activity in APP_ACTIVITIES + NEW_ACTIVITIES:
        for day, folder, payload in repository.session_folders(user_id, app_activity):
            if record_kind(payload) != kind:
                continue
            point = activity_point(cfg, cfg_hash, folder, payload, app_activity, use_cache)
            owner = by_id.get(payload.get("day_session_id") or "")
            if owner is None:  # 통합 이전의 옛 기록: 같은 날짜끼리 한 세션으로 묶는다
                owner = legacy.get(day)
                if owner is None:
                    owner = legacy[day] = SessionPoint(key=f"legacy:{day}", session_id=f"legacy:{day}", date=day, order=0, kind="legacy",
                                                       started_at=_started(payload), status="legacy")
                owner.started_at = min(filter(None, [owner.started_at, _started(payload)]), default=owner.started_at)
            if point is not None:
                previous = owner.activities.get(app_activity)
                if previous is None or point.started >= previous.started:
                    owner.activities[app_activity] = point
    sessions = list(by_id.values()) + list(legacy.values())
    return sorted(sessions, key=lambda s: (s.started_at or s.date, s.session_id))


# ------------------------------------------------------------------ 가로축 칸 만들기
@dataclass
class Slot:
    label: str
    date: str
    point: Optional[SessionPoint]        # None이면 그날은 활동 없음


def month_options(sessions: list[SessionPoint], today: date, span: int = 12) -> list[tuple[int, int]]:
    """고를 수 있는 달(오래된 달 -> 이번 달). 기록이 없는 달도 고를 수 있다(최근 span개월과 첫 기록이 있는 달부터)."""
    first = date(today.year, today.month, 1)
    for _ in range(span - 1):
        first = (first - timedelta(days=1)).replace(day=1)
    dated = [date.fromisoformat(s.date) for s in sessions if s.date]
    if dated:
        earliest = min(dated)
        first = min(first, date(earliest.year, earliest.month, 1))
    months, current = [], first
    end = date(today.year, today.month, 1)
    while current <= end:
        months.append((current.year, current.month))
        current = (current.replace(day=28) + timedelta(days=4)).replace(day=1)
    return months


def _days(start: date, end: date):
    day = start
    while day <= end:
        yield day
        day += timedelta(days=1)


def axis_slots(sessions: list[SessionPoint], mode: str, today: date, month: tuple[int, int] | None = None, style: str | None = None) -> list[Slot]:
    """mode: "active" = 활동한 날만(세션 점만 순서대로), "all" = 전부(기간 안의 모든 날짜; 세션이 없는 날은 "활동 없음" 한 칸).
    month가 있으면 그 달만(이번 달은 오늘까지만, 오늘 이후 날짜는 표시하지 않는다). month가 None이면 "처음부터"(첫 기록일 ~ 오늘)."""
    in_range = sessions
    if month is not None:
        in_range = [s for s in sessions if s.date[:7] == f"{month[0]:04d}-{month[1]:02d}"]
    ordered = sorted(in_range, key=lambda s: (s.started_at or s.date, s.session_id))
    if mode == "active":
        return [Slot(session_label(s, style), s.date, s) for s in ordered if date.fromisoformat(s.date) <= today]
    if month is not None:
        start = date(month[0], month[1], 1)
        end = min(date(month[0], month[1], monthrange(month[0], month[1])[1]), today)
    else:
        dated = [date.fromisoformat(s.date) for s in ordered]
        if not dated:
            return []
        start, end = min(dated), max(today, max(dated))
    by_day: dict[str, list[SessionPoint]] = {}
    for s in ordered:
        by_day.setdefault(s.date, []).append(s)
    slots: list[Slot] = []
    for day in _days(start, end):
        key = day.isoformat()
        if key in by_day:
            slots += [Slot(session_label(s, style), key, s) for s in by_day[key]]
        else:
            slots.append(Slot(f"{day.month}/{day.day} 활동 없음", key, None))
    return slots


def now_date() -> date:
    return datetime.now().date()
