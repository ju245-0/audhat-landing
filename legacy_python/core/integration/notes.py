"""상담가 메모 저장소 접근점. 저장 형식과 경로(notes/{user_id}/{session_id}.json)는 기존 구현을 그대로 쓴다(활동 공통)."""
from activities.dictation.notes_repository import CounselorNote, load_all_notes_for_user, load_notes_for_session, save_note

__all__ = ["CounselorNote", "load_all_notes_for_user", "load_notes_for_session", "save_note"]
