# AUDHAT v2 변경 이력

v1(`..\AUDHAT`, 태그 `v1-final`)은 완성본이며 수정하지 않는다. 이 문서는 v2에서 바뀐 것만 적는다.

## Phase 1 (기반) — 2026-11-12

### 요소 체계 (v1의 SEL/SUS/PRO/MEM 제거)
- `config/constructs.json`: MAIN 5 + 보조 구인 1, 범주(주의 통제 / 주의 속 정보 유지), 작업기억 라벨 3개(음운 루프, 일화적 완충기, 중앙집행기; 지표 라벨이며 점수 없음, 지금은 배정이 비어 있음).
- `config/activity_indicators.json`: 활동별 지표 목록과 추가 오류 유형(TDL, ALN, INP, STT, UNA 등). 모든 활동에 반응시간 평균·중앙값·SD 지표 공통.
- `config/construct_weights.json`: (활동의 지표·오류 유형) × 요소 6개 행렬. **전부 0.** `python -m core.constructs.matrix --sync`가 빠진 칸만 0으로 채운다. 76칸 × 6 = 456개 값.
- `core/constructs/`: 요소 읽기, 행렬 생성·동기화, "가중치 미설정" 판정(`element_is_unset`).
- `audhat_config.yaml`에서 `elements`와 활동별 `weights`를 없앴다. `engine.load_config()`가 위 config에서 채워 넣는다(`audhat_score.py`는 독립 구현으로 같은 결과).
- 활동 점수(S, B)는 요소 가중치와 무관하게 계산한다(v1은 행의 합 1.0을 곱했을 뿐이라 값이 같다). Python(`audhat_score.py`), JS(`audhat_engine.js`), HTML 점검 도구(`audhat_record_check.html`) 모두 같은 수정.
- 가중치가 전부 0인 요소는 상담가 화면에서 점수 대신 "가중치 미설정", 추이 그래프는 목록·범례·토글에 남기고 점을 찍지 않는다.

### 지시키 누르기 (= v1 청기백기)
- 사람이 보거나 듣는 이름·문서·주석 모두 "지시키 누르기"로 변경. 내부 ID(`cheonggi_baekgi`, `flag_game`)와 논리·채점·자극·음원은 그대로.
- 안내 음성은 모두 실행 중 시스템 음성(TTS)으로 만들어지므로 다시 만들 정적 음원이 없었다.
- `tests/test_v1_equivalence.py`: v1 임시 복사본과 같은 입력 180개(실시간 채점), 360개(정렬 판정), 세션 분류기·활동 점수가 완전히 같음을 비교한다.

### 반응 창 (목소리 반응하기, 노래 속 단어 찾기만)
- 단일 출처: `audhat_config.yaml`. `activities/voice_reaction/config.py`는 여기서 읽는다.
- 목소리 late 끝 1000 → 1300 ms, 노래 late +400 → +700 ms. 예기(앞쪽) 하한은 그대로.
- 안전 규칙: 창의 끝 ≤ 다음 자극 시작 − 200 ms(`next_target_margin_ms`). Python·JS·실시간 판정(`attribution.py`) 모두 적용, 원자료에 `marginMs`를 저장(없는 옛 기록은 v1 방식으로 다시 채점).

### 난이도
- `config/difficulty.json`, `core/difficulty.py`: 모든 활동 L1~L5 표(임시), `v1_default` 프리셋(기본값), 레벨 변경 함수(호출하지 않음), 기록에 `difficulty` 저장(`settings_snapshot`, scoring 기록).
- 지시키 누르기의 생성기는 레벨 매개변수를 받지 않아(미리 만든 문항 풀) 표만 config에 두고 활동 코드는 바꾸지 않았다.

### 활동 목록
- `core/integration/config.py` `ACTIVITY_LISTS`: 모드별(daily/test/demo) 활동 목록. 일반 모드는 v1 배분의 5개 그대로.

### 환경
- v2 전용 가상환경 `.venv-v2`(Python 3.12). 복사해 온 `.venv`는 다른 PC 경로를 가리키므로 쓰지 않는다.
- v2 git 원격 제거(v1 저장소로 push되는 사고 방지).
- 테스트: v1에서 가져온 930개 중 요소 이름·창 값·가중치에 의존하던 것은 v2 값으로 고치고, 요소 계산 검증은 테스트 전용 fixture(`tests/fixtures/v1_like_construct_weights.json`, 0이 아닌 값)로 한다. 신규 테스트 추가.

## 2026-11-12 — v2 data 정리
- 사용자 승인에 따라 v2 `data/`의 v1 기록 사본(계정 폴더, sessions, daily, test_mode, demo_mode, 활동별 sessions/probe/diag, reports/*.png)을 삭제하고 `accounts.json`을 빈 계정 목록으로 비움. 문제은행·음원·manifest는 유지.

## Phase 2 (새 활동 3개) — 핵심 로직 단계 (화면·흐름 연결은 아직)
새 활동은 모두 새 ID·파일·config 키·기록 유형을 쓴다. 지시키 누르기(`cheonggi_baekgi`)와 겹치는 식별자가 없다(테스트로 확인).
- **청기백기** (`activities/cheongbaek_flags/`, ID `cheongbaek_flags`): 지시 4종(단일, 복합, 부정+동작, 순수 부정), 4키(`CHEONGBAEK_KEYS`), 결정점 읽기, 입력 흐름 판정(정답, 이른 정답, 무반응, 부정 위반(성급/이해), 깃발/방향/깃발+방향 오류, 순서, 늦은 반응, 추가 입력), 지표, 연습 지시. 결정점을 얻는 방법 제안: `docs/v2_phase2_cheongbaek_decision_point.md`.
- **모양 방향 바꾸기** (`activities/shape_direction_switch/`): 단서-자극 문항열 생성(전환/반복 단서, 단서 간 2~5문항 또는 고정 4, 최소 2회 전환, 자극·규칙 균형), 연습 3단계, 판정(정답, 전환 실패, 규칙 유지 실패, 규칙 안 오류, 무반응, 이른/늦은 반응), 전환 비용(RT, 정확도).
- **소음 속 듣기** (`activities/listening_in_noise/`): 소음(babble) 합성(화자 수, SNR, RMS 정규화, 지문과 다른 목소리, 매번 새 소음), 구어체 샘플 지문 3개, 답변 채점(기억하고 답변하기 채점 재사용 + 변경 전 값/다른 정보 오류 + 번호 정규화).
- 공용: `core/keypad.py`(6키 패드 칸 배치, 키보드 보조 입력), 난이도 레벨표 3개, 지표·오류 유형을 `config/activity_indicators.json`에 등록해 가중치 행렬에 0으로 자동 추가(342칸).
- **아직 안 한 것**: 하루 흐름/테스트·시연 모드 연결(어댑터, 화면, 안내문, 음원), 상담가 화면, 활동 목록(`ACTIVITY_LISTS`)에 추가. TTS 음원은 만들지 않았다.

## 2026-11-12 — 사용자 결정 1~7 반영 + Phase 2 마무리(A)
상세는 `docs/v2_report_A_phase2_integration.md`. 요약: README 교체, `.venv` 삭제, HTML 노래 분류기 동기화와 parity 테스트, RT 상한 1300, 결정점 방법 B 기본, 모양 방향 바꾸기 52시행(약 5분), v1 동일성 테스트 자동 실행(`scripts/final_check.py`), 새 활동 3개를 테스트·시연 모드에 연결(`ACTIVITY_LISTS`), 소음 미리듣기.
[ASSUMPTION] 소음 속 듣기 답 입력은 기억하고 답변하기와 같은 방식, 블록 분량(20지시×2, 26시행×2, 지문 1×2), 일시정지 후 블록 재시작, Skip은 블록 단위, 상담가 개요 배분 표는 daily 목록만.

## 2026-11-12 — Phase 3 (B): 내용 제작, 검토 관문까지
상세: `docs/v2_report_B_phase3_content.md`. 정적 지문 파일(`content/`) 72개(서술체 60, 구어체 12), 검토용 표, TTS 샘플 7개, 생성 도구, 새 오류 유형 `pre_change`·`cross_info`, 칸 번호 정규화("다시"/"의" → 하이픈), 바뀐 정보 질문 포함 보장, 노래 팩 새 형식(단어별 시작 시각), 지문 출처 스위치(`BANK_SOURCE`, `PASSAGE_SOURCE`, 기본은 연결 안 함).
[ASSUMPTION] 소개 문장 고정 + 나머지 순서만 변경, L5 6문장 허용, 지문당 질문 3~4개 중 2개 출제(바뀐 정보 질문 우선), 소음 속 듣기 지문 12개, 가상 회사·병원 이름, 노래 단어별 시각 목록은 초/밀리초 모두 허용.

## 2026-11-12 — 6키 패드 입력(최종) 적용 (이전 입력 지시를 대체)
- `core/keypad.py` 재작성: 패드는 숫자를 보낸다(4 bu, 1 bd, 5 t, 2 s, 6 wu, 3 wd). 윗줄 숫자와 숫자 키패드 모두 받는다(KeypadModifier 무시). 키보드 예비 입력은 숫자 키패드 자체이고 E R T / D F G 배치는 모두 제거했다. 기록에는 논리 키를 저장한다.
- **Num Lock**: 숫자 키패드가 방향키·End·PageDown·Clear 등(KeypadModifier와 함께)으로 오면 패드 입력으로 쓰지 않고 "Num Lock을 켜 주세요"를 알린다. 시작 화면(Windows에서 Num Lock 꺼짐이 확실할 때)과 활동 중 입력에서 보이고 로그(`audhat.pad`)에 남는다. 새 활동 창은 `numlock_events`에도 기록한다.
- **청기백기**: 키 4 bu / 1 bd / 6 wu / 3 wd. 내부 동작 이름과 기록의 키를 논리 키(bu, bd, wu, wd)로 바꿨다(문항 id도 `bu;!wd` 형태).
- **모양 방향 바꾸기**: 세모 5 t / 네모 2 s(모양 규칙), 위 6 wu / 아래 3 wd(방향 규칙). 자극은 "세모 위/아래", "네모 위/아래". **반응시간은 지금 규칙이 필요로 하는 낱말(모양 규칙이면 모양 낱말, 방향 규칙이면 방향 낱말)의 시작부터 잰다.** 두 낱말 시작 시각(`shape_word_onset_ms`, `direction_word_onset_ms`)과 자극 시작 기준 RT(`rt_stim_ms`)를 원자료로 저장한다. 낱말 시작은 음절 비례 추정(`word_onset_source: "estimate"`)이고 [ASSUMPTION] 사용자의 단어 시작 시각 도구 출력이 오면 같은 필드를 채운다.
- **지시키 누르기(v1 청기백기) — 정체성 변경 승인됨**: 입력 F → t(패드 5, 세모), J → s(패드 2, 네모). 키보드의 F/J 글쇠는 더 이상 반응 키가 아니다(Space, Enter는 그대로). 활동 내부 표기 F/J와 채점·정렬·오류 분류·생성·타이밍 규칙은 그대로이고 입력 계층에서 5 → F, 2 → J로 바꾼다. 상담가 공통 기록의 key_events에는 논리 키(t, s)를 저장한다. 말·글 이름: F → "세모", J → "네모"(예 "세모를 2번 누르고, 네모를 누르지 말고, 네모를 1번 눌러"). 지시 음원 152개를 같은 목소리로 다시 만들고 구간 시각 추출도 다시 돌렸다(timing_ok 152/152). 화면의 키 상자는 "△ 세모 / □ 네모", 정답 확인·상담가 표·입력 타임라인도 같은 표기, 안내문에 "세모는 패드의 5번, 네모는 2번" 문장을 더했다. 동일성 테스트: v1에 F/J를 넣은 결과 = v2에 t/s를 넣은 결과(F → t, J → s)를 실행 요소 180개·정렬 360개·세션 분류·점수까지 비교한다.
- **세모/네모 새 지시 샘플(먼저 확인용)**: `content/samples_audio/cheonggi_new_names/`(6개). 두 낱말은 첫 소리만 다르다(세/네). 들어 보고 구별이 어려우면 알려 달라.
- **지시 길이 비교(옛 에프/제이 → 새 세모/네모)**: 152개 평균 6.25초 → 6.41초(평균 +0.16초, 최소 −0.05초, 최대 +0.34초). 자세한 값 `docs/review/cheonggi_duration_comparison.json`, 옛 값 `docs/review/cheonggi_old_instruction_durations.json`.
- **목소리 반응하기**: 목표 화자 O = t(5), 다른 화자 X = s(2). 내부 표기 F/J와 판정·창은 그대로, 입력은 5 → F, 2 → J. 화면 키 카드 O / X, 안내문 "목표 목소리로 바뀌면 O, 다른 목소리로 바뀌면 X".
- **공통 규칙**: 패드 키 처리는 패드 활동 4개(청기백기, 모양 방향 바꾸기, 지시키 누르기, 목소리 반응하기)의 창에서만 한다. 앱 전체 처리기·단축키 없음. 글 입력칸은 1~6을 그대로 받는다. 화면 키 안내는 활동이 쓰는 기호(△□ 또는 O X). 모든 활동의 시작 화면에 입력 장치 문구(`INPUT_DEVICE_TEXT`)가 나온다.
- **단축키 충돌 점검**: 활동·테스트·시연 화면 코드 전체에서 `QShortcut`/`setShortcut`/숫자 1~6 키 시퀀스를 찾았고 **충돌 없음**(테스트로 고정: `tests/test_pad_input.py::test_no_app_wide_or_shortcut_handler_for_digits_one_to_six`). 패드 키 해석은 네 파일(`core/keypad.py`, 새 활동 창, 지시키 누르기 입력 위젯, 목소리 반응 키 매핑)에만 있다.
- **README**: 사용자가 말한 "첨부된 갱신 README"는 이 지시에 첨부되어 있지 않았다. v2 README의 키 입력 절만 이 지시에 맞게 직접 고쳤다. 첨부본을 주시면 그대로 교체한다.

## 2026-11-12 — Phase 4 (C): 일일·상담가 (원칙: 요소 6개 완전 구현, 가중치는 전부 0)
상세: `docs/v2_report_C_phase4_counselor.md`. 요소 점수 = 정규화한 지표의 가중 평균(`config/normalization.json`, `core/constructs/{normalize,indicators,element_scores,overview}.py`), 가중치 미설정/자료 부족 구분, 가중치 현황 탭, 작업기억 라벨 묶음, 보조 구인 구분, 새 활동 3개의 상담가 어댑터, 연습 시행 표시, 난이도 표시.
