"""새 채점 체계 테스트용: 합성 원자료로 세션 폴더(result.json + scoring.json)를 만든다."""
from types import SimpleNamespace

from core.integration.contracts import ActivitySessionResult, QualitySummary
from core.integration.schema import CommonTrial
from core.scoring import records
from core.scoring.engine import load_config
from core.scoring.session import build_record

CFG = load_config()


def save_synthetic_session(store, user_id, app_activity, session_id, session_date, raw, *, test_mode=False, status="completed",
                           audio_pack=None):
    """result.json(공통)과 scoring.json(원자료+자동 분류)을 쓴다. 폴더를 돌려준다."""
    snapshot = {"test_mode": True} if test_mode else {}
    result = ActivitySessionResult(
        app_activity, session_id, "DAY_S", user_id, status, 1, 1, f"{session_date}T10:00:00", f"{session_date}T10:05:00", 300.0, None, None,
        QualitySummary(total_trials=1), None, None, snapshot, "t-1")
    trials = [CommonTrial(user_id, session_id, "DAY_S", app_activity, 1, 1, score=100.0)]
    folder = store.save_activity_result(session_date, result, trials, None)
    record = build_record(app_activity, raw, session_id=session_id, user_id=user_id, day_session_id="DAY_S", test_mode=test_mode,
                          audio_pack=audio_pack, cfg=CFG)
    records.save_record(folder, record)
    return folder


def ctx_for(user_id, app_activity, session_id):
    return SimpleNamespace(user_id=user_id, activity_id=app_activity, session_id=session_id)


def voice_raw_sample(n_transitions=4, late=False, extra_press=False):
    """화자 A(기준) B A B ... : 전환 n개, 모두 정답 키로 400ms에 반응(late=True면 900ms)."""
    window = {"windowMs": 800, "lateEndMs": 1000}
    utterances, presses = [{"spk": "A", "t": 0}], []
    spk = "A"
    for i in range(n_transitions):
        spk = "B" if spk == "A" else "A"
        t = 3000 * (i + 1)
        utterances.append({"spk": spk, "t": t})
        presses.append({"key": "J" if spk == "B" else "F", "t": t + (900 if late else 400)})
    if extra_press:
        presses.append({"key": "F", "t": 200})  # 첫 발화(비전환)에 입력 -> COM
    return {"problems": [{"problem_index": 0, "script_id": "s", "reference_speaker": "A", "replays": 0, **window,
                          "utterances_in": utterances, "presses": presses,
                          "utterances": [{"index": i, "spk": u["spk"], "t_ms": u["t"], "duration_ms": 2000, "voice": "v"}
                                         for i, u in enumerate(utterances)],
                          "press_events": [{"key": p["key"], "t_ms": p["t"]} for p in presses]}]}
