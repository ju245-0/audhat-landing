import sys
from pathlib import Path

from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "reports"))
from view_session import SessionView  # noqa: E402


def _utt(speaker, is_transition, correct_key, outcome):
    return {"script_speaker": speaker, "is_transition": is_transition, "correct_key": correct_key, "primary_outcome": outcome}


def _press(key, rt_ms, t_ms):
    return {"key": key, "rt_ms": rt_ms, "t_ms": t_ms}


def test_render_smoke_with_fixed_fake_data():
    app = QApplication.instance() or QApplication([])
    problem = [
        _utt("A", False, None, None),
        _utt("A", False, None, None),
        _utt("B", True, "J", "Correct"),
        _utt("C", True, "J", "Incorrect"),
        _utt("C", False, None, None),
        _utt("A", True, "F", "Miss"),
        _utt("B", True, "J", "Out_of_window_Incorrect"),
    ]
    by_problem = {0: problem, 1: problem}
    by_utt = {}
    for pi in (0, 1):
        by_utt[(pi, 0)] = [_press("F", 300, 300)]
        by_utt[(pi, 2)] = [_press("J", 520, 5000), _press("J", 700, 5200)]
        by_utt[(pi, 3)] = [_press("F", 610, 7600)]
        by_utt[(pi, 6)] = [_press("F", 1200, 15000)]

    view = SessionView("FAKE", by_problem, by_utt)
    view.resize(1100, 600)
    pixmap = view.grab()
    assert not pixmap.isNull()
    assert pixmap.width() > 0 and pixmap.height() > 0
