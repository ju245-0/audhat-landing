# 받아 말하기 (`dictation`) 문제 규정

은행 `src/stimuli/legacy/dictation.sentences.json`, 음원 `public/audio/dictation/<sentence_id>.mp3`. 공통은 `00_common.md`.

## 1. 자극 하나의 구조
파일 구조: `{_comment, regular:[…20], demo:[…15]}`. 문장 하나:
- `sentence_id`(필수), `text`(필수, 마침표로 끝남), `word_count`, `difficulty_level`(1–5), `words:[{word_id:"w1", surface_form, pos_role}]`. `pos_role` ∈ `modifier` | `head_noun` | `head_verb`.
- 음원: 클립 id = `sentence_id`, 매니페스트 meta `{text, voice, generated, kind}`. provider는 **클립이 있고 bytes>0인 문장만** 쓴다.

실제 항목(그대로):
- `S001` "노란 나비가 날아간다." (3단어)
- `S002` "작은 강아지가 크게 짖는다."
- `S010` "작은 새 한 마리가 나뭇가지에 앉았다." (6단어, 레벨 3)
- `S020` "빨간 지붕 아래 살던 가족이 새로운 집으로 이사를 갔다." (9단어, 레벨 5)
- `DEMO_S001` "작은 새가 노래한다."

## 2. 정답
정답은 문장의 `words`(원래 단어 순서). 억제·방해 개념 없음. 일반 은행은 `surface_form`에 구두점이 없으나, 데모 은행은 마지막 단어 `surface_form`에 "."이 붙어 있다(15곳) — 두 은행의 표기가 다름.

## 3. 규모
- 풀: 일반 20문장(S001–S020, 레벨 1:3, 2:4, 3:4, 4:4, 5:5개, 단어 3–9개), 데모 15문장(DEMO_S001–S015, 레벨당 3개, 단어 3–7개). 음원 매니페스트 35개(20 + 15).
- 세션: 4블록 × 5문장 = 20(`defaultVolumesStep7.json`). `maxBlocks` 3, `defaultItemSeconds` 12(시간 예산). 신호음: 600 Hz/120 ms → 0.5초 → 문장 → 1000 Hz/300 ms. 최대 듣기 `maxListenS` 20초.
- 일반/데모: 은행이 분리(`bank.regular`/`bank.demo`).
- 순서: 레벨별 문장을 섞은 뒤 레벨을 돌아가며 한 개씩 라운드 로빈(`src/activities/dictation/order.js`) — 레벨이 고르게 섞임.

## 4. 음원
mp3 24 kHz 모노, 목소리 `ko-KR-InJoonNeural`(매니페스트 35개 전부). 파일 이름 `<sentence_id>.mp3`. 길이 실제 3096 ms(S001) 등. 길이 상한 **미확인**. `ttsTexts.json`의 `stim_dictation_<id>` 항목이 은행에서 자동으로 만들어진다(`build_tts_texts.mjs`) — 은행에 문장을 추가한 뒤 이 도구와 `generate_tts.py`를 실행하는 흐름.

## 5. 균형·제약
레벨 1–5가 고루 섞이는 순서(위). 문장 길이·어휘 제한: 코드에 강제 없음.

## 6. 채점과의 관계
단어마다 하나의 단위(unit): 맞게 말함=COR(발음이 비슷하거나 표준 발음이 같아도 COR), 빠짐=OMI, 다른 단어=WRG, 위치 틀림=ORD, 문장에 없는 단어=COM, 아무것도 없음=전부 OMI+NRS. 그래서 `words`의 분리 방식과 `pos_role`이 채점 단위를 정한다. (임시 매핑, 최종 아님.) 임계값은 `dictation.settings.json`.

## 7. 검증 도구
`tests/activities/step7Activities.test.js`, `tests/stimuli/provider.test.js`, `tests/audio/assets.test.js`; 분류기는 파이썬 비교 테스트가 있음(`classify.js`). 새 문장 확인: `word_count`가 `words` 길이와 일치하는지, 모든 `sentence_id`에 음원이 있는지(자동 도구는 **미확인**; 제공되는 것은 provider의 "클립 있는 문장만 사용").

## 8. 요청서
- 만들 것: 은행 항목(`sentence_id`, `text`, `word_count`, `difficulty_level`, `words[]`) + mp3(id = `sentence_id`) + 매니페스트 항목.
- 개수: 목표 **미확인**(현재 일반 20, 데모 15).
- 규칙: 레벨 1–5를 고르게, `words`는 어절 단위로 `w1..wN`, `pos_role` 3종 중 하나, `text`는 마침표로 끝, 일반 은행은 `surface_form`에 구두점 없음.
- 출력 예: 위 `S010`.

## 9. 미확인
레벨 1–5의 정의(단어 수·어휘 기준; 코드는 값만 가짐), 문장당 허용 단어 수 범위, `pos_role` 부여 기준, 데모와 일반 구두점 표기 차이의 의도.
