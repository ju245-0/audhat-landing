import json
from pathlib import Path
from typing import Optional

from core.data_root import DATA_ROOT

from activities.dictation.question_bank import load_lookup_sentences
from activities.dictation.schema import SessionSummaryRecord, TrialRecord
from activities.dictation.scoring import compute_sentence_meaning_score

DEFAULT_SESSIONS_DIR = DATA_ROOT / "sessions"


def _trials_path(session_id: str, base_dir: Path = DEFAULT_SESSIONS_DIR) -> Path:
    return base_dir / f"{session_id}.json"


def _summary_path(session_id: str, base_dir: Path = DEFAULT_SESSIONS_DIR) -> Path:
    """문항 단위 데이터와 분리 저장한다 (스펙 9번: 세션 요약은 별도 저장)."""
    return base_dir / f"{session_id}_summary.json"


def save_trial(trial: TrialRecord, base_dir: Path = DEFAULT_SESSIONS_DIR) -> None:
    base_dir.mkdir(parents=True, exist_ok=True)
    path = _trials_path(trial.session_id, base_dir)

    trials = load_session_trials(trial.session_id, base_dir) if path.exists() else []
    trials.append(trial)

    with open(path, "w", encoding="utf-8") as f:
        json.dump([t.to_dict() for t in trials], f, ensure_ascii=False, indent=2)


def load_session_trials(session_id: str, base_dir: Path = DEFAULT_SESSIONS_DIR) -> list[TrialRecord]:
    path = _trials_path(session_id, base_dir)
    if not path.exists():
        return []
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    return [TrialRecord.from_dict(item) for item in raw]


def save_session_summary(summary: SessionSummaryRecord, base_dir: Path = DEFAULT_SESSIONS_DIR) -> None:
    base_dir.mkdir(parents=True, exist_ok=True)
    with open(_summary_path(summary.session_id, base_dir), "w", encoding="utf-8") as f:
        json.dump(summary.to_dict(), f, ensure_ascii=False, indent=2)


def load_session_summary(session_id: str, base_dir: Path = DEFAULT_SESSIONS_DIR) -> Optional[SessionSummaryRecord]:
    path = _summary_path(session_id, base_dir)
    if not path.exists():
        return None
    with open(path, encoding="utf-8") as f:
        return SessionSummaryRecord.from_dict(json.load(f))


def list_session_summaries_for_user(user_id: str, base_dir: Path = DEFAULT_SESSIONS_DIR) -> list[SessionSummaryRecord]:
    """사용자의 전체 세션 요약을 세션ID(타임스탬프 포함) 오름차순으로 반환한다 (기간별 추이 화면용)."""
    if not base_dir.exists():
        return []

    summaries = []
    for path in sorted(base_dir.glob("*_summary.json")):
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        if data.get("user_id") == user_id:
            summaries.append(SessionSummaryRecord.from_dict(data))
    return summaries


def apply_counselor_semantic_review(
    session_id: str,
    trial_index: int,
    word_id: str,
    semantic_grade: Optional[int],
    base_dir: Path = DEFAULT_SESSIONS_DIR,
) -> TrialRecord:
    """상담가가 특정 단어의 '의미 유사' 등급(0~3, None=미정)을 입력하면 해당 오류를 갱신하고
    sentence_meaning_score(5-4)를 재계산해서 저장한다 (스펙 10번)."""
    trials = load_session_trials(session_id, base_dir)
    trial = next(t for t in trials if t.trial_index == trial_index)

    error = next(e for e in trial.word_level_errors if e.word_id == word_id)
    error.is_semantic_similar = semantic_grade

    overrides = trial.counselor_review.semantic_similar_overrides
    if semantic_grade is None:
        if word_id in overrides:
            overrides.remove(word_id)
    elif word_id not in overrides:
        overrides.append(word_id)
    trial.counselor_review.reviewed = True

    sentence = next(s for s in load_lookup_sentences() if s.sentence_id == trial.sentence_id)
    trial.sentence_meaning_score = compute_sentence_meaning_score(len(sentence.words), trial.word_level_errors)

    with open(_trials_path(session_id, base_dir), "w", encoding="utf-8") as f:
        json.dump([t.to_dict() for t in trials], f, ensure_ascii=False, indent=2)

    # 지연 임포트: report.dictation_report가 이 모듈의 load_session_trials를 쓰므로
    # 모듈 최상단에서 임포트하면 순환 참조가 생긴다.
    from report.dictation_report import build_session_summary

    save_session_summary(build_session_summary(session_id, trial.user_id, trials), base_dir)

    return trial
