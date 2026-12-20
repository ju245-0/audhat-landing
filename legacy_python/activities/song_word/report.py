"""사후 보고(목표 단어가 총 몇 번 나왔는지)의 입력 해석.

상태 3가지: VALID(0 이상의 정수를 냄), NO_RESPONSE(건너뛰거나 비워 둠 -> 보고 쪽을 점수에서 제외),
INVALID(숫자로 해석할 수 없음 -> 보고 쪽을 점수에서 제외하고 기록에 남김). 엔진에는 VALID일 때만 숫자를, 아니면 null을 넘긴다.
"""
from __future__ import annotations

from dataclasses import dataclass

VALID, NO_RESPONSE, INVALID = "VALID", "NO_RESPONSE", "INVALID"


@dataclass(frozen=True)
class ReportInput:
    status: str
    value: int | None
    raw_text: str | None
    skipped: bool = False

    @property
    def engine_value(self) -> int | None:
        """엔진의 reported 인자: VALID일 때만 숫자."""
        return self.value if self.status == VALID else None

    def to_dict(self) -> dict:
        return {"status": self.status, "reported": self.engine_value, "raw_text": self.raw_text, "skipped": self.skipped}


def parse_report(text: str | None, skipped: bool = False) -> ReportInput:
    if skipped:
        return ReportInput(NO_RESPONSE, None, text, True)
    if text is None or not text.strip():
        return ReportInput(NO_RESPONSE, None, text)
    cleaned = text.strip()
    if cleaned.isascii() and cleaned.isdigit():  # "5" 같은 0 이상의 정수만. "-1", "2.5", "다섯", "1e3"은 해석 불가
        return ReportInput(VALID, int(cleaned), text)
    return ReportInput(INVALID, None, text)
