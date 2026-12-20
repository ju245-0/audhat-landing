import pytest
from PyQt5.QtCore import Qt

from activities.voice_reaction.attribution import ProblemAttributor
from activities.voice_reaction.key_mapping import map_key_event
from activities.voice_reaction.schema import Problem, ProblemUtterance

DUR = 2000  # ms, 고정 발화 길이


def _utt(index, speaker, prev, is_first, is_transition, correct_key):
    return ProblemUtterance(
        index=index, script_speaker=speaker, tts_voice_id=f"v_{speaker}", is_reference=(speaker == "A"),
        prev_speaker=prev, is_first=is_first, is_transition=is_transition, correct_key=correct_key,
        file=f"u{index}.mp3", duration_ms=DUR,
    )


def _problem():
    utterances = [
        _utt(0, "A", None, True, False, None),
        _utt(1, "A", "A", False, False, None),
        _utt(2, "B", "A", False, True, "J"),
        _utt(3, "C", "B", False, True, "J"),
    ]
    return Problem(script_id="test", mode="3p", speaker_voice_map={"A": "vA", "B": "vB", "C": "vC"}, reference_speaker="A", seed=1, utterances=utterances, n=4, m=2)


def _onsets(start=0.0):
    # 발화 2.0s + 간격 0.5s = 2.5s 간격
    return [start + i * 2.5 for i in range(4)]


def _attributor(onsets=None):
    return ProblemAttributor("S", 0, _problem(), onsets or _onsets())


def test_correct_at_500ms():
    a = _attributor()
    a.record_press("J", a._windows[2].onset_ts + 0.5)
    ev = a.finalize()[2]
    assert ev.primary_outcome == "Correct"
    assert ev.first_rt_ms == pytest.approx(500, abs=30)


def test_late_correct_at_900ms():
    a = _attributor()
    a.record_press("J", a._windows[2].onset_ts + 0.9)
    ev = a.finalize()[2]
    assert ev.primary_outcome == "Late_Correct"


def test_wrong_key_incorrect():
    a = _attributor()
    a.record_press("F", a._windows[2].onset_ts + 0.5)
    ev = a.finalize()[2]
    assert ev.primary_outcome == "Incorrect"


def test_miss():
    a = _attributor()
    ev = a.finalize()[2]
    assert ev.primary_outcome == "Miss"
    assert ev.first_rt_ms is None


def test_out_of_window_then_extra_press():
    a = _attributor()
    a.record_press("J", a._windows[2].onset_ts + 1.4)  # v2: late 끝이 1300ms라 1400ms가 구간 밖
    a.record_press("F", a._windows[2].onset_ts + 1.5)
    ev = a.finalize()[2]
    assert ev.primary_outcome == "Out_of_window_Incorrect"
    assert len(ev.additional_errors) == 1
    assert ev.additional_errors[0].context == "post_primary"
    assert ev.additional_errors[0].key_relation == "other_key"


def test_extra_press_after_primary_same_key():
    a = _attributor()
    a.record_press("J", a._windows[2].onset_ts + 0.5)
    a.record_press("J", a._windows[2].onset_ts + 0.6)
    ev = a.finalize()[2]
    assert ev.primary_outcome == "Correct"
    assert len(ev.additional_errors) == 1
    assert ev.additional_errors[0].key_relation == "same_key"


def test_press_on_non_transition():
    a = _attributor()
    a.record_press("F", a._windows[1].onset_ts + 0.3)
    ev = a.finalize()[1]
    assert ev.is_transition is False
    assert ev.is_first is False
    assert len(ev.additional_errors) == 1
    assert ev.additional_errors[0].context == "non_transition"
    assert ev.correct_rejection is False


def test_press_on_first_utterance():
    a = _attributor()
    a.record_press("F", a._windows[0].onset_ts + 0.3)
    ev = a.finalize()[0]
    assert ev.is_first is True
    assert len(ev.additional_errors) == 1
    assert ev.additional_errors[0].context == "first_utterance"


def test_no_press_on_non_transition_is_correct_rejection():
    a = _attributor()
    ev = a.finalize()[1]
    assert ev.correct_rejection is True
    assert ev.additional_errors == []


def test_gap_press_attributed_to_previous():
    a = _attributor()
    onset0, onset1 = a._windows[0].onset_ts, a._windows[1].onset_ts
    gap_ts = onset0 + DUR / 1000 + 0.2  # 발화0 종료 후, 발화1 시작 전
    assert onset0 + DUR / 1000 < gap_ts < onset1
    press = a.record_press("F", gap_ts)
    assert press.utterance_index == 0
    assert press.in_gap is True


def test_pre_onset_press_attributed_to_first():
    onsets = _onsets(start=1.0)
    a = _attributor(onsets)
    press = a.record_press("J", 0.5)  # 첫 발화 onset(1.0) 이전
    assert press.utterance_index == 0
    assert press.pre_onset is True


def test_rt_implausible_flag_kept():
    a = _attributor()
    press = a.record_press("J", a._windows[2].onset_ts + 0.05)  # 50ms, 150ms 미만
    assert press.rt_implausible is True
    ev = a.finalize()[2]
    assert ev.primary_outcome in ("Correct", "Incorrect")  # 플래그만 달고 데이터는 유지


def test_space_ignored_during_task():
    assert map_key_event(Qt.Key_Space, False) is None


def test_auto_repeat_ignored():
    assert map_key_event(Qt.Key_F, True) is None


def test_pad_digits_map_to_o_and_x():
    assert map_key_event(Qt.Key_5, False) == "F" and map_key_event(Qt.Key_2, False) == "J"  # 5 = O(목표), 2 = X(다른 목소리)
    assert map_key_event(Qt.Key_F, False) is None and map_key_event(Qt.Key_J, False) is None  # F/J 글쇠는 더 이상 반응 키가 아니다


def test_single_physical_press_recorded_once_through_widget_hierarchy():
    from PyQt5.QtTest import QTest
    from PyQt5.QtWidgets import QApplication

    from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow

    app = QApplication.instance() or QApplication([])  # noqa: F841

    class FakeWorker:
        listening = True

        def __init__(self):
            self.recorded = []

        def record_key(self, key, ts, event_type="KeyPress", is_autorepeat=False):
            self.recorded.append((key, ts))

    win = VoiceReactionWindow(tts=None)
    win.worker = FakeWorker()
    win.stack.setCurrentWidget(win.problem_screen)
    QTest.keyClick(win.problem_screen.f_card, Qt.Key_2)
    QTest.keyClick(win.problem_screen.start_now_button, Qt.Key_5)
    assert [k for k, _ in win.worker.recorded] == ["J", "F"]
    win.close()


def test_press_at_500ms_after_onset_is_correct_with_rt_about_500():
    a = _attributor(_onsets(start=100.0))
    a.record_press("J", 100.0 + 5.0 + 0.5)  # 전환 발화(인덱스 2) onset + 500ms
    ev = a.finalize()[2]
    assert ev.primary_outcome == "Correct"
    assert abs(ev.first_rt_ms - 500) <= 30


def test_first_utterance_is_not_a_transition_and_accepts_pre_onset_press():
    # 새 채점 설계(AUDHAT_채점표_설계안)에 맞춰 첫 발화는 누르지 않아야 하는 발화(비전환)로 바꿨다. 이전 기대값: is_transition is True
    from activities.voice_reaction.scripts_loader import load_scripts

    first = load_scripts()["proto_001"][0]
    assert first.is_first is True and first.is_transition is False

    a = _attributor(_onsets(start=1.0))
    press = a.record_press("F", 0.6)  # 신호음 이후, 첫 발화 onset(1.0) 이전
    assert press.pre_onset is True
    ev = a.finalize()[0]
    assert ev.is_transition is False  # 이 테스트용 문제의 0번은 수동 구성(비전환)이라 additional로 기록
    assert len(ev.additional_errors) == 1
