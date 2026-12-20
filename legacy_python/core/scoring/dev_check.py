"""개발용 "기록 저장(검증)" 화면의 계산부(audhat_record_check.html의 동작을 파이썬으로). 개발 모드에서만 쓴다.

입력 문자열 파싱 -> 엔진 입력(raw) -> 자동 분류 -> 점수. 앱 본체와 같은 core.scoring.session 코드를 쓰므로,
여기서 보이는 결과가 앱이 실제로 저장하는 결과와 같은 규칙이다.
"""
from __future__ import annotations

import os
import re
import sys
from typing import Sequence

from core.scoring import classifiers as cl
from core.scoring.engine import APP_TO_CONFIG
from core.scoring.session import evaluate

DEV_FLAG = "--dev"
DEV_ENV = "AUDHAT_DEV"
CONFIG_TO_APP = {v: k for k, v in APP_TO_CONFIG.items()}
ACT_ORDER = ("voice_react", "song_word", "flag_game", "repeat_say", "memory_answer")

# audhat_record_check.html의 예시 입력(그대로)
SAMPLES = {
    "voice_react": {"ref": "A", "win": 800, "late": 1000, "utt": "A 0\nB 3000\nB 6000\nA 9000\nC 12000\nC 15000", "press": "J 3500\nF 6300\nF 9900\nJ 13500"},
    "song_word": {"win": 800, "tol": 400, "dur": 60000, "targets": "3000, 10000, 20000, 40000, 50000",
                  "press": "3400, 10900, 15200, 41000, 2000, 6100", "rep": "4"},
    "flag_game": {"lines": "청2 !백 > 청청/\n청2 > 백백백 @700\n청1 청1 > 청\n청2 > \n!청 > \n청2 백1 > 청청/백 @640\n백1 청2 !백 > 백/청청/ @590"},
    "repeat_say": {"lines": "나는 어제 친구와 영화를 봤다 | 나는 친구와 어제 영화를 봤다 | 0.95 | 900\n오늘 날씨가 매우 좋다 | 오늘 날씨가 좋다 | 0.97 | 1100\n"
                            "그는 책을 읽었다 | 그는 신문을 읽었다 | 0.8 | 950\n비가 온다 |  | 0.99 |\n저녁에 가족과 밥을 먹었다 | 저녁에 가족과 밥을 먹었다 | 0.98 | 870"},
    "memory_answer": {"lines": "fact | 의자 | 의자를 | 900\ninference | 우산 | 우선 | 1100\nfact | 빨강 |  |\ninference | 학교 | 도서관 | 1300 | 검토\nfact | 사과 | 사과 | 800"},
}


def is_dev_mode(argv: Sequence[str] | None = None, env=None) -> bool:
    argv = sys.argv if argv is None else argv
    env = os.environ if env is None else env
    return DEV_FLAG in argv or str(env.get(DEV_ENV, "")).strip().lower() in ("1", "true", "yes", "on")


def _num(text: str):
    text = (text or "").strip().replace(",", "")
    try:
        return float(text) if "." in text else int(text)
    except ValueError:
        return None


def _numbers(text: str) -> list[float]:
    return [v for v in (_num(t) for t in re.split(r"[,\s]+", text or "")) if v is not None]


def parse_inputs(config_aid: str, fields: dict) -> dict:
    """화면 입력(문자열)을 엔진 입력(raw)으로. 반환 형식은 session.classify가 읽는 raw와 같다."""
    if config_aid == "voice_react":
        utt = [{"spk": line.split()[0], "t": _num(line.split()[1])} for line in fields["utt"].splitlines() if len(line.split()) >= 2]
        press = [{"key": line.split()[0].upper(), "t": _num(line.split()[1])} for line in fields["press"].splitlines() if len(line.split()) >= 2]
        return {"problems": [{"problem_index": 0, "script_id": "dev", "reference_speaker": fields["ref"], "replays": 0,
                              "windowMs": _num(str(fields["win"])), "lateEndMs": _num(str(fields["late"])), "utterances_in": utt, "presses": press,
                              "utterances": [{"index": i, "spk": u["spk"], "t_ms": u["t"], "duration_ms": None, "voice": None} for i, u in enumerate(utt)],
                              "press_events": [{"key": p["key"], "t_ms": p["t"]} for p in press]}]}
    if config_aid == "song_word":
        reported = _num(str(fields.get("rep", "")))
        targets = _numbers(fields["targets"])
        return {"input": {"windowMs": _num(str(fields["win"])), "lateTolMs": _num(str(fields["tol"])), "targets": targets,
                          "presses": _numbers(fields["press"]), "durationMs": _num(str(fields["dur"])),
                          "reported": reported, "actualCount": len(targets)}}
    if config_aid == "flag_game":
        trials = [cl.parse_flag_line(line) for line in fields["lines"].splitlines() if line.strip()]
        return {"trials": trials, "practice_count": 0}
    if config_aid == "repeat_say":
        rows = []
        for line in fields["lines"].splitlines():
            parts = [p.strip() for p in line.split("|")]
            if len(parts) < 2:
                continue
            rows.append({"ref": parts[0], "resp": parts[1], "conf": _num(parts[2]) if len(parts) > 2 else None,
                         "rt": _num(parts[3]) if len(parts) > 3 else None})
        return {"rows": rows}
    if config_aid == "memory_answer":
        rows = []
        for line in fields["lines"].splitlines():
            parts = [p.strip() for p in line.split("|")]
            if len(parts) < 3:
                continue
            rows.append({"qtype": parts[0], "accepted": [a.strip() for a in parts[1].split(",") if a.strip()], "resp": parts[2],
                         "rt": _num(parts[3]) if len(parts) > 3 else None, "review": len(parts) > 4 and parts[4] == "검토"})
        return {"rows": rows}
    raise KeyError(config_aid)


def compute(cfg: dict, config_aid: str, fields: dict, corrections: list[dict] | None = None) -> dict:
    """입력 -> 평가(분류 결과 행, 원자료 건수, 점수, 요소별 값, RT)."""
    raw = parse_inputs(config_aid, fields)
    record = {"config_activity": config_aid, "activity_id": CONFIG_TO_APP[config_aid], "raw": raw}
    return {"raw": raw, "evaluation": evaluate(cfg, record, corrections)}


def song_fields_from_raw(raw: dict) -> dict:
    """앱이 실제로 수집한 노래 속 단어 찾기 원자료(scoring.json의 raw)를 검증 화면 입력칸 형식으로 되돌린다."""
    inp = raw["input"]
    join = lambda values: ", ".join(f"{v:g}" for v in values)  # noqa: E731
    report = (raw.get("report") or {}).get("reported")
    return {"win": inp["windowMs"] if inp["windowMs"] is not None else "", "tol": inp["lateTolMs"] if inp["lateTolMs"] is not None else "",
            "dur": f"{inp['durationMs']:g}", "targets": join(inp["targets"]), "press": join(inp["presses"]),
            "rep": "" if report is None else str(report)}


def latest_song_record(data_dirs) -> dict | None:
    """저장소들(data/ 와 테스트 저장소)에서 가장 최근에 수집된 노래 속 단어 찾기 scoring.json."""
    from pathlib import Path

    from core.scoring.records import RECORD_FILE, load_record

    latest = None
    for data_dir in data_dirs:
        for path in Path(data_dir).glob(f"*/*/song_word*/{RECORD_FILE}"):
            record = load_record(path.parent)
            if record and (latest is None or (record.get("created_at") or "") > (latest.get("created_at") or "")):
                latest = record
    return latest
