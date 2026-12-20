"""시연 모드(비밀번호 0001): 테스트 모드의 모든 기능 + 시연용 문제은행. 일반·테스트(0000) 모드에는 기존 문제만 나오고, 기록은 따로 저장된다."""
import json
import sys
from datetime import date
from pathlib import Path

import pytest
from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from flow_helpers import FakeSpeech, start_host  # noqa: E402
from test_integration_daily_flow import FakeRunner, _controller, _registry, recorder  # noqa: F401, E402
from test_test_mode import _enter_test_mode, _full_registry, _test_controller  # noqa: E402

from activities.dictation.question_bank import load_question_bank as load_dictation
from activities.recall_answer.question_bank import (
    ANSWER_CATEGORIES, QUESTION_TYPES, draw_questions, load_question_bank as load_recall, lookup_questions,
)
from activities.voice_reaction.manifest import load_manifest
from activities.voice_reaction.scripts_loader import load_scripts
from core.integration import config as integration_config
from core.integration import demo_mode, question_sets
from core.scoring import trend
from ui.daily_flow.screen_login import LoginScreen
from ui.voice_reaction.session_worker import available_script_ids

_APP = QApplication.instance() or QApplication([])

DEMO_SENTENCES = {
    1: ["작은 새가 노래한다.", "하얀 고양이가 잔다.", "뜨거운 물이 끓는다."],
    2: ["높은 나무가 바람에 흔들린다.", "귀여운 아기가 엄마를 부른다.", "동그란 공이 언덕을 굴러간다."],
    3: ["친절한 아저씨가 무거운 짐을 옮긴다.", "배고픈 강아지가 밥그릇을 천천히 비운다.", "따뜻한 햇살이 넓은 마당을 비춘다."],
    4: ["작은 소녀가 예쁜 꽃을 정원에 심었다.", "늦은 밤에 시원한 바람이 창문으로 들어온다.", "씩씩한 형이 무거운 상자를 번쩍 들었다."],
    5: ["어린 동생이 따뜻한 방에서 동화책을 조용히 읽는다.", "부지런한 농부가 이른 아침에 밭에서 감자를 캔다.", "커다란 배가 푸른 바다 위를 천천히 지나간다."],
}


@pytest.fixture(autouse=True)
def _normal_set_afterwards():
    question_sets.set_current(question_sets.NORMAL)
    yield
    question_sets.set_current(question_sets.NORMAL)


@pytest.fixture
def demo_set():
    question_sets.set_current(question_sets.DEMO)
    return question_sets


# ------------------------------------------------------------------ 진입
def test_demo_password_is_0001_and_lives_in_config():
    assert integration_config.DEMO_MODE_PASSWORD == "0001" and integration_config.TEST_MODE_PASSWORD == "0000"


def test_login_screen_routes_0000_to_test_and_0001_to_demo_and_rejects_others(monkeypatch):
    screen = LoginScreen()
    got = []
    screen.test_mode_requested.connect(lambda: got.append("test"))
    screen.demo_mode_requested.connect(lambda: got.append("demo"))
    for password in ("0000", "0001", "1234"):
        screen.test_mode_button.click()
        screen.password_input.setText(password)
        screen.password_ok_button.click()
    assert got == ["test", "demo"] and screen.password_error_label.text() == "비밀번호가 올바르지 않습니다"
    monkeypatch.setattr(integration_config, "DEMO_MODE_PASSWORD", "4321")  # config 값만 바꾸면 비밀번호가 바뀐다
    screen.password_input.setText("0001")
    screen.password_ok_button.click()
    screen.password_input.setText("4321")
    screen.password_ok_button.click()
    assert got == ["test", "demo", "demo"]
    screen.close()


def test_demo_entry_is_test_mode_plus_demo_set_with_a_small_corner_badge(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path, demo_root=tmp_path / "demo_root")
    try:
        _enter_test_mode(controller, str(integration_config.DEMO_MODE_PASSWORD))
        assert controller.demo_mode and controller.test_mode  # 시연 = 테스트 모드의 모든 기능
        assert controller.stack.currentWidget() is controller.test_settings_screen  # 설정 화면
        assert question_sets.is_demo()
        assert not controller.demo_badge.isHidden() and controller.demo_badge.text() == "시연 모드" and controller.test_banner.isHidden()
        assert controller.demo_badge.width() < 120 and controller.demo_badge.height() < 40  # 구석에 작게
        assert controller.integration_store.data_dir == tmp_path / "demo_root" / "data"
        controller._leave_test_mode()
        assert not question_sets.is_demo() and controller.demo_badge.isHidden() and not controller.demo_mode
    finally:
        controller.close()


def test_test_mode_0000_keeps_the_normal_question_set(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path, demo_root=tmp_path / "demo_root")
    try:
        _enter_test_mode(controller)
        assert controller.test_mode and not controller.demo_mode and not question_sets.is_demo()
        assert controller.demo_badge.isHidden() and not controller.test_banner.isHidden()
        assert controller.integration_store.data_dir == tmp_path / "test_root" / "data"
        assert all(not s.sentence_id.startswith("DEMO") for s in load_dictation())
    finally:
        controller.close()


def test_demo_session_is_recorded_separately_and_the_counselor_link_opens_the_demo_tab(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path, demo_root=tmp_path / "demo_root")
    try:
        _enter_test_mode(controller, "0001")
        for row in controller.test_settings_screen.rows[1:]:
            row.check.setChecked(False)
        controller.test_settings_screen.start_button.click()
        start_host(controller)
        controller._runner.complete()
        controller.participation_screen.submitted.emit(4)
        controller.evaluation_screen.submitted.emit("시연 총평")
        demo_flow = list((tmp_path / "demo_root" / "data" / "TEST" / "flow").glob("*.json"))
        assert len(demo_flow) == 1 and json.loads(demo_flow[0].read_text(encoding="utf-8"))["mode"] == "demo"
        assert not (tmp_path / "test_root" / "data" / "TEST").exists()  # 테스트 기록 위치에는 만들지 않는다
        assert not (tmp_path / "data" / "TEST").exists()  # 일반 기록 위치에도 만들지 않는다
        assert controller._current_manifest is not None
        window = controller.open_counselor_window()
        try:
            assert window.currentWidget() is window.demo_browser
        finally:
            window.close()
    finally:
        controller.close()


# ------------------------------------------------------------------ 받아 말하기 시연 문제
def test_dictation_demo_bank_has_fifteen_sentences_five_levels_times_three_in_the_existing_format(demo_set):
    bank = load_dictation()
    assert [s.sentence_id for s in bank] == [f"DEMO_S{i:03d}" for i in range(1, 16)]
    by_level = {}
    for s in bank:
        by_level.setdefault(s.difficulty_level, []).append(s.text)
    assert by_level == DEMO_SENTENCES
    for s in bank:
        assert s.word_count == len(s.words) == len(s.text.split()) and " ".join(w.surface_form for w in s.words) == s.text
        assert [w.pos_role for w in s.words][-1] == "head_verb" and {w.pos_role for w in s.words} <= {"modifier", "head_noun", "head_verb"}
        assert all(w.phonetic_neighbors == [] and w.semantic_neighbors == [] for w in s.words)
    raw = json.loads(question_sets.DEMO_DICTATION_BANK.read_text(encoding="utf-8"))
    assert set(raw[0]) == {"sentence_id", "text", "word_count", "difficulty_level", "words"}  # 기존 data/question_bank.json과 같은 필드


def test_normal_and_test_sets_never_see_the_demo_sentences_and_the_existing_files_are_untouched():
    bank = load_dictation()
    assert len(bank) == 20 and all(s.sentence_id.startswith("S") and not s.sentence_id.startswith("DEMO") for s in bank)
    assert not any(p.name.startswith("DEMO") or "demo" in p.name for p in (Path(question_sets.REPO_ROOT) / "data" / "question_bank.d").iterdir())
    ids = {s["sentence_id"] for s in json.loads((Path(question_sets.REPO_ROOT) / "data" / "question_bank.json").read_text(encoding="utf-8"))}
    assert not any(i.startswith("DEMO") for i in ids)


@pytest.mark.parametrize("count", [3, 5, 6, 8, 15])
def test_demo_dictation_draw_is_level_balanced_and_order_is_shuffled(demo_set, count):
    from ui.dictation_user_window import DictationUserWindow

    seen_orders = set()
    for _ in range(25):
        window = DictationUserWindow(tts=None, stt=None, block_count=1, batch_size=count)
        try:
            levels = [s.difficulty_level for s in window._sentences]
            assert len(window._sentences) == count and len({s.sentence_id for s in window._sentences}) == count
            counts = [levels.count(level) for level in range(1, 6)]
            assert max(counts) - min(counts) <= 1 or count < 5 and max(counts) <= 1  # 단계별로 최대한 고르게(5문제면 단계별 1개씩)
            if count == 5:
                assert sorted(levels) == [1, 2, 3, 4, 5]
            seen_orders.add(tuple(s.sentence_id for s in window._sentences))
        finally:
            window.close()
    assert len(seen_orders) > 1  # 뽑은 뒤 출제 순서도 섞인다


# ------------------------------------------------------------------ 기억하고 답변하기 시연 문제
def test_recall_demo_bank_has_three_stories_with_four_questions_each(demo_set):
    bank = load_recall()
    assert [s.story_id for s in bank.stories] == ["DEMO_S01", "DEMO_S02", "DEMO_S03"]
    assert [q.question_id for q in bank.questions] == [f"DEMO_S0{s}Q{q}" for s in (1, 2, 3) for q in (1, 2, 3, 4)]
    assert all(q.question_type in QUESTION_TYPES and q.answer_category in ANSWER_CATEGORIES for q in bank.questions)  # 기존 값만 쓴다
    first = bank.stories[0]
    assert first.text.startswith("하린은 일요일 오후에 도서관에 갔다.") and first.sentence_count == 4
    forms = [u.to_dict()["forms"] for u in first.info_units if len(u.forms) > 1]
    assert ["두권", "2권", "두", "2"] in forms  # 숫자는 기존처럼 forms로 여러 표현
    answers = {q.question_id: ([u.canonical for u in q.units], [u.accepted for u in q.units]) for q in bank.questions}
    assert answers["DEMO_S01Q1"] == (["식빵"], [["식빵"]])
    assert answers["DEMO_S01Q2"] == (["초록색"], [["초록색", "초록", "녹색"]])
    assert answers["DEMO_S01Q3"] == (["두 권"], [["두 권", "두권", "2권", "두", "2"]])
    assert answers["DEMO_S02Q4"] == (["막대기"], [["막대기", "긴 막대기", "막대", "긴 막대"]])
    assert answers["DEMO_S03Q3"] == (["다섯 송이"], [["다섯 송이", "다섯송이", "5송이", "다섯", "5"]])
    assert answers["DEMO_S03Q4"][1] == [["창가", "거실 창가", "거실"]]


def test_recall_draw_picks_two_of_four_questions_per_story_at_random(demo_set):
    bank = load_recall()
    picks = set()
    for _ in range(40):
        drawn = draw_questions(bank)
        for story in drawn.stories:
            questions = [q for q in drawn.questions if q.story_id == story.story_id]
            assert [q.order_in_block for q in questions] == [1, 2] and len({q.question_id for q in questions}) == 2
            assert all(q.question_id.startswith(story.story_id + "Q") for q in questions)
        picks.add(tuple(q.question_id for q in drawn.questions))
    assert len(picks) > 1


def test_recall_normal_bank_is_unchanged_and_not_affected_by_the_draw():
    bank = load_recall()
    assert [s.story_id for s in bank.stories] == ["S01", "S02", "S03", "S04", "S05"] and len(bank.questions) == 10
    assert draw_questions(bank) is bank  # 이미 지문당 질문이 2개
    ids = {q.question_id for q in lookup_questions()}  # 상담가 화면은 일반 + 시연 질문을 모두 찾을 수 있다
    assert "S01Q1" in ids and "DEMO_S01Q4" in ids


# ------------------------------------------------------------------ 목소리 반응하기 시연 대본
def test_voice_demo_scripts_and_audio_are_complete(demo_set):
    scripts = load_scripts()
    assert list(scripts) == ["demo_001", "demo_002", "demo_003", "demo_004"]
    assert [len(v) for v in scripts.values()] == [12, 12, 14, 14]
    assert [sum(1 for u in v if u.is_transition) for v in scripts.values()] == [6, 7, 9, 8]  # F/J 판정 대상(전환) 수
    assert {u.speaker for v in scripts.values() for u in v} == {"A", "B", "C"}
    raw = json.loads((Path(question_sets.REPO_ROOT) / question_sets.DEMO_VOICE_SCRIPTS).read_text(encoding="utf-8"))
    assert all(isinstance(line, list) and len(line) == 2 for lines in raw.values() for line in lines)  # {대본 ID: [[화자, 문장], ...]}
    manifest = load_manifest()
    assert available_script_ids(scripts, manifest) == list(scripts)  # 모든 화자 음성의 음원이 있다
    from activities.voice_reaction.config import VOICE_POOL

    for entry in manifest.utterances:
        assert (Path(question_sets.REPO_ROOT) / entry.file).is_file() and entry.file.startswith("demo_content/")
    for voice in VOICE_POOL:  # 기준 화자 음성("이번엔 내 목소리를 맞추면 돼")과 안내 음성
        assert (Path(question_sets.REPO_ROOT) / manifest.voice_line("cue", voice).file).is_file()
        assert (Path(question_sets.REPO_ROOT) / manifest.voice_line("guide", voice).file).is_file()
    assert len(manifest.utterances) == 52 * len(VOICE_POOL)


def test_normal_voice_scripts_are_unchanged():
    assert list(load_scripts()) == ["proto_001", "proto_002"]
    assert all(e.file.startswith("data/voice_reaction/") for e in load_manifest().utterances)


# ------------------------------------------------------------------ 미리 만든 음성(InJoon)
def test_prebuilt_speech_index_covers_dictation_and_recall_texts_in_injoon():
    index = json.loads(question_sets.DEMO_SPEECH_INDEX.read_text(encoding="utf-8"))
    assert {e["voice"] for e in index} == {"ko-KR-InJoonNeural"}
    texts = {e["text"] for e in index}
    assert all(s in texts for sentences in DEMO_SENTENCES.values() for s in sentences)  # 받아 말하기 15문장
    bank = load_recall_for_index()
    assert all(s.text in texts for s in bank.stories) and all(q.question_text in texts for q in bank.questions) and "다음 질문입니다." in texts
    assert len(index) == 15 + 3 + 12 + 1
    assert all((question_sets.DEMO_ROOT / e["file"]).is_file() and (question_sets.DEMO_ROOT / e["file"]).stat().st_size > 1000 for e in index)


def load_recall_for_index():
    question_sets.set_current(question_sets.DEMO)
    try:
        return load_recall()
    finally:
        question_sets.set_current(question_sets.NORMAL)


def test_speech_service_plays_the_prebuilt_file_for_demo_texts_and_synthesizes_everything_else():
    from speech.service import SpeechService

    class Backend:
        def __init__(self):
            self.played, self.spoken = [], []

        def play_file(self, path, cancelled):
            self.played.append(path)

        def speak(self, text, voice, cancelled):
            self.spoken.append((voice, text))

        def stop(self):
            pass

    backend = Backend()
    service = SpeechService(primary=backend, fallback_backend=Backend(), fallback={"enabled": False})
    sentence = DEMO_SENTENCES[1][0]
    service.speak(sentence, voice="ko-KR-InJoonNeural")
    assert backend.spoken == [("ko-KR-InJoonNeural", sentence)] and not backend.played  # 기본은 합성(기존 동작)
    assert service.load_prebuilt(question_sets.DEMO_SPEECH_INDEX) == 31
    service.speak(sentence, voice="ko-KR-InJoonNeural")
    assert len(backend.played) == 1 and backend.played[0].endswith("DEMO_S001.mp3") and len(backend.spoken) == 1  # 미리 만든 음원 재생
    service.speak(sentence, voice="ko-KR-SunHiNeural")  # 다른 음성이나 다른 문장은 그대로 합성한다
    service.speak("전혀 다른 문장입니다.", voice="ko-KR-InJoonNeural")
    assert len(backend.spoken) == 3
    service.clear_prebuilt()
    service.speak(sentence, voice="ko-KR-InJoonNeural")
    assert len(backend.played) == 1 and len(backend.spoken) == 4


def test_entering_and_leaving_demo_switches_the_prebuilt_audio_with_the_question_set():
    from speech.service import SpeechService

    service = SpeechService(primary=object(), fallback_backend=object(), fallback={"enabled": False})
    demo_mode.enter(service)
    assert question_sets.is_demo() and len(service.prebuilt) == 31
    demo_mode.leave(service)
    assert not question_sets.is_demo() and not service.prebuilt


# ------------------------------------------------------------------ 시연 추이와 기록 구분
def test_demo_records_belong_only_to_the_demo_trend(tmp_path):
    from core.integration.contracts import ActivitySessionResult, QualitySummary
    from core.integration.storage import IntegrationStore, ReportRepository

    result = ActivitySessionResult(
        activity_id="dictation", session_id="A1", day_session_id="F1", user_id="TEST", status="completed", planned_blocks=1, completed_blocks=1,
        started_at="2026-10-29T10:00:00", ended_at="2026-10-29T10:05:00", duration_sec=300.0, allocation_score=80.0, allocation_score_basis="word_match_rate",
        quality=QualitySummary(total_trials=1, invalid_trials=0, low_confidence_trials=None, analysis_failures=0, warnings=[]),
        trials_path=None, summary_path=None, settings_snapshot={"test_mode": True, "demo_mode": True}, scoring_version="x")
    demo_store = demo_mode.demo_store(tmp_path / "demo")
    folder = demo_store.save_activity_result("2026-10-29", result, [], None)
    payload = json.loads((folder / "result.json").read_text(encoding="utf-8"))
    assert payload["demo_mode"] is True and payload["test_mode"] is True
    assert trend.record_kind(payload) == "demo"
    loaded = ReportRepository(demo_store, include_test=True).load("TEST", "dictation", "A1")  # demo_mode 표시가 있어도 읽힌다
    assert loaded.result.session_id == "A1"
    normal_payload = {k: v for k, v in payload.items() if k != "demo_mode"}
    assert trend.record_kind({**normal_payload, "test_mode": False}) == "normal" and trend.record_kind(normal_payload) == "test"
    assert not (tmp_path / "data").exists() and IntegrationStore(tmp_path / "data").data_dir != demo_store.data_dir


# ------------------------------------------------------------------ 다섯 활동이 시작부터 끝까지
def test_five_activities_run_from_start_to_finish_in_demo_mode_with_the_demo_questions(tmp_path, monkeypatch):
    from core.integration.storage import ReportRepository
    from core.scoring.engine import load_config
    from test_five_activities_flow import ACTIVITIES, _drive, _five_registry
    from test_integration_four_activities_flow import SIM, FakeTTS
    from core.integration.services import build_services
    from ui.daily_flow.daily_flow_controller import DailyFlowController

    SIM["day"] = 8
    hardware_box = {}

    def builder(store):
        registry, hardware = _five_registry(tmp_path, monkeypatch, store)
        hardware_box["h"] = hardware  # 활동 factory가 나중에 채우는 같은 dict
        return registry

    tts, speech = FakeTTS(), FakeSpeech()
    controller = DailyFlowController(tts, object(), services=build_services(tts=tts, stt=object(), speech=speech), speech=speech,
                                     test_root=tmp_path / "test_root", demo_root=tmp_path / "demo_root", registry_builder=builder,
                                     integration_store=__import__("core.integration.storage", fromlist=["IntegrationStore"]).IntegrationStore(
                                         tmp_path / "data", tmp_path / "notes", tmp_path / "reviews"),
                                     today=lambda: date(2026, 10, 8), confirm_stop=lambda parent: True)
    try:
        _enter_test_mode(controller, "0001")
        assert controller.demo_mode and question_sets.is_demo()
        screen = controller.test_settings_screen
        assert [row.activity_id for row in screen.rows] == list(ACTIVITIES) and all(row.check.isChecked() for row in screen.rows)
        for row in screen.rows:
            row.blocks.setValue(1)
            row.per_block.setValue(1)
        screen.start_button.click()
        done = []
        for _ in ACTIVITIES:
            done.append(_drive(controller, hardware_box["h"]))
            if controller.stack.currentWidget() is controller.participation_screen:
                pass
        assert set(done) == set(ACTIVITIES)
        # 모든 활동이 끝나면 오늘의 활동 평가 -> 결과 확인하기 -> 결과
        controller.evaluation_screen.submitted.emit("시연 총평")
        controller.results_ready_screen.confirmed.emit()
        assert controller.stack.currentWidget() is controller.result_screen
        # 시연 문제로 출제됐는지: 받아 말하기 문장과 기억하고 답변하기 질문이 DEMO_ 문제이다
        repository = ReportRepository(controller.integration_store, include_test=True)
        for activity in ACTIVITIES:
            sessions = repository.list_sessions("TEST", activity)
            assert sessions and all(s.test_mode for s in sessions), activity
        dictation = repository.load("TEST", "dictation", repository.list_sessions("TEST", "dictation")[-1].session_id)
        assert dictation.trials and all(t.stimulus_id.startswith("DEMO_S") for t in dictation.trials)
        recall = repository.load("TEST", "recall_answer", repository.list_sessions("TEST", "recall_answer")[-1].session_id)
        assert recall.trials and all(t.stimulus_id.startswith("DEMO_S0") for t in recall.trials)
        flow = json.loads(next((tmp_path / "demo_root" / "data" / "TEST" / "flow").glob("*.json")).read_text(encoding="utf-8"))
        assert flow["mode"] == "demo" and len(flow["activities"]) == 5 and [r.status for r in controller.results] == ["completed"] * 5  # 다섯 활동 모두 끝까지
        assert [a["participation_level"] for a in flow["activities"]] == [4] * 5
        # 일반·테스트 기록 위치에는 아무것도 만들지 않았고, 시연 추이에는 이 세션이 보인다
        assert not (tmp_path / "test_root" / "data" / "TEST").exists() and not (tmp_path / "data" / "TEST").exists()
        sessions = trend.build_sessions("TEST", tmp_path / "demo_root" / "data", load_config(), kind="demo")
        assert len(sessions) == 1 and sessions[0].kind == "flow"
        assert trend.build_sessions("TEST", tmp_path / "demo_root" / "data", load_config(), kind="test") == [] or all(
            not s.activities for s in trend.build_sessions("TEST", tmp_path / "demo_root" / "data", load_config(), kind="test"))
    finally:
        controller._force_close = True
        controller.close()
