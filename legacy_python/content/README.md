# content/ — 정적 지문 파일 (Phase 3, 검토 전 초안)

- `recall_answer_v2/passages.json`: 기억하고 답변하기 새 지문(서술체, 3인칭) 60개 = 시나리오 6 × 레벨 5 × 2.
- `listening_in_noise_v2/passages.json`: 소음 속 듣기 새 지문(구어체, 2인칭) 12개 = 시나리오 6 × 2.
- 형식은 기존 문제은행(`data/recall_answer/question_bank.json`)과 같다(`stories`, `questions`만). 시행 기록에 남길 정보는 `difficulty_metadata`에 있다: 시나리오·템플릿 ID·레벨·정보 순서·실제 값(`values`)·바뀌기 전 값(`pre_change_*`)·음성으로 읽을 문장(`tts_text`).
- **앱의 문제은행에는 아직 연결하지 않았다.** 사용자가 검토·확인한 뒤에 연결하고 음원을 만든다.
- 이 파일들은 `python scripts/build_passages.py`가 만든다(템플릿과 값 목록은 `scripts/content/`). 파일은 사람이 읽고 검토할 수 있는 정적 파일이며 실행 중에 채우지 않는다. 검토용 표는 `docs/review/*.md`.
- 고칠 곳이 있으면 지문 번호(예: `RA2-phone-L3-1`)와 함께 알려 주세요. 템플릿을 고친 뒤 스크립트를 다시 돌리면 같은 씨앗으로 같은 지문이 다시 나온다(테스트가 저장 파일과 스크립트 출력이 같은지 확인한다).
