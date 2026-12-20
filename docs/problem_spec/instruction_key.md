# 지시키 누르기 (`instruction_key`) 문제 규정

음원 폴더는 옛 이름 `cheonggi_baekgi`(청기백기에 쓰지 말 것). 공통 규칙은 `00_common.md`.

## 1. 자극 하나의 구조
한 문제 = 소리 한 개(`.wav`) + 매니페스트 항목 한 개. 위치: `public/audio/cheonggi_baekgi/<id>.wav`, 매니페스트 `public/audio/cheonggi_baekgi/manifest.web.json`.

| 필드 | 필수 | 내용 |
|---|---|---|
| `id` | 필수 | `cb_` + 지시 토큰을 `_`로 이은 것. `~`는 `n`으로 바꿈 |
| `path`, `sha256`, `bytes`, `duration_ms`, `source` | 필수 | 공통 |
| `meta.dsl` | 필수 | 예: `"F1,F1"` (지시들을 쉼표로 이음) |
| `meta.clauses[]` | 필수 | `{count, key, neg, onset_ms, predicate_onset_ms, offset_ms}` 지시마다 한 개 |
| `meta.text` | 필수 | 들리는 문장 |
| `meta.timing_method`, `meta.timing_ok` | 필수 | 실제 항목은 `"energy+prefix"`, `true` |

실제 항목(매니페스트에서 그대로):
- `cb_F1_F1` — dsl `F1,F1`, text "세모를 한 번 누르고, 세모를 한 번 누르세요.", clauses 첫 항목 `{count:1,key:"F",neg:false,onset_ms:350,predicate_onset_ms:1230,offset_ms:1640}`
- `cb_F2_nJ1_J1` (데모) — dsl `F2,~J1,J1`, text "에프를 두 번 누르고, 제이를 한 번 누르지 말고, 제이를 한 번 누르세요."
- `cb_J1_nJ1_F2` (데모) — dsl `J1,~J1,F2`

참고: 매니페스트는 153개(일반 152 + 데모 1)이며 `onset_ms` 등 시간 값이 모든 항목에 있다(이 값을 만드는 도구: 옛 파이썬 원본에서 가져옴 — 새로 만드는 방법은 **미확인**).

## 2. 정답·채점 표기
- 문법(`src/activities/instructionKey/items.js`): 토큰 `^(~?)([FJ])([1-9])$`. `F`=세모(패드 `t`), `J`=네모(패드 `s`). 숫자=누를 횟수(코드 정규식은 1–9, 생성 쪽 범위는 1–3 — 실제 항목은 1–3만 확인). `~`=누르지 말 것.
- 기대 키열: 각 지시의 키를 횟수만큼, 지시와 지시 사이에 `space` 한 번. 부정(`~`) 지시는 그 키를 누르지 않고 `space`만.
- 억제 지시 표기: `~J1` 같은 `~` 접두사. 방해 자극 개념은 별도로 없음.

## 3. 규모
- 한 문제당 지시 2개 또는 3개, 긍정이 최소 1개. 부정은 2개짜리에서 최대 1, 3개짜리에서 최대 2 (`items.js`).
- 연습 DSL `F1,J2`, `~F1,J2`는 본 풀에서 제외.
- 풀 크기: 매니페스트 153개 중 사용 가능 수 — 일반/데모 구분은 풀이 같음. 최소·최대 풀 크기 강제값: 부족하면 `RangeError`(`assembleSession`). 구체적 최소 수는 블록×문항 값에 따라 달라짐(미확인: 고정 최소).
- 세션 분량: 목표 300초, `defaultItemSeconds` 13, `maxBlocks` 4(`activityTimeBudget.json`), 안내 45초(override), 연습 30초. 고정 볼륨 값 없음 → `fitVolume`이 계산.
- 문항 한 개 길이: 음원 길이 + 반응 시간(최소 5초 ~ 최대 8초 응답, 문항 간격 1000 ms, 끝 대기 500 ms; `instructionKey` 설정).
- 근거: `activityTimeBudget.json`, `tests/activities/instructionKey.test.js`, `instructionKeyActivity.test.js`.

## 4. 음원
- 형식 wav 24000 Hz 모노 16bit. 파일 이름 `cb_<토큰들>.wav`(§1 id 규칙). 목소리 이름 규칙: 매니페스트 `meta`에 `voice` 필드가 **없음** → 어떤 목소리인지 **미확인**.
- 매니페스트에 꼭 있어야 할 것: §1 표. `clauses` 시간값이 있어야 반응 창 계산이 된다.
- 소음 파일 규칙: 없음(소음은 소음 속 듣기에만).

## 5. 균형·제약 (코드 검증으로 확인된 것만)
- 한 세션: 블록 구성은 긍정/부정 절반씩, 2·3지시 섞임(`blockComposition`). 이웃 문항이 같은 구조면 안 됨. 블록 사이 부정 위치 수 차이 ≤1(`negPositionMaxDiff`). 블록 전체의 F−J 횟수와 반복 횟수(1/2/3) 분포 차 ≤2(`balanceMaxDiff`). 한 세션에서 같은 DSL은 한 번만. 조립 재시도 최대 3000회.
- 정답/억제 비율: 위 "절반"이 확인된 전부. 다른 비율은 **미확인**.
- 난이도 구분: 레벨은 기록에만 있고 문항 생성에는 연결 안 됨(CLAUDE.local §8).

## 6. 채점과의 관계
- 문항 속성 → 태그: 키열(어느 키를 몇 번 눌렀나), 부정 여부(눌러선 안 될 때 누르면 오류, 누르지 않으면 CRJ), 지시 횟수. 반응 창 값은 `instructionKeyJudgement.json`에 있으며 지금 null(미설정).
- 활동 점수 = 100×(최대−총감점)÷최대. 가중치는 설계자 설정(확정 값 없음).
- 시간 정보(`onset_ms`, `predicate_onset_ms`, `offset_ms`)가 잘못되면 반응 시각 기준이 틀어진다.

## 7. 검증 도구
- `tests/activities/instructionKey.test.js`, `instructionKeyActivity.test.js`, `tests/audio/assets.test.js`, `tests/stimuli/provider.test.js`.
- 새 문제 확인: 매니페스트 규칙 테스트 + DSL을 `items.js` 문법으로 파싱되는지 확인 + `meta.clauses`가 DSL과 개수·`key`·`neg`·`count`가 일치하는지. (일치 검사 도구는 **미확인** — 코드에서 찾지 못함.)

## 8. 다른 AI에게 줄 요청서
- 만들 것: `.wav` + 매니페스트 항목. 24 kHz 모노 16bit.
- 각 항목: id(`cb_…`), `meta.dsl`, `meta.clauses[]`(절마다 시작·서술어·끝 ms), `meta.text`, `timing_method`, `timing_ok`.
- 개수: **미확인**(코드에 목표 개수 없음. 현재 일반 152개).
- 규칙: 지시 2~3개, 긍정 ≥1, 부정 ≤1(2개짜리)/≤2(3개짜리), 횟수 1~3, 같은 DSL 중복 금지, 연습 DSL(`F1,J2`, `~F1,J2`) 금지.
- 출력 예: §1의 `cb_F1_F1`.
- 미결정: 새 문제를 올릴 위치(매니페스트 생성기는 `legacy_python/`만 읽음), 시간 값 만드는 방법, 목소리.

## 9. 미확인
목소리 이름, 절 시간값 생성법, 풀 최소·권장 개수, DSL↔clauses 일치 검사 도구, 부정 비율 상한 외의 비율, 반응 창 값(null).
