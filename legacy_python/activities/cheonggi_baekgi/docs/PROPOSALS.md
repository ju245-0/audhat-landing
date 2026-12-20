# PROPOSALS (기존 코드 수정 제안 - 적용하지 않음)
- core/daily/activity_registry.py: 지시키 누르기를 AVAILABLE_ACTIVITIES에 등록하는 한 줄 추가(단, PersonalizationStub이 등록된 활동을 모두 하루 계획에 넣으므로 검토 후). 창은 이미 on_session_completed 계약을 지원한다.
- ui/dictation_screens.py StartScreen: 제목/캡션을 생성자 인자로 받게 하면 지시키 누르기·목소리 반응하기가 새 StartScreen을 만들지 않고 재사용할 수 있다.
- ui/dictation_session_worker.py: BLOCK_ENCOURAGEMENT_TEMPLATES를 공통 모듈(예: ui/praise.py)로 승격(현재 3개 활동이 받아 말하기 워커 모듈에서 import).
- activities/voice_reaction/audio_player.py: 공개 duration 조회 메서드와 종료 시각 콜백 추가(지시키 누르기는 duration을 ffmpeg로 따로 계산하고 audio_finished_signal_ms를 null로 둠).
- activities/voice_reaction/tts_prerender.py의 _find_ffmpeg를 공용 유틸로 승격(지시키 누르기 tts_build가 비공개 함수를 import).
- .gitignore: data/cheonggi_baekgi/ (생성 음원, 세션, probe, diag)를 추가 제안 — 현재 data/ 하위 산출물은 untracked 상태로 두었다.
