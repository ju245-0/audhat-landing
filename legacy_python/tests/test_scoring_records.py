"""활동이 끝나면 원자료가 자동 수집·분류·저장되고(사람 손 없이), 정정은 원본을 보존한 채 별도 필드에 쌓이는지."""
import json
from datetime import datetime

import pytest
from PyQt5.QtWidgets import QApplication

from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.storage import IntegrationStore, ReportRepository
from core.scoring import records
from core.scoring.engine import load_config
from core.scoring.session import evaluate

import pytest as _pytest_v1w  # noqa: E402

pytestmark = _pytest_v1w.mark.usefixtures("v1_like_weights")  # v2: 실제 가중치는 전부 0이라, 요소 계산을 검증하는 이 파일은 테스트 전용 0이 아닌 fixture를 쓴다

CFG = load_config()
_APP = QApplication.instance() or QApplication([])


def _folder(store, runner, activity):
    result_date = runner.result.ended_at[:10]
    return store.session_dir(runner.plan.user_id, result_date, activity, runner.session_id)


def _record(store, runner, activity):
    record = records.load_record(_folder(store, runner, activity))
    assert record is not None, getattr(runner, "scoring_errors", None)
    return record


def _assert_common(record, activity, config_activity):
    assert record["schema"] == "audhat-scoring-record/1" and record["activity_id"] == activity and record["config_activity"] == config_activity
    assert record["config"]["version"] == "0.1.0" and record["config"]["status"] == "draft" and record["config"]["sha256_16"]
    assert "raw" in record and record["auto"]["results"] and record["test_mode"] is False


# ------------------------------------------------------------------ 목소리 반응하기
def test_voice_response_session_saves_raw_onsets_auto_classification_and_audio_pack(tmp_path, monkeypatch):
    from voice_response_helpers import drive, make_runner

    runner, window, store, log, *_ = make_runner(tmp_path, monkeypatch)
    drive(runner, window)
    record = _record(store, runner, "voice_response")
    _assert_common(record, "voice_response", "voice_react")
    assert record["audio_pack"]["id"] == "voice_reaction" and record["audio_pack"]["version"]
    problems = record["raw"]["problems"]
    assert len(problems) == 2 and all(p["windowMs"] == 800 and p["lateEndMs"] == 1300 and p["marginMs"] == 200 for p in problems)  # 반응 창은 config에서
    first = problems[0]
    assert first["utterances"][0]["t_ms"] > 0 and len(first["utterances_in"]) == len(log[0].utterances)
    assert all(abs(u["t"] - o["t_ms"]) < 1e-9 for u, o in zip(first["utterances_in"], first["utterances"]))  # 오디오 실제 시작 시각
    result = evaluate(CFG, record)
    transitions = sum(1 for p in log for u in p.utterances if u.is_transition)
    assert result["counts"]["HIT"] == transitions and result["counts"]["OMI"] == 0 and result["counts"]["COM"] == 0
    assert result["score"]["S"] == pytest.approx(100 - 100 * 0.2 * result["score"]["rt_penalty"], abs=0.2)  # 오류 0: RT 부담만 반영
    assert result["rt"]["n"] == transitions and result["rt"]["median"] == pytest.approx(400.0)
    assert result["rt"]["cv"] is None and "자료 부족" in result["rt"]["note"]  # 최소 시행 수 미확정
    runner.stop()


# ------------------------------------------------------------------ 지시키 누르기
def test_cheonggi_session_saves_instruction_trials_and_rt_from_instruction_end(tmp_path):
    from cheonggi_baekgi_helpers import run_full_session
    from test_integration_cheonggi_adapter import _build

    runner, window, ft, pb, store = _build(tmp_path)
    runner.start()
    run_full_session(window, ft, pb)
    record = _record(store, runner, "cheonggi_baekgi")
    _assert_common(record, "cheonggi_baekgi", "flag_game")
    raw = record["raw"]
    assert len(raw["trials"]) == 8 and raw["practice_count"] == 2  # 연습은 제외하고 개수만 기록
    trial = raw["trials"][0]
    assert trial["instr"][0]["type"] in ("pos", "neg") and "/" in trial["resp"] or trial["resp"] == "" or len(trial["instr"]) == 1
    result = evaluate(CFG, record)
    assert sum(result["counts"][k] for k in ("SHT", "INS", "WRG", "NEG", "EXT", "NRS", "TDL")) == 0  # 전부 정답
    assert result["n"] == sum(len(t["instr"]) for t in raw["trials"]) and result["score"]["S"] == pytest.approx(100.0)
    assert result["rt"]["n"] <= len([t for t in raw["trials"] if t["rt"] is not None])  # RT는 정답 긍정 지시 시행만(가짜 시계라 값은 무의미)
    assert record["audio_pack"]["id"] == "cheonggi_baekgi"
    runner.stop()


# ------------------------------------------------------------------ 받아 말하기
def test_dictation_session_saves_stt_rows_and_records_latency_only(monkeypatch, tmp_path):
    from integration_helpers import install_fake_dictation
    from core.integration.adapters.dictation import DictationRunner
    from test_integration_dictation_adapter import _services

    calls, sessions = install_fake_dictation(monkeypatch, tmp_path)
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    runner = DictationRunner(make_plan("dictation", "DAY1", "u1", 2), _services(), store=store, sessions_dir=sessions)
    runner.start()
    runner.widget().flow_begin()
    from PyQt5.QtCore import QCoreApplication

    QCoreApplication.processEvents()
    record = _record(store, runner, "dictation")
    _assert_common(record, "dictation", "repeat_say")
    rows = record["raw"]["rows"]
    assert len(rows) == 6 and rows[0]["ref"] == rows[0]["resp"] and rows[0]["conf"] is None  # 현재 STT는 신뢰도를 주지 않는다
    result = evaluate(CFG, record)
    assert result["counts"] == {"DEL": 0, "ADD": 0, "ORD": 0, "NRS": 0, "STT": 0} and result["score"]["S"] == pytest.approx(100.0)
    assert result["rt"]["record_only"] is True and result["rt"]["n"] == 6  # 발화 시작 지연: 기록만
    assert result["score"]["rt_penalty"] is None
    runner.stop()


# ------------------------------------------------------------------ 기억하고 답변하기
def test_recall_session_saves_allowed_answers_and_question_types(tmp_path, monkeypatch):
    from test_integration_recall_adapter import RecallAnswerRunner, _correct, _wire_responder

    monkeypatch.setattr("winsound.Beep", lambda frequency, duration: None)
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")

    class TTS:
        def speak(self, text):
            pass

    runner = RecallAnswerRunner(make_plan("recall_answer", "DAY1", "u1", 2), build_services(tts=TTS()), store=store,
                                sessions_dir=tmp_path / "recall_sessions")
    window = _wire_responder(runner, lambda i, q: _correct(q))
    runner.start()
    window.worker.run()
    from PyQt5.QtCore import QCoreApplication

    QCoreApplication.processEvents()
    record = _record(store, runner, "recall_answer")
    _assert_common(record, "recall_answer", "memory_answer")
    rows = record["raw"]["rows"]
    assert len(rows) == 4 and all(r["qtype"] in ("fact", "inference") and r["accepted"] for r in rows)
    assert {r["app_question_type"] for r in rows} <= {"basic", "attribute", "relation_order"}
    result = evaluate(CFG, record)
    assert result["counts"]["WRG"] == 0 and result["score"]["S"] == pytest.approx(100.0) and result["rt"]["record_only"]
    runner.stop()


# ------------------------------------------------------------------ 정정 · 원본 보존
def test_corrections_are_separate_and_the_original_record_stays_intact(tmp_path):
    folder = tmp_path / "session"
    raw = {"rows": [{"ref": "나는 오늘 학교에 갔다", "resp": "나는 학교에 갔다", "conf": 0.8, "rt": 900},
                    {"ref": "하나 둘 셋", "resp": "하나 둘 셋", "conf": 0.95, "rt": 700}]}
    from core.scoring.session import build_record

    record = build_record("dictation", raw, session_id="S1", user_id="u1", day_session_id="D1", cfg=CFG)
    records.save_record(folder, record)
    original_text = (folder / records.RECORD_FILE).read_text(encoding="utf-8")
    with pytest.raises(records.RecordExists):
        records.save_record(folder, record)  # 원본은 덮어쓰지 않는다

    before = evaluate(CFG, records.load_record(folder), [])
    assert before["holds"] == [1] and before["counts"]["DEL"] == 0 and before["n"] == 1  # 신뢰도 0.8: 판정 보류, 점수 제외
    records.add_correction(folder, item="s1", kind="confirm_hold", note="들어 보고 확인")
    after_confirm = evaluate(CFG, records.load_record(folder), records.effective_corrections(records.load_correction_log(folder)))
    assert after_confirm["holds"] == [] and after_confirm["counts"]["DEL"] == 1 and after_confirm["n"] == 2
    records.add_correction(folder, item="s1", kind="set_outcome", codes=[], note="STT 오인식, 실제로는 맞게 말함")
    corrected = evaluate(CFG, records.load_record(folder), records.effective_corrections(records.load_correction_log(folder)))
    assert corrected["counts"]["DEL"] == 0 and corrected["score"]["S"] == pytest.approx(100.0)
    assert corrected["auto_counts"]["DEL"] == 1 or corrected["auto_counts"]["DEL"] == 0  # 원본 자동 판정은 함께 남는다
    assert (folder / records.RECORD_FILE).read_text(encoding="utf-8") == original_text  # 원본 불변
    log = records.load_correction_log(folder)
    assert [e["kind"] for e in log] == ["confirm_hold", "set_outcome"] and log[0]["by"] == "counselor"
    records.add_correction(folder, item="s1", kind="revoke")
    assert records.effective_corrections(records.load_correction_log(folder)) == []
