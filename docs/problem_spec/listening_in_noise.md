# 소음 속 듣기 (`listening_in_noise`) 문제 규정

은행 `src/stimuli/legacy/listening_in_noise.bank.json`, 설정 `listening_in_noise.settings.json`, 음원 `public/audio/listening_in_noise/`. 흐름은 기억하고 답변하기와 같고(공유 코드 `src/activities/qa/`) 이야기 밑에 웅성거림을 깐다. 공통은 `00_common.md`.

## 1. 자극 하나의 구조
은행: `{_comment, stories[3], questions[11], babble_sentences[24]}`. 은행 주석에 따르면 이야기는 옛 샘플 `status: sample_unreviewed`(검토 전).
- 이야기: `{story_id, text, info_units, word_count, sentence_count, difficulty_metadata:{scenario, template_id, style, info_items, mid_passage_changes, sentence_length, values, status}}`
- 질문: 기억하고 답변하기와 같음 + `difficulty_metadata:{pre_change_accepted:[…], has_change:bool}`. 질문 풀(이야기당 3–4개).
- 웅성거림 문장: `{id:"BAB001", text}`.
- 음원 id: 이야기 = `pass_` + `sha1(difficulty_metadata.tts_text ?? text)` 앞 12자리 16진수(예 `pass_d3ab9d09ef75`, 매니페스트 `meta.text`로 연결), 질문 = `question_id`(예 `LIN_S01Q1`), 웅성거림 = `bab_<목소리짧은이름>_<BABnnn>`(예 `bab_SunHi_BAB001`, meta `{text, voice}`).

실제 항목(그대로):
- 이야기 `LIN_S01`: "여보세요, 한빛택배입니다. 주문하신 운동화가 오늘 오후 2시쯤 도착할 거예요. 집에 아무도 안 계시면 경비실에 맡겨 둘게요. 아, 잠시만요. 물건이 많아서 4시쯤 도착할 것 같아요." (info_units: 택배·운동화·4시·2시·경비실; 도중 정보 변경 1회 — 2시→4시)
- 질문 `LIN_S01Q3`: "물건은 몇 시쯤 도착하나요?" — canonical "4시", `pre_change_accepted` "2시","두 시","오후 2시","두시"(옛 정보로 답하면 `pre_change` 오류), `has_change: true`
- 질문 `LIN_S03Q2`: "내려야 하는 칸은 몇 번인가요?" — canonical "7-4", 옛 정보 "3-2" 등
- 웅성거림 `BAB001`: "오늘은 날씨가 맑아서 산책하기 좋아요."

## 2. 정답
기억하고 답변하기와 같음(canonical/accepted). 이야기 중간에 정보가 바뀌고(`mid_passage_changes`), 바뀌기 전 답은 `pre_change_accepted`에 넣어 구분한다. 질문 풀에 `has_change` 질문이 있으면 그중 1개는 반드시 출제(`questionDraw.js`).

## 3. 규모
- 풀: 이야기 3개(22–24단어, 5–6문장), 질문 11개(`LIN_S01Q1–Q4`, `LIN_S02Q1–Q4`, `LIN_S03Q1–Q3`), 웅성거림 문장 24개 × 목소리 2종 = 48클립. 매니페스트 62개(질문 11 + 웅성거림 48 + 이야기 3). 일반/데모 구분 없음(전부 `source: data`).
- 세션: 고정 볼륨 5블록 × 1이야기(`defaultVolumesStep7.json`)이고 풀 크기로 상한이 걸린다고 코드 주석에 있으나, 이야기 3개일 때 실제 블록 수는 **미확인**(요청이 풀보다 크면 `RangeError`). 시간 예산은 `maxBlocks` 3, `defaultItemSeconds` 70. 이야기당 질문 2개. 답변 제한 10초, 이야기 간 1000 ms, 신호음 880/1320 Hz 160 ms, 이야기→질문 사이 1000 ms.
- 근거: `listening_in_noise.settings.json`, `defaultVolumesStep7.json`, `storyActivity.js`(`only N stories are available`).

## 4. 음원
mp3. 이야기·질문 목소리 `ko-KR-InJoonNeural`, 웅성거림은 `ko-KR-SunHiNeural`·`ko-KR-HyunsuMultilingualNeural`(**이야기 목소리와 같으면 안 됨** — `mixPassage`가 `RangeError`). 웅성거림 클립이 목소리마다 24개씩 있어야 한다(없으면 `no babble clips for voice`). 소음 규칙(설정값): 화자 2명, SNR 10 dB(이야기 RMS − 웅성거림 RMS), 이야기 앞 1500 ms·뒤 800 ms 소음, 같은 화자 문장 사이 150–600 ms 쉼, 목표 RMS −23 dBFS, 피크 한계 0.98. 소음은 재생할 때마다 새로 섞인다(메모리에서). 음원 길이 상한 **미확인**.

## 5. 균형·제약
질문 풀에서 이야기당 2개를 시드로 뽑되 변경 질문 1개 포함. 이야기·질문 비율 규칙 외에는 코드에 없음. 은행의 `_comment`: 이야기는 샘플 미검토 상태.

## 6. 채점과의 관계
기억하고 답변하기와 같은 규칙(COR/WRG/OMI+NRS, 오류 유형 `pre_change` 포함). 소음 수준(SNR)·시드·사용한 소음 문장이 기록에 저장된다.

## 7. 검증 도구
`tests/activities/step7Activities.test.js`, `tests/stimuli/provider.test.js`, `tests/audio/assets.test.js`; 소음 혼합과 질문 뽑기는 파이썬 비교 코드(`noiseMix.js`, `questionDraw.js`). 새 이야기 확인: id가 `pass_`+sha1 규칙과 맞는지(`passageClipId`), 질문 클립이 있는지.

## 8. 요청서
- 만들 것: 이야기(+`difficulty_metadata`) + 질문 풀(이야기당 3–4개, 변경 질문 `has_change` 포함 권장) + mp3(이야기 id `pass_…`, 질문 id) + 매니페스트(이야기 `meta.text`는 은행 text와 글자까지 같아야 함). 웅성거림 문장 추가 시 두 목소리 모두 클립 생성.
- 개수: 목표 **미확인**(현재 이야기 3, 요청 상 필요한 이야기 수는 블록 수에 따라 달라짐).
- 규칙: 이야기 목소리를 웅성거림 목소리와 겹치지 않게, 이야기 중간 정보 변경이 있으면 이전 답을 `pre_change_accepted`에 적는다.
- 출력 예: 위 `LIN_S01`, `LIN_S01Q3`.

## 9. 미확인
이야기 검토(승인) 기준, `difficulty_metadata` 값의 허용 목록(scenario, style 등), 이야기·질문 권장 개수, 웅성거림 문장 길이 상한, 소음 수준 표(옛 `config/difficulty.json`)의 웹 반영 여부(설정 주석은 기본값 사용 `[가정]`).
