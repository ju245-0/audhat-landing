"""(일회성) 리팩터링 전 상담가 화면 출력을 JSON으로 저장한다. 실행: python tests/capture_counselor_golden.py"""
import json
import sys
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent)); sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from PyQt5.QtWidgets import QApplication

from counselor_fixtures import SESSION_ID, USER_ID, make_dictation_summary, make_dictation_trials, widget_texts

app = QApplication([])
trials = make_dictation_trials()
summary = make_dictation_summary(trials)

patches = [
    "ui.counselor.screen_session_overview.load_session_trials",
    "report.dictation_report.load_session_trials",
    "ui.counselor.screen_raw_transcript.load_session_trials",
    "ui.counselor.screen_trial_list.load_session_trials",
    "ui.counselor.screen_trial_detail.load_session_trials",
    "ui.counselor.screen_block_performance.load_session_trials",
    "ui.counselor.screen_error_difficulty.load_session_trials",
    "ui.counselor.screen_memory_detail.load_session_trials",
    "ui.counselor.screen_data_quality.load_session_trials",
    "ui.counselor.screen_characteristics_summary.load_session_trials",
]
stack = [mock.patch(p, lambda session_id, *a, **k: list(trials)) for p in patches]
stack.append(mock.patch("ui.counselor.screen_block_performance.load_session_summary", lambda session_id, *a, **k: summary))
stack.append(mock.patch("ui.counselor.screen_trend.list_session_summaries_for_user", lambda user_id, *a, **k: [summary]))
for p in stack:
    p.start()

from ui.counselor.screen_block_performance import BlockPerformanceScreen
from ui.counselor.screen_characteristics_summary import CharacteristicsSummaryScreen
from ui.counselor.screen_data_quality import DataQualityScreen
from ui.counselor.screen_error_difficulty import ErrorDifficultyScreen
from ui.counselor.screen_memory_detail import MemoryDetailScreen
from ui.counselor.screen_raw_transcript import RawTranscriptScreen
from ui.counselor.screen_session_overview import SessionOverviewScreen
from ui.counselor.screen_trend import TrendScreen
from ui.counselor.screen_trial_detail import TrialDetailScreen
from ui.counselor.screen_trial_list import TrialListScreen

screens = {
    "overview": SessionOverviewScreen(SESSION_ID),
    "raw": RawTranscriptScreen(SESSION_ID),
    "trial_list": TrialListScreen(SESSION_ID),
    "trial_detail": TrialDetailScreen(SESSION_ID),
    "blocks": BlockPerformanceScreen(SESSION_ID),
    "error_difficulty": ErrorDifficultyScreen(SESSION_ID),
    "memory_detail": MemoryDetailScreen(SESSION_ID),
    "data_quality": DataQualityScreen(SESSION_ID),
    "trend": TrendScreen(USER_ID),
    "summary": CharacteristicsSummaryScreen(SESSION_ID),
}
screens["trial_detail"].select_trial(2)
golden = {name: widget_texts(screen) for name, screen in screens.items()}
out = Path(__file__).parent / "fixtures" / "counselor_dictation_golden.json"
out.write_text(json.dumps(golden, ensure_ascii=False, indent=1), encoding="utf-8")
print("saved", out, {k: (len(v["labels"]), len(v["tables"]), len(v["charts"])) for k, v in golden.items()})
