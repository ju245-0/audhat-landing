"""FlowHost: 시작 화면 -> 안내문 -> 활동 -> 블록 종료 화면(보상은 음성만) -> 활동 종료 안내, 일시정지, 입력 표시."""
import random
import sys
from pathlib import Path

from PyQt5.QtCore import QEvent, Qt
from PyQt5.QtGui import QKeyEvent
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication, QLabel

sys.path.insert(0, str(Path(__file__).parent))
from flow_helpers import wait_until  # noqa: E402
from flow_host_helpers import make_host  # noqa: E402

from core.flow.rewards import RewardPicker, activity_end_message  # noqa: E402
from core.integration import config  # noqa: E402

_APP = QApplication.instance() or QApplication([])


def _begin(host):
    host.start_screen.start_button.click()
    assert wait_until(lambda: host.phase == "activity")


def _visible_texts(widget):
    return [w.text() for w in widget.findChildren(QLabel) if w.text() and w.isVisibleTo(widget)]


def _key(widget, key, kind=QEvent.KeyPress, auto=False):
    QApplication.sendEvent(widget, QKeyEvent(kind, key, Qt.NoModifier, "x", auto, 1))


# ------------------------------------------------------------------ 2-1 시작 화면
def test_start_screen_shows_activity_name_button_and_block_count_with_estimated_minutes():
    host, runner, speech = make_host("dictation", blocks=3)
    try:
        screen = host.start_screen
        assert screen.title_label.text() == "받아 말하기" and screen.start_button.text() == "시작하기"
        seconds = runner.plan.block_count * host.manifest.block_spec.est_block_seconds
        minutes = max(1, -(-int(seconds) // 60))
        assert screen.overview_label.text() == f"오늘은 블록 3개 · 예상 시간 약 {minutes}분"  # config 값에서 계산
        assert speech.spoken == []  # 이 화면에서는 음성을 재생하지 않는다
    finally:
        host.shutdown()


def test_counselor_link_is_hidden_unless_test_mode_asks_for_it():
    host, *_ = make_host("dictation")
    try:
        assert host.start_screen.counselor_link.isHidden() and host.start_screen.counselor_link.text() == "지난 세션 상담가 모드로 보기"
        host.start_screen.configure("dictation", "받아 말하기", 3, 100, show_counselor_link=True)
        assert not host.start_screen.counselor_link.isHidden()
    finally:
        host.shutdown()


# ------------------------------------------------------------------ 2-3 블록 종료
def test_block_end_screen_shows_check_count_and_message_but_never_the_reward_text_or_a_score():
    host, runner, speech = make_host("dictation", blocks=3)
    host.show()
    try:
        _begin(host)
        runner.block_completed.emit(1, 3)
        assert host.phase == "block_end" and host.stack.currentWidget() is host.block_end_screen
        texts = _visible_texts(host.block_end_screen)
        assert "1 / 3" in texts and "블록을 마쳤어요" in texts
        reward = speech.system_texts[-1]
        assert "첫 번째" in reward and "1번째" not in reward  # 음성으로는 "첫 번째"로 읽는다(화면의 "1 / 3"은 숫자 그대로)
        assert reward not in texts  # 보상 메시지는 음성으로만
        assert host.block_end_screen.continue_button.text() == "계속하기"
        assert not [t for t in texts if "점" in t or "정답" in t]
    finally:
        host.shutdown()
        host.close()


def test_continue_button_waits_for_the_voice_and_then_resumes_the_activity():
    host, runner, speech = make_host("dictation", blocks=3)
    speech.delay = 0.05
    try:
        _begin(host)
        runner.block_completed.emit(1, 3)
        assert not host.block_end_screen.continue_button.isEnabled()  # 음성이 끝나기 전에는 누를 수 없다
        assert wait_until(lambda: host.block_end_screen.continue_button.isEnabled())
        host.block_end_screen.continue_button.click()
        assert runner.continue_calls == 1 and host.phase == "activity" and host.stack.currentWidget() is host.activity_widget
    finally:
        host.shutdown()


def test_reward_message_is_one_of_the_five_and_never_repeats_back_to_back():
    picker = RewardPicker(rng=random.Random(1))
    previous, seen = None, set()
    for count in range(1, 400):
        message = picker.pick(count)
        template = next(i for i, t in enumerate(config.BLOCK_REWARD_MESSAGES) if t.format(M=count) == message)
        assert template != previous
        previous = template
        seen.add(template)
    assert seen == set(range(5))
    assert len(config.BLOCK_REWARD_MESSAGES) == 5 and all("{M}" in m for m in config.BLOCK_REWARD_MESSAGES)


def test_the_five_reward_messages_are_exactly_the_specified_texts():
    assert [m.format(M=2) for m in config.BLOCK_REWARD_MESSAGES] == [
        "2번째 블록을 마쳤습니다. 수고하셨어요. 다음 블록으로 넘어가겠습니다.",
        "2번째 블록 완료! 잘하고 있어요. 다음 블록으로 가볼게요.",
        "좋아요, 2번째 블록을 끝냈어요. 이어서 다음 블록을 시작할게요.",
        "2번째 블록까지 마쳤어요. 정말 잘하셨어요. 다음 블록으로 넘어갈게요.",
        "수고하셨습니다. 2번째 블록이 끝났어요. 다음 블록도 힘내봐요.",
    ]


# ------------------------------------------------------------------ 2-5 활동 종료 안내
def test_last_block_plays_only_the_activity_end_message_not_a_block_reward():
    host, runner, speech = make_host("dictation", blocks=2, next_name="지시키 누르기")
    try:
        _begin(host)
        before = len(speech.system_texts)
        runner.block_completed.emit(2, 2)
        spoken = speech.system_texts[before:]
        assert spoken == ["받아 말하기 활동을 마쳤습니다. 수고하셨습니다."]
        assert host.block_end_screen.count_label.text() == "2 / 2"
        assert wait_until(lambda: host.block_end_screen.continue_button.isEnabled())
        host.block_end_screen.continue_button.click()
        assert runner.continue_calls == 1 and host.phase == "done"
    finally:
        host.shutdown()


def test_last_activity_end_message_stops_after_the_thanks():
    assert activity_end_message("노래 속 단어 찾기", None) == "노래 속 단어 찾기 활동을 마쳤습니다. 수고하셨습니다."
    assert activity_end_message("받아 말하기", "지시키 누르기") == activity_end_message("받아 말하기", None) == "받아 말하기 활동을 마쳤습니다. 수고하셨습니다."  # 다음 활동 안내 없음
    host, runner, speech = make_host("song_word", blocks=1, next_name=None)
    try:
        _begin(host)
        before = len(speech.system_texts)
        runner.block_completed.emit(1, 1)  # 블록이 하나뿐이면 그 블록이 마지막 블록이다
        assert speech.system_texts[before:] == ["노래 속 단어 찾기 활동을 마쳤습니다. 수고하셨습니다."]
    finally:
        host.shutdown()


# ------------------------------------------------------------------ 일시정지 / 이어하기
def test_pause_interrupts_speech_and_activity_and_resume_continues_from_the_same_place():
    host, runner, speech = make_host("dictation")
    try:
        _begin(host)
        host.pause()
        assert host.paused and runner.pauses == 1 and "interrupt" in speech.events
        host.resume()
        assert not host.paused and runner.resumes == 1 and speech.events[-1] == "resume"
    finally:
        host.shutdown()


def test_pause_while_the_block_voice_plays_replays_it_after_resume():
    host, runner, speech = make_host("dictation", blocks=3)
    speech.delay = 0.05
    try:
        _begin(host)
        runner.block_completed.emit(1, 3)
        host.pause()
        count = len(speech.system_texts)
        host.resume()
        assert wait_until(lambda: len(speech.system_texts) > count)  # 끊긴 보상 음성을 다시 읽는다
        assert wait_until(lambda: host.block_end_screen.continue_button.isEnabled())
    finally:
        host.shutdown()


def test_continue_is_ignored_while_paused():
    host, runner, speech = make_host("dictation", blocks=3)
    try:
        _begin(host)
        runner.block_completed.emit(1, 3)
        assert wait_until(lambda: host.block_end_screen.continue_button.isEnabled())
        host.pause()
        host.block_end_screen.continue_button.click()
        assert runner.continue_calls == 0
    finally:
        host.shutdown()


# ------------------------------------------------------------------ 2-4 입력 표시
def test_input_dot_flashes_on_every_key_for_reaction_activities_and_is_neutral_gray():
    host, runner, speech = make_host("cheonggi_baekgi", shows_dot=True)
    host.show()
    try:
        _begin(host)
        QTest.keyClick(host.activity_widget, Qt.Key_F)
        QTest.keyClick(host.activity_widget, Qt.Key_J)
        assert host.input_dot.shown_count == 2 and host.input_dot.isVisible()  # 정답과 무관하게 입력마다 표시
        assert host.input_dot.duration_ms == config.INPUT_DOT_MS == 200
        from ui.flow.input_dot import DOT_COLOR

        assert DOT_COLOR.lower() == "#b8b8b8" and host.input_dot.width() < 40  # 작은 회색 원
        assert wait_until(lambda: not host.input_dot.isVisible(), timeout=1.0)  # 약 200ms 뒤에 사라진다
    finally:
        host.shutdown()
        host.close()


def test_held_key_flashes_the_dot_once_until_released():
    host, runner, speech = make_host("cheonggi_baekgi", shows_dot=True)
    host.show()
    try:
        _begin(host)
        target = host.activity_widget
        _key(target, Qt.Key_F)
        _key(target, Qt.Key_F, auto=True)
        _key(target, Qt.Key_F, auto=True)
        _key(target, Qt.Key_F)  # 자동 반복 표시가 없어도 뗀 적 없는 같은 키는 다시 입력되지 않는다
        assert host.input_dot.shown_count == 1
        _key(target, Qt.Key_F, QEvent.KeyRelease)
        _key(target, Qt.Key_F)
        assert host.input_dot.shown_count == 2
    finally:
        host.shutdown()
        host.close()


def test_button_clicks_flash_the_dot_too_and_non_reaction_activities_never_do():
    host, runner, speech = make_host("voice_response", shows_dot=True)
    host.show()
    try:
        _begin(host)
        QTest.mouseClick(runner.button, Qt.LeftButton)
        assert host.input_dot.shown_count == 1
    finally:
        host.shutdown()
        host.close()
    host, runner, speech = make_host("dictation", shows_dot=False)
    host.show()
    try:
        _begin(host)
        QTest.keyClick(host.activity_widget, Qt.Key_Return)
        assert host.input_dot.shown_count == 0
    finally:
        host.shutdown()
        host.close()


def test_skip_is_forwarded_only_while_the_activity_runs():
    host, runner, speech = make_host("dictation")
    try:
        host.skip_item()
        assert runner.skips == 0
        _begin(host)
        host.skip_item()
        assert runner.skips == 1
    finally:
        host.shutdown()


def test_every_spoken_block_message_uses_korean_ordinals():
    from core.integration.korean import ordinal_word, to_spoken

    assert [ordinal_word(n) for n in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 20, 21, 22, 30, 99)] == [
        "첫 번째", "두 번째", "세 번째", "네 번째", "다섯 번째", "여섯 번째", "일곱 번째", "여덟 번째", "아홉 번째", "열 번째", "열한 번째",
        "열두 번째", "열세 번째", "스무 번째", "스물한 번째", "스물두 번째", "서른 번째", "아흔아홉 번째"]
    assert ordinal_word(100) == "100 번째" and to_spoken("3번째 블록, 10초 안에, 2 / 5") == "세 번째 블록, 10초 안에, 2 / 5"  # 서수만 바꾼다
    for template in config.BLOCK_REWARD_MESSAGES:
        for m in range(1, 8):
            spoken = to_spoken(template.format(M=m))
            assert "번째" in spoken and not any(ch.isdigit() for ch in spoken), spoken
    host, runner, speech = make_host("dictation", blocks=3)
    try:
        _begin(host)
        runner.block_completed.emit(2, 3)
        assert "두 번째" in speech.system_texts[-1]
    finally:
        host.shutdown()


def test_the_common_speech_service_also_converts_system_sentences():
    from speech.service import SpeechService

    class Backend:
        calls = []

        def speak(self, text, voice, cancelled):
            self.calls.append((voice, text))

        def stop(self):
            pass

    backend = Backend()
    service = SpeechService(voices={"system": "S", "dictation_sentence": "M"}, primary=backend, fallback_backend=backend)
    service.speak("1번째 블록을 마쳤습니다.")
    service.speak("1번째 문장", role="dictation_sentence")  # 활동 자극 음성은 그대로 읽는다
    assert backend.calls == [("S", "첫 번째 블록을 마쳤습니다."), ("M", "1번째 문장")]


def test_enter_never_flashes_the_input_dot_but_other_keys_do():
    host, runner, speech = make_host("cheonggi_baekgi", shows_dot=True)
    host.show()
    try:
        _begin(host)
        QTest.keyClick(host.activity_widget, Qt.Key_Return)
        QTest.keyClick(host.activity_widget, Qt.Key_Enter)
        assert host.input_dot.shown_count == 0  # Enter는 응답이 아니라 "다음으로" 신호
        QTest.keyClick(host.activity_widget, Qt.Key_A)
        assert host.input_dot.shown_count == 1  # 그 밖의 키는 정해진 키가 아니어도 "입력이 들어갔다"만 표시한다
    finally:
        host.shutdown()
        host.close()


def test_all_five_start_screens_show_the_blocks_and_estimated_time_from_config():
    from core.integration.volume import volume_for

    for activity_id in ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word"):
        volume = volume_for(activity_id)
        host, runner, speech = make_host(activity_id, blocks=volume.blocks)
        host.show()
        try:
            seconds = host.manifest.block_spec.est_block_seconds * volume.blocks
            minutes = max(1, -(-int(seconds) // 60))
            label = host.start_screen.overview_label
            assert label.text() == f"오늘은 블록 {volume.blocks}개 · 예상 시간 약 {minutes}분", activity_id
            assert label.isVisible() and label.height() > 0, activity_id
        finally:
            host.shutdown()
            host.close()
