# 설계자 모드 (Designer mode) — plan and what was built

## What existed before (read-only inspection)
- `src/scoring_v3/`: tags (`tags.js`, `constants.js`), the weight rules (`combine.js`: 1 connection = pass-through, no denominator = sum, denominator = ratio with both sides normalized to 1), ① tags -> ② values (`values.js`), ② -> indicators / elements (`targets.js`), the activity score in deduction form (`activityScore.js`), rule sets and re-scoring (`rules.js`). Every real weight is 0 / empty: elements and activity scores say "가중치 미설정". `src/scoring_v3/` is not changed.
- `src/config/`: `activityScoreWeights.demo.json` + `activityScoreFlags.json` (PROVISIONAL demo weights, only when the flag is on), `instructionKeyJudgement.json` (COR / LAT windows, null), `stimuli/legacy/*.settings.json` (windows, chatter, ...), `songWindowOverrides.json`, `elementNames.json` (short vs long element names).
- `src/storage/`: records only (IndexedDB database `audhat`, store `records`); derived score keys are refused.
- `src/counselor/`, `src/modes/`, `src/ui/app.js`: counselor screens (code gate, read-only), modes and the start screen.

## What is added
- `src/designer/` (pure, no DOM, no storage): `dictionary.js` (tag dictionary per activity, element list with the UI names), `model.js` (settings document, 3-state cells, tables, validation), `io.js` (JSON + CSV, diff), `thresholds.js` (every threshold with its default, override helper), `evaluate.js` (scoring with the designer settings, fallback to config), `active.js` (in-memory holder of the active version), `sample.js` (synthetic units), `screens.js` (the screens).
- `src/storage/designerStore.js`: append-only versions + active pointer, memory and IndexedDB (own database `audhat-designer`, the records database is untouched).
- Entry: `src/config/designerEntry.json` (code `8888`, a convenience, not security), button "설계자 모드" on the start screen.
- Scoring entry points (`flow/resultCards.js`, `counselor/data.js`) call `scoreActivityUnits` (designer first, then the old config path); `activities/registry.js` lays the designer's threshold overrides over each activity's settings.
- Tests: `tests/designer/*`, `tests/ui/designer.test.js`; e2e scenario `designer`.

## Not done / limits
- ②→지표 / ②→요소 values are shown only in the re-scoring preview (the participant and counselor screens still show the activity score only).
- Thresholds come in two kinds (step 11): 판정 기준 (re-applied to stored records by re-tagging from raw) and 진행 설정 (new sessions only). See `docs/retagging-plan.md`.
- No login / roles: the code gate is a convenience.

## Example values and personalization allocation (added after step 11)
- `exampleCells` (optional key of the settings document): markers for starter ("예시") values; see `src/designer/example.js`. Editing a cell removes its marker; JSON keeps `exampleCells`, CSV writes `0.5*`. Result cards, counselor lines and the preview say "예시 가중치로 계산됨" when an example value may have contributed.
- Preset: `src/config/designerPreset.json` (EMPTY today; same format as a JSON export, `allExamples: true` marks every number as an example). With no designer version yet and a non-empty preset it is seeded as version 1 (`src/designer/seed.js`); "예시값으로 되돌리기" (per table, whole document) saves a NEW version (`src/designer/preset.js`), history is never touched.
- Menu "개인화 배정" edits `personalization` (3-state cells, blank = default): rankRatios, elementsInRanking, activitiesPerDay, minutesPerActivity, startupDays, recomputePolicy, constraints, activityScoreInfluence (λ), tiebreak, daySchedule. Engine: `src/designer/allocation.js` (`allocateDay`, pure). Inputs from stored records: `src/designer/allocationInputs.js`. Hook: `createAllocatingPersonalization` in `src/modes/personalization.js`. Snapshot on the day-session record: `data.allocation`.
- 활동–요소 연결 checks: `linksReport` in `model.js` (row sum over the 5 main elements, element totals, single-activity elements, no element >= 0.4).
- Not done: personalization settings have no CSV table (JSON only); element scores for ranking use the link-weighted mean of the activities' element results (rate type only).

## 시행 단위 비율(unit_ratio)과 시간 값 (①→② 메뉴 추가 종류)

- ②계산값 행의 "종류" 선택에서 고른다. 가중치 합 방식(count/rate/time_ms/other, 기존 그대로)과 섞이지 않고 행마다 하나다.
- **unit_ratio**: 값 = (분자 조건 ∧ 분모 조건을 만족하는 시행 수) ÷ (분모 조건을 만족하는 시행 수). 시행 한 개는 한 번만 센다(태그가 여러 개여도). 조건은 `all`(모든 유효 시행) / `any`(적은 태그가 하나라도 있음) / `none`(하나도 없음). 태그 칸의 1이 조건의 태그 집합이고(0·빈칸 = 집합에 없음), 분자·분모 표가 각각 조건 하나를 가진다. 분모 시행이 0이면 "자료 부족"(0이 아님). 분자 시행은 분모 시행의 일부여야 한다(any⊂any는 부분집합, none⊂none은 포함 방향 반대, 분모 all이면 항상; 그 밖은 오류). 모르는 태그·trial_count·all에 태그는 오류, 태그가 빈 any/none은 경고(계산하지 않음). 정의 칸에는 "예시" 표식을 단 태그 칸(1)이 있고, 분모가 all이면 분모 칸이 비어 표식이 없다.
- **time:mean / median / sd**: 값 = 유효 시행의 rt_ms 평균 / 중앙값 / 표본 표준편차(코드의 aggregate 그대로). 정의만 있고 숫자 칸이 없어 표식도 없다. 비율·개수 값과 한 지표·요소 행에 섞을 수 없고, 요소는 정보처리속도에만 연결할 수 있다(그 요소에는 시간 값만). 정보처리속도의 연결표 칸은 참고용이라 비어 있어도 요소 행이 있으면 ms로 계산한다. 비율 요소 점수·개인화 순위에는 들어가지 않는다. 받아 말하기·기억하고 답변하기·소음 속 듣기는 음성 입력이면 대략값이라 재채점 미리보기에 표시한다.
- JSON: 행에 `kind`(`unit_ratio` | `aggregate`), `numMode`/`denMode`, `fn`이 붙는다. CSV: 행 속성 칸(첫 표의 "종류")에 `unit_ratio:any` 등, `time:mean` 등을 쓴다.
