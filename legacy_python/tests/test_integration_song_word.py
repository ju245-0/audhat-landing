"""노래 속 단어 찾기: 활동 화면 흐름, 러너 저장(원자료·자동 분류·팩 정보·분리 저장), 테스트 세션, 중단, 상담가·사용자 화면."""
import copy
import json
import time
from datetime import date

import pytest
from PyQt5.QtCore import QEvent, Qt
from PyQt5.QtGui import QKeyEvent
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication, QLabel

from activities.song_word.pack import load_pack
from core.integration import question_sets
from core.integration.bootstrap import build_registry, build_report_service
from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.storage import IntegrationStore, ReportRepository
from core.scoring import records
from core.scoring.engine import load_config
from core.scoring.user_view import activity_card
from counselor_fixtures import widget_texts
from ui.counselor.main_window import CounselorMainWindow
from ui.counselor.screen_scoring import ScoringScreen

import pytest as _pytest_v1w  # noqa: E402

pytestmark = _pytest_v1w.mark.usefixtures("v1_like_weights")  # v2: 실제 가중치는 전부 0이라, 요소 계산을 검증하는 이 파일은 테스트 전용 0이 아닌 fixture를 쓴다

_APP = QApplication.instance() or QApplication([])
CFG = load_config()
USER = "sw_user"
TARGETS = [2000, 6000, 10000, 14000, 18000]
META = {"pack_id": "t_pack", "version": "1.0", "title": "t", "audio_file": "a.mp3", "duration_ms": 22000, "target_word": "놀이",
        "target_onsets_ms": TARGETS, "actual_count": 5, "verified": True}


class FakeTTS:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


class FakePlayer:
    """오디오 실제 시작 시각(onset)을 알려 주고, 정해진 Space 입력(t0 기준 ms)을 창에 넣는다. 실제로 소리를 내거나 기다리지 않는다."""

    def __init__(self, presses, other=()):
        self.presses, self.other, self.window = presses, other, None

    def preload(self, path):
        pass

    def stop(self):
        pass

    def reset(self):
        pass

    def play(self, path, on_onset=None):
        onset = time.perf_counter()
        if on_onset:
            on_onset(onset)
        for ms in self.presses:
            self.window.record_key("SPACE", onset + ms / 1000)
        for ms, name in self.other:
            self.window.record_key(name, onset + ms / 1000)
        return onset, 0.001


def make_pack_root(tmp_path, **changes):
    root = tmp_path / "packs"
    folder = root / "t_pack"
    folder.mkdir(parents=True)
    (folder / "a.mp3").write_bytes(b"x")
    (folder / "meta.json").write_text(json.dumps({**META, **changes}, ensure_ascii=False), encoding="utf-8")
    return root


def make_runner(tmp_path, presses, cfg=None, other=(), **meta_changes):
    from core.integration.adapters.song_word import SongWordRunner

    root = make_pack_root(tmp_path, **meta_changes)
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    player = FakePlayer(presses, other)
    runner = SongWordRunner(make_plan("song_word", "DAY1", USER, 1), build_services(tts=FakeTTS()), store=store, pack_id="t_pack",
                            pack_root=root, cfg=cfg, window_kwargs={"grace_ms": 20, "audio_player": player})
    player.window = runner.widget()
    return runner, store


def test_demo_mode_runner_only_loads_packs_from_the_demo_song_root(tmp_path, monkeypatch):
    from core.integration.adapters.song_word import SongWordRunner

    demo_root = make_pack_root(tmp_path)
    monkeypatch.setattr(question_sets, "DEMO_SONG_WORD_PACK_ROOT", demo_root)
    plan = make_plan("song_word", "DAY1", USER, 1)
    plan.settings_snapshot["demo_mode"] = True
    player = FakePlayer(ON_TIME)

    runner = SongWordRunner(plan, build_services(tts=FakeTTS()), window_kwargs={"grace_ms": 20, "audio_player": player})
    player.window = runner.widget()

    assert [pack.pack_id for pack in runner.packs] == ["t_pack"]
    assert runner.pack.audio_path == demo_root / "t_pack" / "a.mp3"
    normal_plan = make_plan("song_word", "DAY2", USER, 1)
    normal_runner = SongWordRunner(
        normal_plan, build_services(tts=FakeTTS()),
        window_kwargs={"grace_ms": 20, "audio_player": FakePlayer(ON_TIME)},
    )
    assert normal_runner.pack.pack_id == "dev_rabbit_play"
    runner.widget().close()
    normal_runner.widget().close()


def test_packaged_apple_song_loads_with_six_verified_timing_intervals():
    from core.integration.adapters.song_word import SongWordRunner

    pack = load_pack("apple_like", CFG, question_sets.DEMO_SONG_WORD_PACK_ROOT)

    assert pack.ok, pack.errors
    assert pack.target_word == "사과"
    assert pack.target_onsets_ms == [3580, 10360, 28940, 35560, 38940, 44920]
    assert pack.actual_count == 6 and pack.verified is True
    assert pack.audio_path is not None and pack.audio_path.is_file()
    assert pack.duration_ms == 53960
    assert pack.meta["timing_file"] == "timing.json"
    timing = json.loads((question_sets.DEMO_SONG_WORD_PACK_ROOT / "apple_like" / "timing.json").read_text(encoding="utf-8"))
    assert timing["target_intervals_ms"][-1] == [44920, 46700]

    plan = make_plan("song_word", "DEMO", USER, 1)
    plan.settings_snapshot["demo_mode"] = True
    player = FakePlayer([])
    runner = SongWordRunner(plan, build_services(tts=FakeTTS()), window_kwargs={"audio_player": player})
    player.window = runner.widget()
    assert [song.pack_id for song in runner.packs] == ["apple_like", "blue_whale", "duck_family"]
    runner.widget().close()


def run_to_report(runner, timeout=5.0):
    window = runner.widget()
    runner.start()
    runner.begin()  # 시작 화면과 안내문은 FlowHost가 맡는다
    end = time.time() + timeout
    while time.time() < end and window.stack.currentWidget() is not window.report_screen:
        _APP.processEvents()
        QTest.qWait(5)
    assert window.stack.currentWidget() is window.report_screen
    return window


def finish(runner, window, report="5", skipped=False):
    window.submit_report(report, skipped=skipped)
    runner.continue_after_block()  # 블록 종료 화면(FlowHost)의 계속하기를 대신 누른다. 이어서 활동이 끝난다
    end = time.time() + 3.0
    while time.time() < end and runner.result is None:
        _APP.processEvents()
        QTest.qWait(5)
    assert runner.result is not None


ON_TIME = [t + 400 for t in TARGETS]


def _folder(store, runner):
    return store.session_dir(USER, runner.result.ended_at[:10], "song_word", runner.session_id)


# ------------------------------------------------------------------ 화면 흐름 · 입력 규칙
def test_flow_has_no_feedback_before_the_report_and_never_shows_the_actual_count(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME)
    window = runner.widget()
    window = run_to_report(runner)
    assert window.target_label.text() == "목표 단어: 놀이"
    texts = " ".join(w.text() for screen in (window.play_screen, window.report_screen) for w in screen.findChildren(QLabel))
    assert "목표 단어가 몇 번 나왔나요?" in texts
    assert not [c for c in texts if c.isdigit() and c != "0"], texts  # 정답 횟수(5)나 반응 결과 숫자가 보고 전에는 나오지 않는다
    for word in ("HIT", "정답", "맞았", "틀렸", "점수"):
        assert word not in texts
    assert runner.result is None  # 보고 제출 전에는 결과가 저장되지 않았다
    assert window.skip_button.text() == "모르겠어요 / 건너뛰기" and window.report_input.validator() is not None
    finish(runner, window, "5")
    runner.stop()


def test_key_rules_space_only_scores_other_keys_are_unassigned_and_repeat_is_ignored(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, other=[(3000, "F"), (9000, "ENTER")])
    window = runner.widget()
    window._listening = True
    repeat = QKeyEvent(QEvent.KeyPress, Qt.Key_Space, Qt.NoModifier, " ", True, 1)  # 키 반복
    QApplication.sendEvent(window, repeat)
    shift = QKeyEvent(QEvent.KeyPress, Qt.Key_Shift, Qt.NoModifier)
    QApplication.sendEvent(window, shift)
    assert window._presses == []  # 반복·수정 키는 기록하지 않는다
    QTest.keyClick(window, Qt.Key_Space)
    assert [name for name, _ in window._presses] == ["SPACE"]
    window._presses.clear()
    window._listening = False
    window = run_to_report(runner)
    finish(runner, window, "5")
    raw = records.load_record(_folder(store, runner))["raw"]
    assert [p["key"] for p in raw["other_keys"]] == ["F", "ENTER"] and len(raw["input"]["presses"]) == 5
    assert all(p["t_ms"] >= 0 for p in raw["presses_all"])  # t0(오디오 실제 시작) 기준 ms
    ev = runner.evaluation
    assert ev["counts"]["UNA"] == 2 and ev["counts"]["HIT"] == 5 and ev["quality"]["flags"]["UNA"] == 2
    runner.stop()


# ------------------------------------------------------------------ 저장
def test_completed_session_saves_raw_auto_classification_pack_config_and_separate_report(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME + [8300, 21000])  # 둘 다 어떤 정답의 범위에도 속하지 않음 = 추가 입력
    finished = []
    runner.finished.connect(finished.append)
    window = run_to_report(runner)
    finish(runner, window, "3")
    assert len(finished) == 1 and runner.result.status == "completed"
    folder = _folder(store, runner)
    record = records.load_record(folder)
    assert record["activity_id"] == "song_word" and record["config"]["version"] and record["test_mode"] is False
    assert record["audio_pack"] == {"id": "t_pack", "version": "1.0", "verified": True, "placeholder": False}
    raw = record["raw"]
    assert raw["input"]["windowMs"] == 800 and raw["input"]["lateTolMs"] == 700 and raw["input"]["marginMs"] == 200  # config에서 읽은 값(v2: late 끝 +300ms, 안전 마진 200ms)
    assert raw["params"]["response_window_temporary"] is True and raw["params"]["late_tolerance_temporary"] is True and raw["params"]["grace_ms"] == 1500
    assert raw["input"]["targets"] == TARGETS and "nontargets" not in raw["input"] and raw["input"]["actualCount"] == 5
    assert raw["report"] == {"status": "VALID", "reported": 3, "raw_text": "3", "skipped": False}  # 실시간 입력과 분리해 저장
    assert "reported" in raw["input"] and raw["input"]["presses"] == [p["t_ms"] for p in raw["presses_all"] if p["key"] == "SPACE"]
    auto = record["auto"]["results"][0]
    assert auto["counts"]["HIT"] == 5 and auto["counts"]["COM"] == 2 and [e["code"] for e in auto["errors"]] == ["COM", "COM", "CNT"]
    assert not (folder / records.CORRECTIONS_FILE).exists()  # 정정은 별도 파일, 처음에는 없음
    result = ReportRepository(store).load(USER, "song_word", runner.session_id)
    assert result.result.settings_snapshot["pack"]["id"] == "t_pack" and result.result.settings_snapshot["temporary"] is True
    assert result.result.settings_snapshot["window_ms"] == 800 and "임시값" in " ".join(result.result.quality.warnings)
    assert len(result.trials) == 7 and result.result.allocation_score == pytest.approx(runner.evaluation["score"]["S"])  # 정답 5 + 추가 입력 2
    assert [t.outcome_label for t in result.trials] == ["hit"] * 5 + ["extra"] * 2  # 비목표 기회·정상 거부 trial이 없다
    assert runner.evaluation["score"]["S"] == pytest.approx(5 / 7 * 100, abs=0.06)
    assert runner.evaluation["report_extra"]["signed"] == -2
    runner.stop()


def test_skipped_and_invalid_reports_are_recorded_with_their_status(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME)
    finish(runner, run_to_report(runner), None, skipped=True)
    raw = records.load_record(_folder(store, runner))["raw"]
    assert raw["report"]["status"] == "NO_RESPONSE" and raw["input"]["reported"] is None and runner.evaluation["counts"]["CNT"] == 0
    runner.stop()
    runner, store = make_runner(tmp_path / "b", ON_TIME)
    finish(runner, run_to_report(runner), "다섯")
    raw = records.load_record(_folder(store, runner))["raw"]
    assert raw["report"]["status"] == "INVALID" and raw["report"]["raw_text"] == "다섯" and raw["input"]["reported"] is None
    assert any("숫자로 해석할 수 없어" in w for w in runner.result.quality.warnings)
    runner.stop()


def test_unverified_pack_is_counted_as_a_normal_record_and_only_labelled_before_verification(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, verified=False)
    window = run_to_report(runner)
    finish(runner, window, "5")
    assert any("검증 전" in w for w in runner.result.quality.warnings)
    assert not any("테스트 세션" in w for w in runner.result.quality.warnings)
    assert not runner.result.test_mode and not runner.result.partial and runner.result.status == "completed"
    assert records.load_record(_folder(store, runner))["test_mode"] is False
    assert len(ReportRepository(store).list_sessions(USER, "song_word")) == 1  # 일반 조회에 나온다
    from core.scoring.weekly import load_session_evaluations, summarize, week_range

    start, end = week_range(date.fromisoformat(runner.result.ended_at[:10]))
    sessions = load_session_evaluations(ReportRepository(store), USER, start, end, CFG)
    weekly = summarize(CFG, sessions, start, end)
    assert weekly["sessions"] == 1 and weekly["excluded"]["test_sessions"] == 0  # 주간 집계에 들어간다
    runner.stop()


def test_null_config_values_mean_no_score_but_raw_counts_are_kept(tmp_path):
    cfg = copy.deepcopy(CFG)
    cfg["activities"]["song_word"]["response_window_ms"] = None
    runner, store = make_runner(tmp_path, ON_TIME, cfg=cfg)
    finish(runner, run_to_report(runner), "5")
    assert runner.result.allocation_score is None and runner.evaluation["insufficient"].startswith("자료 부족")
    assert runner.params["graceMs"] is None and runner.widget().grace_ms == 20  # 기다림은 계속하되 점수는 계산하지 않는다
    raw = records.load_record(_folder(store, runner))["raw"]
    assert raw["input"]["windowMs"] is None and len(raw["input"]["presses"]) == 5  # 입력은 그대로 보존(분류만 보류)
    runner.stop()


def test_invalid_pack_plays_but_is_not_scored_and_shows_the_reason(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, target_onsets_ms=[6000, 2000, 10000, 14000, 18000])  # 정렬되지 않은 시각
    assert not runner.pack.ok
    finish(runner, run_to_report(runner), "5")
    assert runner.result.allocation_score is None and "음원 팩 검증 실패" in runner.evaluation["insufficient"]
    assert any("음원 팩 검증 실패" in w for w in runner.result.quality.warnings)
    runner.stop()


# ------------------------------------------------------------------ 중단 · 키 필터
def test_stop_before_completion_removes_the_global_key_filter_and_saves_an_aborted_result(tmp_path, monkeypatch):
    state = {"installed": 0, "removed": 0}
    app = QApplication.instance()
    install, remove = app.installEventFilter, app.removeEventFilter
    monkeypatch.setattr(app, "installEventFilter", lambda o: (state.__setitem__("installed", state["installed"] + 1), install(o))[1], raising=False)
    monkeypatch.setattr(app, "removeEventFilter", lambda o: (state.__setitem__("removed", state["removed"] + 1), remove(o))[1], raising=False)
    runner, store = make_runner(tmp_path, ON_TIME)
    aborted, finished = [], []
    runner.aborted.connect(aborted.append)
    runner.finished.connect(finished.append)
    runner.start()
    runner.begin()
    runner.stop()
    runner.stop()
    _APP.processEvents()
    assert finished == [] and len(aborted) == 1 and runner.result.status == "aborted"
    assert state["installed"] == state["removed"] == 1
    assert records.load_record(_folder(store, runner)) is None  # 끝까지 못 한 세션은 채점 기록을 만들지 않는다
    assert not runner.widget().worker.isRunning()


# ------------------------------------------------------------------ 상담가 · 사용자 화면 · 등록
def test_counselor_screen_shows_counts_first_temporary_values_and_report_numbers(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME[:4] + [4100])  # 마지막 정답은 miss, 4100은 어떤 정답의 범위에도 속하지 않아 추가 입력
    finish(runner, run_to_report(runner), "3")
    runner.stop()
    repository = ReportRepository(store)
    from scoring_helpers import ctx_for

    screen = ScoringScreen(ctx_for(USER, "song_word", runner.session_id), repository)
    titles = [w.text() for w in screen.findChildren(QLabel) if w.text().startswith(("원자료 건수", "오류 분포", "요소별 값", "반응 시간 (", "활동 요약 점수 (", "활동 점수 ="))]
    assert titles[0] == "원자료 건수" and titles[-1].startswith("활동 점수 = 정답률")
    counts = {code: card.value_label.text() for code, card in screen.raw_cards.items()}
    assert counts["HIT"] == "4" and counts["OMI"] == "1" and counts["COM"] == "1" and counts["CNT"] == "1"
    assert "임시값(미확정)" in screen.temporary_label.text() and "hit 범위 800 ms" in screen.song_params_label.text()
    assert "정답률 " in screen.song_accuracy_label.text() and "보고 정확도 60%" in screen.song_extra_label.text()  # 보고 정확도는 정답률과 따로
    assert "R=3" in screen.report_label.text() and "N=5" in screen.report_label.text() and "R−N=-2" in screen.report_label.text()
    assert "B−R" in screen.report_label.text() and "기록만" in screen.report_label.text()
    rows = {r["item"]: r["auto"] for r in screen.evaluation["rows"]}
    assert rows["T18000"] == "OMI" and rows["T2000"] == "HIT" and list(rows.values()).count("추가 입력") == 1
    assert not [r for r in rows if r.startswith("N")]  # 비목표 기회 행이 없다
    assert [screen.element_table.item(r, 0).text() for r in range(6)] == ["청각적 선택적 주의력", "청각적 지속적 주의력", "청각적 전환 주의력", "청각 기반 억제력", "청각적 작업기억력", "정보처리속도"]
    assert "변동성(CV) -" in screen.rt_label.text()
    screen.apply_correction("T18000", "set_outcome", codes=[], note="내가 들어 보니 눌렀음")  # 상담가 정정은 별도 필드
    assert screen.evaluation["counts"]["OMI"] == 0 and screen.evaluation["auto_counts"]["OMI"] == 1


def test_unverified_song_shows_in_the_normal_counselor_with_a_before_verification_label_only(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME, verified=False)
    finish(runner, run_to_report(runner), "5")
    runner.stop()
    registry = build_registry(store=store)
    normal = CounselorMainWindow(USER, None, service=build_report_service(registry, store), daily_dir=tmp_path / "d")
    try:
        normal.select_activity("song_word")
        labels_text = " ".join(widget_texts(normal.stack.widget(0))["labels"])
        assert "검증 전" in labels_text and "테스트 세션: 주간 집계와 보고서에서 제외됩니다" not in labels_text
        assert "(테스트)" not in normal.session_selector.itemText(0)
    finally:
        normal.close()
    service = build_report_service(build_registry(store=store), store, include_test=True)
    win = CounselorMainWindow(USER, None, service=service, test_mode=True, daily_dir=tmp_path / "d")
    try:
        assert win.tab_buttons["song_word"].isEnabled()
        win.select_activity("song_word")
        warnings = " ".join(widget_texts(win.stack.widget(0))["labels"])
        assert "임시값(미확정)" in warnings and "검증 전" in warnings
        for index in range(win.stack.count()):
            win.stack.setCurrentIndex(index)
            _APP.processEvents()
    finally:
        win.close()


def test_user_card_shows_counts_then_report_numbers_without_judgement_words(tmp_path):
    runner, store = make_runner(tmp_path, ON_TIME)
    finish(runner, run_to_report(runner), "4")
    runner.stop()
    card = activity_card(ReportRepository(store), USER, "song_word", runner.session_id, date.today())
    assert card["lines"][0] == "목표 단어가 들릴 때 알맞게 누른 횟수: 5 / 5" and "내가 센 횟수: 4 · 실제 횟수: 5" in card["lines"]
    for word in ("진단", "능력", "향상", "악화", "치료"):
        assert not any(word in line for line in card["lines"])


def test_registry_puts_song_word_in_the_daily_plan_and_it_can_be_switched_off():
    registry = build_registry()
    assert "song_word" in [m.activity_id for m in registry.list()]  # 5개 활동 모두 오늘의 활동 선정 대상
    assert registry.get("song_word").runner_factory is not None and registry.get("song_word").report_adapter is not None
    off = build_registry(song_word_daily=False)
    assert "song_word" not in [m.activity_id for m in off.list()]  # 스위치: SONG_WORD_IN_DAILY_PLAN
    enabled = build_registry(song_word_daily=True)
    manifest = enabled.get("song_word").manifest
    assert manifest.enabled and manifest.block_spec.trials_per_block == 1 and "song_word" in [m.activity_id for m in enabled.list()]


def test_dev_check_screen_can_load_a_collected_record_in_the_same_format(tmp_path):
    from ui.dev.scoring_check_window import ScoringCheckWindow

    runner, store = make_runner(tmp_path, ON_TIME + [8300])
    finish(runner, run_to_report(runner), "4")
    runner.stop()
    window = ScoringCheckWindow()
    try:
        tab = window.activity_tabs["song_word"]
        assert tab.load_collected([tmp_path / "empty"]) is False
        assert tab.load_collected([tmp_path / "data"]) is True
        assert tab.evaluation["counts"] == runner.evaluation["counts"] and tab.evaluation["counts"]["COM"] == 1
        assert "t_pack" in tab.status.text()
        tab.compare()
        assert tab.compare_label.text() == "JS 엔진과 결과가 같음"
    finally:
        window.close()


def test_verified_session_enters_the_weekly_summary_with_exposure_corrected_ratios(tmp_path):
    from core.scoring.weekly import load_session_evaluations, summarize, week_range

    runner, store = make_runner(tmp_path, ON_TIME[:3] + [4100])
    finish(runner, run_to_report(runner), "5")
    runner.stop()
    start, end = week_range(date.fromisoformat(runner.result.ended_at[:10]))
    sessions = load_session_evaluations(ReportRepository(store), USER, start, end, CFG)
    weekly = summarize(CFG, sessions, start, end)
    assert weekly["sessions"] == 1 and weekly["valid_trials"] == {"song_word": runner.evaluation["n"]}
    assert weekly["raw_counts"]["song_word"]["HIT"] == 3 and weekly["raw_counts"]["song_word"]["OMI"] == 2
    assert weekly["rt"]["song_word"]["median"] == pytest.approx(400) and weekly["rt"]["song_word"]["cv"] is None  # 최소 시행 수 미확정 -> 자료 부족
    assert all(isinstance(weekly["elements"][k], dict) for k in ("selective", "sustained", "processing_speed", "working_memory"))  # 노출(기회 수)로 보정한 비율
    assert weekly["L"]["working_memory"] == 0 and weekly["excluded"]["INP"] == 0


def test_old_records_with_non_target_data_are_recalculated_with_the_new_rules_for_the_counselor(tmp_path):
    """옛 기록(비목표 기회가 들어 있는 원자료)도 볼 때마다 원자료에서 새 규칙으로 다시 계산한다."""
    runner, store = make_runner(tmp_path, ON_TIME + [8300])
    finish(runner, run_to_report(runner), "5")
    runner.stop()
    folder = _folder(store, runner)
    path = folder / records.RECORD_FILE
    legacy = json.loads(path.read_text(encoding="utf-8"))
    legacy["raw"]["input"]["nontargets"] = [4000, 8000, 12000, 16000]  # 옛 형식
    path.write_text(json.dumps(legacy, ensure_ascii=False), encoding="utf-8")
    service = build_report_service(build_registry(store=store), store)
    context = service.load(USER, "song_word", runner.session_id)
    assert [t.outcome_label for t in context.trials] == ["hit"] * 5 + ["extra"]
    assert context.result.allocation_score == pytest.approx(5 / 6 * 100, abs=0.06) and context.result.scoring_version == "sw-0.2"
    assert context.summary.metrics["extra_inputs"] == 1 and context.summary.metrics["rt_hit_median"] == pytest.approx(400, abs=5)
    assert context.summary.metrics["report_accuracy"] == [1.0]
    from ui.counselor.song_timeline import SongTimeline

    panels = context.adapter.detail_panels(context)  # 곡마다 타이밍 그림 하나
    pictures = [w for panel in panels for w in panel.findChildren(SongTimeline)]
    assert len(pictures) == 1 and len(pictures[0].data.targets) == 5 and len(pictures[0].data.extras) == 1
    win = CounselorMainWindow(USER, None, service=service, daily_dir=tmp_path / "d")
    try:
        win.select_activity("song_word")
        texts = " ".join(widget_texts(win.stack.widget(0))["labels"])
        assert "비목표" not in texts and "정상 거부" not in texts
    finally:
        win.close()
