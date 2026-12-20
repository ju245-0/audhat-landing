# 모양 방향 바꾸기 (`shape_direction_switch`) 문제 규정

폴더 `public/audio/shape_direction_switch/`. 공통은 `00_common.md`.

## 1. 자극 하나의 구조
문제는 파일이 아니라 **생성기**(`src/activities/shapeDirectionSwitch/trials.js`)가 만든다. 소리는 고정 6개(mp3):
- 큐: `sds_cue_direction`("방향"), `sds_cue_shape`("모양") — 목소리 SunHi
- 자극: `sds_stim_triangle_up`, `sds_stim_triangle_down`, `sds_stim_square_up`, `sds_stim_square_down` — text "세모 위", "세모 아래", "네모 위", "네모 아래", 목소리 InJoon
- 필드: `id`, `path`, `sha256`, `bytes`, `duration_ms`, `source`, `meta.text`, `meta.voice`
- `sds_stim_square_up`은 edge-tts로 생성(rate +4%, volume +19%, 1872 ms). 나머지 5개는 `duration_ms` null.

시행 하나 = 규칙(모양/방향) + 자극(모양×방향 4가지 조합).

## 2. 정답·채점
규칙이 모양이면 세모=`t`, 네모=`s`. 규칙이 방향이면 위=`wu`, 아래=`wd`. 억제(누르지 않기) 시행은 없음. 방해 자극 개념은 없고 "전환 시행/반복 시행"으로 구분.

## 3. 규모
- 고정 볼륨 3블록 × 12문항, 풀 크기와 무관(조합이 4개뿐이라 생성기가 반복 사용).
- 시간: `defaultItemSeconds` 6, 연습 80초, 안내 50초. 속도 설정: 준비 0.9초, 시행 간격 0.3초, 반응 창 150–3500 ms(`paceOverrides.json`).
- 연습: 고정 4문제.
- 일반/데모 차이: 없음.
- 근거: `defaultVolumes.json`, `paceOverrides.json`, `shapeBlockRules.json`, `streamParity.test.js`.

## 4. 음원
mp3, 목소리 §1. 파일 이름 `sds_cue_*`, `sds_stim_<shape>_<dir>`. 길이 상한 **미확인**. 소음 없음.

## 5. 균형·제약
- 큐 간격 `fixed4` 또는 무작위 2–5, 같은 규칙 반복 큐 비율 0.3, 블록당 최소 전환 수 2(`shapeBlockRules.json`은 `minSwitchesPerBlock` 1 — 두 값의 관계 **미확인**), 규칙 균형 조건, 구간이 5개 이상이면 반복 큐 최소 1개, 생성 재시도 최대 500회. 규칙마다 4조합 풀을 따로 섞는다.
- 파이썬과 같은 난수열(`PyRandom`)로 28개 사례가 일치해야 한다.

## 6. 채점과의 관계
규칙 전환 여부(전환/반복 시행), 규칙, 자극 조합이 정답 키와 태그(COR, WRG, SWF 등)에 영향. 전환 비용은 반응시간 평균·중앙값·SD로 기록.

## 7. 검증 도구
`tests/activities/streamParity.test.js`(생성기 28사례 + 연습 + "every trial knows its correct key"), `shapeActivity.test.js`, `tests/audio/assets.test.js`.

## 8. 요청서
새 문제 데이터셋이 필요한 활동이 아니다(소리 6개 고정, 시행은 생성기가 만든다). 소리를 새로 만들려면 위 6개 id·text·목소리를 그대로 지켜야 한다. 예: `sds_stim_triangle_up` "세모 위".

## 9. 미확인
`minSwitches` 2와 `minSwitchesPerBlock` 1의 관계, 소리 길이 상한, 새 모양·방향 추가 가능 여부(코드는 4조합 고정).
