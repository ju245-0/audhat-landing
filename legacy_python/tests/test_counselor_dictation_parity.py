"""상담가 화면 리팩터링 전후 dictation 결과 동일성: 리팩터링 전 화면 출력(골든)과 새 ReportAdapter 경유 화면을 비교한다.

골든은 tests/capture_counselor_golden.py로 리팩터링 전에 저장했다(fixtures/counselor_dictation_golden.json).
의도적으로 달라진 부분만 ALLOWED_DIFFERENCES에 적었다.
"""
import json
import re
from pathlib import Path
from unittest import mock

import pytest
from PyQt5.QtWidgets import QApplication

from counselor_fixtures import SESSION_ID, USER_ID, make_dictation_summary, make_dictation_trials, widget_texts
from core.integration.bootstrap import build_report_service
from core.integration.storage import IntegrationStore
from ui.counselor.main_window import CounselorMainWindow

_APP = QApplication.instance() or QApplication([])
GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "counselor_dictation_golden.json").read_text(encoding="utf-8"))

SCREEN_INDEX = {"overview": 0, "raw": 1, "trial_list": 2, "trial_detail": 3, "blocks": 4, "error_difficulty": 5,
                "memory_detail": 6, "data_quality": 7, "trend": 8, "summary": 9}

# 의도적으로 달라진 텍스트(리팩터링 전 -> 후). 이 목록 밖의 차이는 실패다.
ALLOWED_DIFFERENCES = {
    "raw": {"원문 보기"},  # D4: 원자료 보기
    "overview": {
        "0",  # "신뢰도 낮음 건수 0"은 STT가 confidence를 지원하지 않으므로 "미지원"으로 바뀜(숫자 0이 아님)
    },
    "data_quality": {"0"},  # 같은 이유(신뢰도 낮음 건수)
}
_N_SUFFIX = re.compile(r"( \(n=\d+\))?( \[탐색적 지표\])?$")  # 새로 붙은 n 표시와 "탐색적 지표" 태그는 값 비교에서 뺀다


@pytest.fixture
def window(monkeypatch, tmp_path):
    trials = make_dictation_trials()
    summary = make_dictation_summary(trials)
    for name in ("ui.counselor.adapters.dictation.load_session_trials", "report.dictation_report.load_session_trials",
                 "ui.counselor.screen_trial_detail.load_session_trials",
                 "ui.counselor.screen_error_difficulty.load_session_trials",
                 "ui.counselor.screen_memory_detail.load_session_trials"):
        monkeypatch.setattr(name, lambda session_id, *a, **k: list(trials))
    monkeypatch.setattr("ui.counselor.adapters.dictation.load_session_summary", lambda session_id, *a, **k: summary)
    monkeypatch.setattr("ui.counselor.adapters.dictation.list_session_summaries_for_user",
                        lambda user_id, *a, **k: [summary])
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    service = build_report_service(store=store)
    win = CounselorMainWindow(USER_ID, SESSION_ID, service=service)
    win.trial_detail_screen.select_trial(2)
    yield win
    win.close()


def _normalize(texts):
    return [_N_SUFFIX.sub("", t) for t in texts]


@pytest.mark.parametrize("name", list(SCREEN_INDEX))
def test_dictation_screen_keeps_every_old_value(window, name):
    golden = GOLDEN[name]
    new = widget_texts(window.screens[SCREEN_INDEX[name]])
    new_labels = _normalize(new["labels"])
    allowed = ALLOWED_DIFFERENCES.get(name, set())

    missing = [t for t in golden["labels"] if t not in new_labels and t not in allowed]
    assert missing == [], f"{name}: 이전 화면에 있던 텍스트가 사라짐 {missing}"

    for old_table, new_table in zip(golden["tables"], new["tables"]):
        assert new_table["header"] == old_table["header"] or name == "blocks" or name == "raw", (name, new_table["header"])
        assert new_table["rows"] == old_table["rows"], f"{name}: 표 값이 달라짐"
    assert len(new["tables"]) >= len(golden["tables"])
    assert new["bars"] == golden["bars"], f"{name}: 진행 막대 값이 달라짐"
    assert new["combos"] == golden["combos"], f"{name}: 콤보 항목이 달라짐"
    assert new["charts"] == golden["charts"], f"{name}: 차트 데이터가 달라짐"


def test_blocks_table_header_uses_the_activity_score_label(window):
    golden_header = GOLDEN["blocks"]["tables"][0]["header"]
    new_header = widget_texts(window.screens[4])["tables"][0]["header"]

    assert new_header == golden_header  # 블록/문항 범위/정확도/문항 수/평균 발화지연


def test_raw_view_uses_the_renamed_screen_and_same_table(window):
    texts = widget_texts(window.screens[1])

    assert "원자료 보기" in texts["labels"] and "원문 보기" not in texts["labels"]
    assert texts["tables"][0]["header"] == GOLDEN["raw"]["tables"][0]["header"]
