# 설계자 모드 표·값 목록 (재집계)

작성 기준: 2026-12-02, `src/designer/model.js`·`dictionary.js`·`thresholds.js`와 `src/config/`. 숫자 가중치는 정해진 것이 없다(설계자 설정이 비어 있으면 모든 칸이 "미정").

## 1. 설계자 모드가 지금 편집하는 표

표 이름은 `tableIds()`가 만드는 ID 그대로다. 표는 모두 3상태 칸(빈칸 = 미정, 0 = 관계 없음, 숫자 = 값)이다. 점수표 오류 태그 칸의 0은 "감점 최대".

| # | 표 ID | 행 × 열 | 칸 수(활성) | 비고 |
|---|---|---|---|---|
| 1 | `activityScoreWeights` | 활동 8 × 열 16(맞음 1 + 오류 태그 종류 15) | 격자 128, **활성 45** | 활동마다 쓰는 오류 태그만 활성(아래 활동별 표) |
| 2 | `activityElementLinks` | 활동 8 × 요소 6 | **48** | 요소 = MAIN 5 + 정보처리속도 |
| 3 | `tagThresholds` | 기준값 18 × 1(재정의) | **18** | 판정 기준 13 + 진행 설정 5 (아래) |
| 4–19 | `calcValueMaps/<활동>/num`, `/den` | 행 = 설계자가 추가한 ② 계산값(기본 0개) × 열 = 그 활동 태그 + `trial_count` | 열 합계 67(활동 8개 합)이 행마다 | 분자·분모 두 표 |
| 20–35 | `indicatorMaps/<활동>/num`, `/den` | 행 = 설계자가 추가한 지표(기본 0개) × 열 = 그 활동의 ② 계산값 | 설계자가 만든 만큼 | |
| 36–51 | `elementMaps/<활동>/num`, `/den` | 행 = 요소 6(고정) × 열 = 그 활동의 ② 계산값 | 6 × (② 계산값 수) × 2 | |

표 개수: 3 + 3종류 × 8활동 × 2(num/den) = **51개**. 지금 코드에 **고정으로 존재하는 칸은 45 + 48 + 18 = 111칸**뿐이고, 계산값·지표 표는 설계자가 행을 만들기 전까지 비어 있다(행이 0이면 CSV에서도 건너뜀).

### 활동별 칸 수

| 활동 | 점수표 활성 칸(맞음+오류) | 태그 열(① 표 열: 태그+trial_count) | 연결표 칸 | 기준값 |
|---|---|---|---|---|
| instruction_key | 6 | 8 + 1 = 9 | 6 | 5 |
| cheongbaek_flags | 9 | 13 + 1 = 14 | 6 | 1 |
| shape_direction_switch | 8 | 9 + 1 = 10 | 6 | 2 |
| voice_reaction | 5 | 8 + 1 = 9 | 6 | 5 |
| song_word | 3 | 5 + 1 = 6 | 6 | 3 |
| recall_answer | 4 | 5 + 1 = 6 | 6 | 1 |
| listening_in_noise | 4 | 5 + 1 = 6 | 6 | 1 |
| dictation | 6 | 6 + 1 = 7 | 6 | 0 |
| **합계** | **45** | **67** | **48** | **18** |

활동 점수표 오류 태그 15종: WRG COM LAT SHT INS OMI FLG DIR FLD ORD ANT:PREP ANT:POST SWF RMF NRS.

### ②를 설계자가 만들면 늘어나는 칸 수 (활동 하나 기준)

- ① 태그 → ② 계산값: N개 값 × (태그 수 + 1) × 2(분자·분모)
- ② → 지표: M개 지표 × N × 2
- ② → 요소: 6 × N × 2

### 기준값 18개

- 판정 기준(저장된 기록에도 다시 적용) 13개: instruction_key COR창 시작·끝, LAT창 시작·끝, 중복 입력 무시(5) / cheongbaek 중복 입력 무시(1) / shape 반응 창 시작(1) / voice HIT 끝, 다음 발화 여유, 예기 의심, 중복 입력 간격(4) / song HIT 끝, 다음 목표 여유(2).
- 진행 설정(새 세션부터) 5개: shape 반응 창 끝 / voice LAT 끝 / song LAT 허용 / recall 답변 제한 / listening 답변 제한.

## 2. 규칙서의 798과 744는 어디서 왔을까 (다시 센 결과)

- **798 = 재현됨.** `src/config/construct_weights.json`(옛 v2 가중치 행렬, 전부 0)의 행 수를 세면: repeat_say 15, memory_answer 13, song_word 17, voice_react 14, flag_game 17, cheongbaek_flags 24, shape_direction_switch 20, listening_in_noise 13 = **133행**. 한 행 × 요소 6개 = **133 × 6 = 798칸**. 행은 "지표(공통 반응시간 3개 포함) + 오류 유형"이다. 이 행렬은 옛 파이썬 활동 ID(8개) 기준이고, **지금 설계자 모드 표(점수표 + 연결표 + 기준값 = 111칸)와는 다른 구조**다.
- **744 = 재현 못 함(추정만).** 744 = 124행 × 6 이다. 가장 가까운 추정: 위 798에서 **flag_game의 오류 유형 9행(54칸)을 뺀 값**(798 − 54 = 744). flag_game(옛 지시키 누르기)의 오류 코드가 새 `SHT`/`INS`/`COM`/`CRJ` 체계로 바뀌어 빠졌다면 맞는다. 하지만 `src/`·`docs/`·`CLAUDE.md`에는 744라는 숫자가 의미 있는 곳에 나오지 않아(우연히 들어간 테스트 기준 파일·음원 목록의 숫자만 검색됨) **추정일 뿐**이다. 규칙서 출처를 알려 주면 확인할 수 있다.
- 참고(새 체계로 센 값): 태그 59개 × 요소 6 = 354, 점수표 45행 × 6 = 270. 이 숫자들은 798·744와 맞지 않는다.

## 3. 앱이 config에서 읽지만 설계자 모드가 아직 못 고치는 값

가중치(weights) = 점수·배정 결과에 직접 곱해지는 값. 설정(plain) = 진행·표시 설정.

| 값 | 위치 | 현재 값 | 종류 |
|---|---|---|---|
| 하루 활동 개수 | `config/dailyActivities.json` `dailyActivityCount` | 3 | 설정(→ 개인화 배정 `activitiesPerDay` 기본값으로 쓸 예정) |
| 활동 시간 예산(목표 300초, 활동별 intro/practice/보상/평가/maxBlocks/기본 항목 초) | `activityTimeBudget.json` + `activityTimeBudgetOverrides.json` | 목표 300s | 설정 (→ `minutesPerActivity` 기본값 근거) |
| 기본 볼륨(블록 × 문항) | `defaultVolumes.json`, `defaultVolumesStep7.json` | cheongbaek 4×15, shape 3×12, song 3×1, dictation 4×5, recall 5×1, listening 5×1 | 설정 |
| 반응 속도·간격(pace) | `paceOverrides.json` | cheongbaek 간격 2.4s·창 최소 1.5s, shape prep 0.9s·iti 0.3s·창 끝 3500, voice LAT 끝 2500 | 설정(일부는 기준값 표의 "진행 설정"과 겹침) |
| 보상 문구·블록 끝 대기 | `flowTexts.json`, `blockEndTiming.json`(5음절/초+1.5s), `clipTimeBudget.json` | — | 설정(보상은 점수·포인트가 아니라 문구) |
| 칭찬·평가 화면 흐름 | `flowBehaviors*.json` | 모드별 화면 on/off | 설정 |
| 개인화 후보 목록(스텁) | `todaysActivities*.json`, `modeBehaviors.json` | 4개 + Step7 3개 | 설정 |
| 선호 활동 추가 문항 | `modeBehaviors.json` `extraTrialsOnPreference` | 0 | 설정 |
| 활동 점수 공통 규칙 | `scoring_v3/constants.js` DEFAULT_SETTINGS: 겹침 규칙 `sum`, 바닥 `false`, `missingValue`, `rtElementId` null | | 설정(계산 방식) |
| 임시 가중치 플래그·임시 점수 가중치 | `activityScoreFlags.json`(true) + `activityScoreWeights.demo.json` | | **가중치** (설계자 설정이 없을 때만 쓰임) |
| 옛 가중치 행렬(133행 × 6, 전부 0) | `construct_weights.json` | 전부 0 | **가중치** (옛 구조, 설계자 표와 별개) |
| 정규화 범위 | `normalization.json` | 반응시간 150~1500ms 등 | 설정 |
| 활동별 채점 상수(맞음 1·부분 0.5·오류 0 등) | `activity_scoring.json` | | 가중치 성격(질문 활동 옛 채점) |
| 소음 SNR·babble 설정 | `listening_in_noise.settings.json` | 10 dB, 2명 | 설정 |
| 지시키 누르기 ITI·응답 종료 규칙 | `instruction_key.settings.json` | ITI 1000, min 5s, idle 500ms, max 8s | 설정 |
| 시간 합산 가중치 | `timeAggregation.js` | 같은 가중치 1 | **가중치**(미정, 코드 기본) |
| 입력 방식·음성 인식 제한 | `inputMethod.json` | auto, 20s | 설정 |
| 코드 안 상수(설계자·config 어디에도 없음) | dictation 음운 유사도 0.4, recall 철자 거리, 입력 점(inputDot) 등 | | 설정 |
| 요소 이름 | `elementNames.json` | | 표시 설정 |

설계자 모드에서 곧 고칠 수 있게 하는 것(이번 작업): 개인화 배정 설정(순위 비율, 활동 수, 활동당 분, 시작 기간, 재계산 규칙, 제약, 활동 점수 영향 λ, 동점 순서, 날짜별 일정).
