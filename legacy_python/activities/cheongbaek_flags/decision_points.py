"""결정점(동사 어미가 '하라'와 '하지 마라'로 갈리는 시각) 읽기.

결정점은 단어 안쪽이다("올려" vs "올리지 마"는 둘째 음절 '려'/'리'에서 갈린다). 단어 경계 정보로는 얻을 수 없으므로
docs/v2_phase2_cheongbaek_decision_point.md의 방법으로 만든 파일을 읽는다.

파일 형식 (activities/cheongbaek_flags/decision_points.json):
{"points": {"<item_id>": {"duration_ms": 1200, "decision_ms": [430, 880], "source": "aligned"}}}
 - decision_ms는 지시의 부분(part)마다 한 개, 음원 시작 기준 ms.
 - 사용자의 단어 시작 시각 도구 출력이 음절 단위면 build_from_syllable_onsets()로 바로 변환한다.
"""
from __future__ import annotations

import json
from pathlib import Path

from activities.cheongbaek_flags import config
from activities.cheongbaek_flags.items import Item


def points_path() -> Path:
    return Path(__file__).with_name(config.DECISION_POINTS_FILE)


def load_points(path: str | Path | None = None) -> dict:
    p = Path(path) if path else points_path()
    if not p.exists():
        return {}
    return json.loads(p.read_text(encoding="utf-8")).get("points", {})


def build_from_syllable_onsets(item: Item, onsets_ms: list[float], duration_ms: float | None = None) -> dict:
    """음절(공백 제외)별 시작 시각 목록에서 결정점을 만든다. 길이는 item.n_syllables와 같아야 한다."""
    if len(onsets_ms) != item.n_syllables:
        raise ValueError(f"음절 수 불일치: 도구 출력 {len(onsets_ms)}개, 지시 {item.n_syllables}개 ({item.text})")
    return {"duration_ms": duration_ms, "decision_ms": [float(onsets_ms[p.decision_syllable]) for p in item.parts], "source": "aligned"}


def estimate(item: Item, duration_ms: float, lead_ms: float = 0.0, tail_ms: float = 0.0) -> dict:
    """정렬 파일이 없을 때의 추정: 말이 나는 구간을 음절 수로 나눈다(음절 길이가 같다고 가정). 거칠다."""
    speech = max(duration_ms - lead_ms - tail_ms, 1.0)
    per = speech / item.n_syllables
    return {"duration_ms": duration_ms, "decision_ms": [lead_ms + per * p.decision_syllable for p in item.parts], "source": "estimate"}


def decision_for(item: Item, points: dict | None = None, duration_ms: float | None = None) -> dict | None:
    """item의 결정점 정보. 파일에 있으면 그 값, 없고 길이를 알면 추정, 둘 다 아니면 None."""
    points = load_points() if points is None else points
    if item.item_id in points:
        return points[item.item_id]
    if config.ESTIMATE_WHEN_MISSING and duration_ms:
        return estimate(item, duration_ms)
    return None
