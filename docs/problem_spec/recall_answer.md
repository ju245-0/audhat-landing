# 기억하고 답변하기 (`recall_answer`) 문제 규정

은행 `src/stimuli/legacy/recall_answer.bank.json`, 음원 `public/audio/recall_answer/`. 공통은 `00_common.md`.

## 1. 자극 하나의 구조
은행: `{regular:{stories, questions}, demo:{stories, questions}}`.
- 이야기: `{story_id, text, info_units:[{forms:[…]}], word_count, sentence_count, difficulty_metadata:{}}`
- 질문: `{question_id, story_id, order_in_block, question_type, answer_category, question_text, units:[{unit_id, canonical, accepted:[…], pending_accepted:[]}], confusables:[…]}`
  - `question_type`: `basic` | `attribute` | `relation_order`
  - `answer_category`: object, attribute, person, place, person_place, number, time
  - 질문 id 예 `S01Q1`(= 이야기 id + `Q` + 번호). 한 질문의 정답 단위(units)는 1개 또는 2개.
- 음원: 이야기 클립 id = `story_id`, 질문 클립 id = `question_id`, 공용 `NEXT_QUESTION`. meta `{text, voice, …}`. provider는 이야기에 클립이 있고 **클립 있는 질문이 2개 이상**일 때만 쓴다.

실제 항목(그대로):
- 이야기 `S01`: "서진은 토요일 아침에 시장에 갔다. 시장에서 파란색 모자를 쓴 할머니에게 사과를 세 개 샀다. 옆 가게에서는 우유도 한 병 샀다. 집에 돌아온 서진은 사과를 식탁 위에 올려 두었다."
- 질문 `S01Q1`: "서진이 식탁 위에 올려 둔 것은 무엇인가요?" — canonical "사과", confusables "사자", "사고"
- 질문 `S01Q2`: "할머니가 쓴 모자는 무슨 색인가요?" — accepted "파란색", "파랑", "파랑색"
- 질문 `S03Q1`: "도현은 누구를 만났나요?" — 정답 단위 1개(태오). `S02Q1`: relation_order 유형.
- 데모 이야기 `DEMO_S01`: "하린은 일요일 오후에 도서관에 갔다. …"

## 2. 정답
`units[].canonical`이 정답, `accepted`는 인정되는 말(동의어·표기 차이), `pending_accepted`는 검토 대기 동의어(별도 오류 유형 `pending_synonym`), `confusables`는 비슷하게 들려 헷갈릴 말(오류 유형 `listening_confusion_candidate`). 억제 개념 없음.

## 3. 규모
- 풀: 일반 이야기 5개(S01–S05, 22–28단어) / 질문 10개(이야기당 2), 데모 이야기 3개(DEMO_S01–S03) / 질문 12개(이야기당 4). 매니페스트 31개(일반 15 + 데모 16).
- 세션: 5블록 × 1 이야기(`defaultVolumesStep7.json`), 이야기당 질문 2개(질문 풀이 더 크면 `questionDraw.js`가 시드로 뽑음). 이야기는 은행 앞에서부터 순서대로, 부족하면 `RangeError`.
- 시간: `maxBlocks` 3, `defaultItemSeconds` 60. 신호음: 이야기 앞 880 Hz, 두 번째 질문 앞 1320 Hz/160 ms. 답변 제한 10초.
- 일반/데모: 은행 분리.

## 4. 음원
mp3, 목소리 `ko-KR-InJoonNeural`(매니페스트 31개 전부). 파일 이름 `<story_id>.mp3`, `<question_id>.mp3`. 이야기 길이 예 17088 ms(S01). 길이 상한 **미확인**. 소음 없음. 은행에서 `build_tts_texts.mjs`가 합성 목록을 자동 생성.

## 5. 균형·제약
이야기당 질문 ≥2(provider 조건), 질문 정답 단위 1–2개. 질문 유형·정답 범주의 비율 규칙: 코드에 없음.

## 6. 채점과의 관계
정답 단위마다: 맞음 COR, 틀림 WRG(+오류 유형: pending_synonym, pre_change, cross_info, mentioned_other, listening_confusion_candidate, input_error_candidate, spelling_similar_unclassified, not_mentioned), 무응답/"모르겠어요" OMI+NRS. 그래서 `canonical`/`accepted`/`confusables`/`info_units`의 완성도가 채점 결과를 직접 정한다. (임시 매핑.)

## 7. 검증 도구
`tests/activities/step7Activities.test.js`, `tests/stimuli/provider.test.js`, `tests/audio/assets.test.js`; 채점기는 파이썬 비교 테스트가 있음(`src/core/scoring/recallAnswer.js`). 새 이야기 확인: 이야기마다 클립과 질문 ≥2에 클립이 있는지(provider가 걸러냄).

## 8. 요청서
- 만들 것: 이야기(`story_id`, `text`, `info_units`, `word_count`, `sentence_count`) + 질문(위 필드 전부) + mp3(이야기·질문) + 매니페스트.
- 개수: 목표 **미확인**(현재 일반 5, 데모 3).
- 규칙: 이야기당 질문 ≥2, 질문 id는 `<story_id>Q<n>`, 답은 단어 단위(문장 답 아님 — 안내문 "답은 단어로만"), `accepted`에 흔한 변형 포함, `confusables`는 소리가 비슷한 말.
- 이야기 길이: 현재 22–28단어, 4~5문장 — 강제 규칙은 **미확인**.
- 출력 예: 위 `S01`, `S01Q2`.

## 9. 미확인
이야기 길이 상한, 정답 범주별 비율, `difficulty_metadata` 채우는 법(현재 빈 `{}`), `pending_accepted` 승인 절차, 일반 이야기 목표 개수.
