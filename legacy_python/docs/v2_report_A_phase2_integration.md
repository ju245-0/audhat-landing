# 보고 A — Phase 2 마무리: 새 활동 3개 연결 (2026-11-12)

## 결정 반영 (사용자 지시 1~7)
1. README를 전달받은 README.md로 교체했다.
2. 복사해 온 `.venv`를 삭제했다(v2 안의 폴더만, v1은 건드리지 않음).
3. `audhat_record_check.html`의 노래 속 단어 분류기를 `audhat_engine.js`와 같게 맞췄다(비목표 기회 제거, 정답별 hit/late/miss + 추가 입력, 안전 마진). 화면의 비목표 입력칸과 COM율 열을 없앴다. `tests/test_html_tool_parity.py`가 HTML과 JS 엔진의 노래·목소리 분류 결과가 같은지 확인한다.
4. 목소리 반응하기 RT 점수 환산 상한 `ceiling_ms` 1000 → 1300 (yaml 한 곳 + HTML에 내장된 config 사본). Python 채점기와 JS는 모두 yaml 값을 읽으므로 같이 바뀐다. 테스트가 세 복사본을 확인한다.
5. 결정점은 방법 B(음절 비례 추정, 기록에 `decision_source: "estimate"`)를 기본으로 쓴다. 방법 A 변환기(`decision_points.build_from_syllable_onsets`)와 파일 형식은 그대로 준비되어 있다. 말이 나는 구간은 클립의 앞뒤 무음을 잘라서 계산한다(`clip_store.speech_bounds_ms`).
6. 모양 방향 바꾸기 기본 길이: L1 시간표로 약 5분이 되도록 블록당 26시행 × 2블록 = 52시행(`config.TRIALS_PER_SESSION = 52`, `trials.estimate_session_seconds` 계산 291.8초, 테스트가 270~330초를 확인).
7. v1 동일성 테스트는 건너뛰지 않는다. 테스트가 v1을 임시 폴더로 복사해 비교하고 끝나면 지운다. `scripts/final_check.py`가 v2 테스트 + v1 해시 + v1 자체 테스트(임시 복사본 + 임시 가상환경)를 한 번에 돌리고 임시 자료를 지운다.

## 새 활동 연결 (A)
- **하루 흐름 연결**: 세 활동 모두 레지스트리(`core/integration/bootstrap.py`)에 등록, 안내문(`core/integration/instructions.py`), 분량(`ACTIVITY_VOLUME`), 아이콘, 매니페스트, 메시지 키를 갖는다. 시작 화면 → 안내문 → 블록 → 블록 종료 → 참여도 평가 → 결과의 공통 흐름을 그대로 탄다.
- **활동 목록**: `ACTIVITY_LISTS`의 `test`, `demo`에만 추가했다. `daily`는 v1 그대로 5개(테스트가 확인). 배분(planner)과 상담가 개요의 배분 표는 일반 모드 목록만 다룬다.
- **청기백기 / 모양 방향 바꾸기**: 공용 창 `ui/new_activities/scripted_window.py`(시간표 재생, 키 입력, 6키 패드 표시와 눌린 칸 깜빡임, 연습, 일시정지, Skip)와 공용 러너 `core/integration/adapters/key_activities.py`. 활동별 세션 객체(`activities/<활동>/session.py`)가 음원 준비·시간표·채점을 맡는다. 음원은 처음 돌릴 때 필요한 짧은 클립만 TTS로 만들어 `data/<활동>/audio`에 둔다(지시 24개, 단서 2개 + 자극 4개).
- **소음 속 듣기**: 기억하고 답변하기의 창·흐름·입력·저장을 그대로 재사용(`core/integration/adapters/listening_in_noise.py`). 지문 소리에 소음을 섞어 재생하고(지문 목소리와 소음 목소리 분리, 재생마다 새 소음), 활동 ID는 `listening_in_noise`로 기록한다. 소음 정보(화자 수, SNR 목표/측정, seed, 쓴 문장)를 시행 기록과 설정 스냅샷에 남긴다. 오류 유형 `pre_change`, `cross_info`를 채점에 덧붙였다.
- **소음 미리듣기**: 테스트 모드 설정 화면에 "소음 미리듣기" 버튼(소음 속 듣기가 목록에 있을 때만). 화자 수와 SNR을 바꿔 샘플 지문을 들어 볼 수 있고 설정은 바꾸지 않는다.
- **연습**: 두 키 활동은 본 블록 전에 연습(청기백기 4개, 모양 방향 바꾸기 4+4+4)을 하고 정답을 보여 준다. 연습 기록은 연습 표시를 달아 활동 안에만 두며 trials.json·점수·블록 수에 넣지 않는다. config로 켜고 끈다.
- **기록**: 시행 단위 원자료(자극 시각, 누른 키와 시각, 정답, 오류 유형, 레벨, 결정점과 출처, 규칙·단서 종류 등)를 `trials.json`의 `detail`에 전부 남긴다.

## [ASSUMPTION] (바꿀 수 있는 가정)
- 소음 속 듣기의 답 입력은 기억하고 답변하기와 같은 방식(현재 앱에서는 키보드 입력)을 그대로 쓴다. README는 STT를 언급하지만 현재 v1 구현은 입력창이므로 같은 방식을 따랐다.
- 모양 방향 바꾸기: 시행 한 번의 길이 = 반응 창 끝(2.0초) + 시행 간격. 단서 음성 0.8초, 자극 음성 0.8초, 단서마다 준비 시간 추가로 5분을 계산했다.
- 블록 분량: 청기백기 20지시 × 2블록, 모양 방향 바꾸기 26시행 × 2블록, 소음 속 듣기 지문 1개 × 2블록(질문 2개씩). 테스트 모드에서 바꿀 수 있다(블록당 문제 수 입력 상한을 20 → 60으로 늘림: `TEST_MODE_MAX_ITEMS_PER_BLOCK`).
- 일시정지 후 재개하면 지금 블록(또는 연습)을 처음부터 다시 한다. Skip은 지금 블록 전체를 건너뛰고 문항을 `skip`으로 기록한다.
- 소음 속 듣기 샘플 지문은 3개뿐이라 블록 2개를 모두 채우려면 지문 2개를 쓴다(은행이 모자라면 기존처럼 있는 만큼만 출제).
- 문항 수가 매우 적은 테스트 설정(단서가 2개 이하)에서는 "세션당 최소 전환 2회"를 가능한 만큼으로 낮춘다.
- 일반(daily) 모드의 상담가 개요 배분 표에서는 새 활동을 빼고, 활동별 품질 표와 탭에는 새 활동이 나온다(기록이 없으면 "기록 없음").

## 아직 안 한 것
- 상담가 화면의 새 활동 탭 내용(어댑터 없음, 기록이 있어도 상세는 비어 있음)과 요소 표시: C단계.
- 소음 속 듣기의 채점 기록(scoring.json): C단계. 현재는 trials.json의 detail에 오류 유형이 남는다.
- 전체 지문 음원: B단계 이후 사용자 검토 뒤.

## 파일
- 신규: `core/keypad.py`(이미 있음), `activities/clip_store.py`, `activities/scripted.py`, `activities/cheongbaek_flags/{session}.py`, `activities/shape_direction_switch/session.py`, `activities/listening_in_noise/audio.py`, `ui/new_activities/scripted_window.py`, `ui/flow/babble_preview.py`, `core/integration/adapters/{key_activities,listening_in_noise}.py`, `scripts/final_check.py`, `tests/test_html_tool_parity.py`, `tests/test_new_activities_integration.py`
- 수정: `README.md`, `core/integration/{config,manifests,volume,instructions,bootstrap,overall,storage,messages.json}`, `core/integration/adapters/recall_answer.py`(활동 ID·창 생성 훅화), `ui/recall_answer/recall_answer_window.py`(활동 ID·채점기 주입), `ui/flow/{screens,screen_test_settings}.py`, `activities/voice_reaction/audio_player.py`(samples 메서드), `docs/audhat_scoring/{audhat_config.yaml,audhat_record_check.html}`, `activities/shape_direction_switch/{config,trials}.py`, `tests/test_v1_equivalence.py` 외 기존 테스트 일부

## 직접 확인할 체크리스트
- [ ] `python daily_main.py` → 로그인 화면 "테스트 모드"(0000)에서 활동 목록에 청기백기, 모양 방향 바꾸기, 소음 속 듣기가 나오는지
- [ ] 청기백기를 실행해 지시가 들리고 E/D/T/G 키로 반응이 기록되는지(처음 실행 때 음원 합성에 시간이 걸린다)
- [ ] 모양 방향 바꾸기: 단서(모양/방향)와 자극 음성이 서로 다른 목소리인지, 연습 후 정답이 보이는지
- [ ] 소음 속 듣기 설정에서 "소음 미리듣기"로 화자 수와 SNR을 바꿔 들어 보기
- [ ] 일반 모드 오늘의 활동에는 새 활동이 나오지 않는지
