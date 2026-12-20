"""앱이 활동 중 수집한 원자료를 채점 엔진의 입력 형식으로 맞추는 어댑터.

엔진 입력 형식과 앱이 얻는 값이 다른 곳(맞춘 방법, 맞추지 못한 곳)은 AUTONOMOUS_LOG.md에 적었다.
- 목소리 반응하기: 오디오 실제 시작 시각(onset)과 키 입력 시각을 같은 시계(ms)로 넘긴다. 반응 창은 config(late_hit_start_ms, response_window_ms).
- 지시키 누르기: 지시 목록(DSL)과 응답 키열(구분 키 = "/"), 지시 종료 기준 RT.
- 받아 말하기: 원문, STT 인식 문장, STT 신뢰도(없으면 None), 발화 시작 지연(기록만).
- 기억하고 답변하기: 허용 답변 목록, 응답 문장, 질문 유형(fact/inference), 검토 필요 여부.
"""
from __future__ import annotations

from typing import Any, Iterable

from core.scoring.engine import window_params

# 기억하고 답변하기 앱의 질문 유형 -> 새 채점의 질문 유형 [가정]
RECALL_QTYPE_MAP = {"basic": "fact", "attribute": "fact", "relation_order": "inference"}
SPACE_CHAR = "␣"


def voice_raw(raw_problems: Iterable[dict], cfg: dict) -> dict:
    """worker.raw_problems(문제별 발화 onset·키 입력) -> 엔진 입력. 시각은 모두 perf_counter 기준 ms."""
    params = window_params(cfg, "voice_react")
    problems = []
    for p in raw_problems:
        problems.append({
            "problem_index": p["problem_index"], "script_id": p["script_id"], "reference_speaker": p["reference_speaker"],
            "replays": p.get("replays", 0), "windowMs": params["windowMs"], "lateEndMs": params["lateEndMs"],
            "marginMs": params.get("marginMs"),
            "utterances_in": [{"spk": u["spk"], "t": u["t_ms"]} for u in p["utterances"]],
            "presses": [{"key": k["key"], "t": k["t_ms"]} for k in p["presses"]],
            "utterances": p["utterances"], "press_events": p["presses"],
        })
    return {"problems": problems}


def flag_raw(records: Iterable[Any], cfg: dict) -> dict:
    """지시키 누르기 TrialRecord 목록 -> 엔진 입력. 연습·무효 시행은 제외(연습 수만 기록)."""
    from activities.cheonggi_baekgi.items import parse_dsl

    trials, practice = [], 0
    for r in records:
        if r.is_practice:
            practice += 1
            continue
        if r.invalid:
            continue
        instructions = parse_dsl(r.dsl).instructions
        instr = [{"type": "neg", "key": i.key} if i.neg else {"type": "pos", "key": i.key, "count": i.count} for i in instructions]
        rt = None
        offsets = r.rt_clause_offset_ms or []
        for index, ins in enumerate(instructions):  # 지시 종료 -> 첫 버튼 입력, 긍정 지시 중 첫 번째 값
            if not ins.neg and index < len(offsets) and offsets[index] is not None:
                rt = offsets[index]
                break
        trials.append({
            "instr": instr, "resp": (r.response_events or "").replace(SPACE_CHAR, "/"), "rt": rt, "text": r.dsl,
            "item_id": r.item_id, "trial_index": r.trialindex, "block_index": r.blockindex,
            "audio_onset_ms": r.audio_onset_ms, "audio_offset_ms": r.audio_offset_ms, "clauses": r.clauses,
            "key_events": r.key_events, "early_response": r.early_response,
        })
    return {"trials": trials, "practice_count": practice, "chatter_ignored": sum(getattr(r, "chatter_ignored", 0) or 0 for r in records if not r.is_practice)}


def repeat_raw(trials: Iterable[Any]) -> dict:
    """받아 말하기 TrialRecord 목록 -> 엔진 입력. STT 신뢰도는 오류 단어에 붙은 값 중 최솟값(엔진이 없으면 None)."""
    rows = []
    for t in trials:
        confidences = [e.stt_confidence for e in t.word_level_errors if getattr(e, "stt_confidence", None) is not None]
        rows.append({
            "ref": t.original_text, "resp": t.stt_text or "", "conf": min(confidences) if confidences else None,
            "rt": None if t.response_delay_sec is None else t.response_delay_sec * 1000,
            "sentence_id": t.sentence_id, "trial_index": t.trial_index, "block_index": t.block_index,
        })
    return {"rows": rows}


def recall_raw(records: Iterable[Any], questions: dict[str, Any]) -> dict:
    """기억하고 답변하기 TrialRecord 목록 + {question_id: Question} -> 엔진 입력. 무효 시행은 제외."""
    rows = []
    for r in records:
        if r.invalid:
            continue
        q = questions.get(r.question_id)
        accepted: list[str] = []
        pending: list[str] = []
        if q is not None:
            for unit in q.units:
                for form in [unit.canonical, *unit.accepted]:
                    if form and form not in accepted:
                        accepted.append(form)
                pending += list(unit.pending_accepted)
        rows.append({
            "accepted": accepted, "resp": r.response_text_raw or "", "rt": None,  # 신호음 이후 발화 시작 지연은 아직 수집하지 못한다(타자 입력 활동)
            "qtype": RECALL_QTYPE_MAP.get(r.question_type, "fact"), "app_question_type": r.question_type,
            "review": bool(r.needs_review), "pending_accepted": pending, "question_id": r.question_id, "story_id": r.story_id,
            "trial_index": r.trialindex, "block_index": r.blockindex, "first_key_latency_ms": r.first_key_latency_ms,
            "input_mode": "typed",
        })
    return {"rows": rows}


def song_raw(pack, params: dict, presses: Iterable[dict], report: dict) -> dict:
    """노래 속 단어 찾기: 음원 팩 + config 값 + 키 입력(t0 기준 ms) + 사후 보고 -> 엔진 입력.

    - Space만 엔진의 presses로 넘기고, 다른 키는 점수에 넣지 않는 입력(UNA)으로 따로 세어 점수에서 제외한다.
    - 실시간 입력 자료(input.presses, presses_all)와 사후 보고(report)는 분리해 저장한다.
    - 반응 창·늦은 구간 폭은 호출하는 쪽이 config에서 읽어 params로 넘긴다(여기서 만들지 않는다).
    """
    all_presses = [{"t_ms": float(p["t_ms"]), "key": p["key"]} for p in presses]
    space = [p["t_ms"] for p in all_presses if p["key"] == "SPACE"]
    return {
        "input": {"windowMs": params["windowMs"], "lateTolMs": params["lateTolMs"], "marginMs": params.get("marginMs"), "durationMs": pack.duration_ms,
                  "targets": list(pack.target_onsets_ms), "presses": space,
                  "reported": report.get("reported"), "actualCount": pack.actual_count},
        "presses_all": all_presses, "other_keys": [p for p in all_presses if p["key"] != "SPACE"],
        "report": dict(report),
        "pack": {**pack.identity(), "target_word": pack.target_word, "placeholder": pack.placeholder},
        "pack_errors": list(pack.errors),
        "params": {"window_ms": params["windowMs"], "late_tol_ms": params["lateTolMs"], "margin_ms": params.get("marginMs"), "grace_ms": params.get("graceMs"),
                   "response_window_temporary": params.get("response_window_temporary", False),
                   "late_tolerance_temporary": params.get("late_tolerance_temporary", False)},
    }
