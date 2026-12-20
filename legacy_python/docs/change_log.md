# 통합 작업 변경 파일 목록 (단계별, 커밋 전)

표기: **수정** = 기존 파일을 고침(전부 추가형), **신규** = 새 파일. 기존 활동 코드에 닿은 지점은 "활동 코드 수정"으로 따로 표시했다.
커밋은 하지 않았다(`git status`로 확인 가능).

## 1~2단계 (참고)
- 신규 `docs/integration_audit.md`, `docs/integration_conflicts.md`, `docs/integration_progress.md`, `docs/activities/dictation_spec.md`(복사), `docs/counselor_ui_spec.md`(복사)
- 신규 `core/integration/` : `__init__.py`, `config.py`, `contracts.py`, `schema.py`, `runner.py`, `services.py`, `messages.py`, `messages.json`, `korean.py`, `manifests.py`, `registry.py`, `volume.py`
- 신규 `tests/test_integration_contracts.py`

## 3단계 — dictation 어댑터
- **활동 코드 수정(추가형)**
  - 수정 `activities/dictation/pipeline.py` : `run_trial(abort_event=None)` 선택 인자. 듣기 대기를 중단 이벤트로 깨운다(기본 동작 동일).
  - 수정 `ui/dictation_session_worker.py` : `stop()`, `stop_requested`, 중단 시 trial 미저장.
  - 수정 `ui/dictation_user_window.py` : `batch_size` 선택 인자, `stop_session()`, 프로그램 stop일 때 닫기 확인 모달 생략(사용자가 창을 닫을 때는 그대로).
- 신규 `core/integration/adapters/__init__.py`, `core/integration/adapters/dictation.py`, `core/integration/plans.py`
- 신규 `tests/test_integration_dictation_adapter.py`

## 4단계 — DailyFlow 레지스트리화, planner, 선호 선택
- 수정 `ui/daily_flow/daily_flow_controller.py` : 레지스트리 기반 흐름으로 재작성(활동 이름 하드코딩 제거, stop 완료 확인, 활동별 결과 카드, 종합 점수 제거)
- 수정 `ui/daily_flow/screen_today_plan.py` : 선호 선택 화면 모드 추가(기존 모드 유지)
- 수정 `ui/daily_flow/screen_result_reveal.py` : `set_cards()` 추가(기존 `set_result` 유지)
- 수정 `ui/daily_flow/screen_home.py` : 활동별 결과 표시(`activity_results`), 없으면 기존 문구
- 수정 `core/daily/daily_schema.py` : `DailySummary.activity_results`(기본값 있는 추가 필드)
- 수정 `core/daily/daily_aggregates.py` : `todays_summary`에 `activity_results` 포함
- 수정 `core/integration/config.py` : `EVEN_RATIO`, `RANK_CHANGE_THRESHOLD`, [가정] 모음
- 신규 `core/integration/planner.py`, `core/integration/preference.py`, `core/integration/bootstrap.py`
- 신규 `tests/test_integration_planner.py`, `tests/test_integration_daily_flow.py`, `tests/integration_helpers.py`
- (사용하지 않게 된 `core/daily/activity_registry.py`, `core/daily/personalization.py`는 삭제하지 않고 그대로 둠)

## 5단계 — 저장소/ReportRepository
- 신규 `core/integration/storage.py`
- 신규 `tests/test_integration_storage.py`

## 7단계 — recall_answer 어댑터
- **활동 코드 수정(통합 모드 스위치만)**
  - 수정 `ui/recall_answer/recall_answer_window.py` : `integrated=False` 선택 인자, `aborted(str)` 시그널, integrated일 때 기분 체크·결과 화면 생략 분기
  - (검증기·워커·채점·테스트는 수정하지 않음)
- 수정 `core/integration/bootstrap.py` : `build_registry(volume_table, *, store, dictation, recall_answer)`로 인자 구조 변경, recall_answer 등록
- 신규 `core/integration/adapters/recall_answer.py`
- 신규 `tests/test_integration_recall_adapter.py`
- 수정 `tests/test_integration_daily_flow.py` : 변경된 `build_registry` 인자와 2개 활동 흐름 테스트

## 후속 수정 (3~7단계 사이 지시)
- dictation `started_at`을 start() 호출 시각으로 변경(`core/integration/adapters/dictation.py`, 해당 테스트), 홈 화면 활동별 표시 테스트, `docs/manual_check.md`, planner 하한선 소수 유지와 활성 활동 기준 테스트(`core/integration/planner.py`, `tests/test_integration_planner.py`)

## 6단계 — 상담가 화면 (활동 탭 + ReportAdapter 구조)
- **활동 코드 수정: 없음** (activities/*, ui/dictation_*, ui/recall_answer/*, ui/voice_reaction/*는 이번 단계에서 건드리지 않음)
- 수정(상담가 UI, 활동이 아님) `ui/counselor/main_window.py`(활동 pill 탭, 세션 선택기, 재바인딩), `sidebar.py`(이름은 labels.py 한 곳), `screen_session_overview.py`, `screen_raw_transcript.py`(RawDataScreen), `screen_trial_list.py`, `screen_block_performance.py`, `screen_data_quality.py`, `screen_trend.py`, `screen_characteristics_summary.py`, `screen_notes.py` (모두 ReportContext 기반 공통 화면으로 재작성)
- 유지 `ui/counselor/screen_trial_detail.py`, `screen_error_difficulty.py`, `screen_memory_detail.py` (dictation 고유 화면. 이제 DictationReportAdapter.custom_screen으로만 접근)
- 수정 `counselor_main.py`(서비스/탭 기반 시작), `core/integration/bootstrap.py`(리포트 어댑터 등록, build_report_service), `core/integration/adapters/dictation.py`·`recall_answer.py`(report_adapter 인자, 세션 폴더 충돌 회피), `core/integration/storage.py`(같은 날 세션 덮어쓰기 방지), `core/integration/config.py`(RECALL_* 경고 임계값)
- 신규 `core/integration/report.py`(ReportContext, ReportService, MetricValue), `core/integration/notes.py`, `ui/counselor/labels.py`, `ui/counselor/report_adapter.py`, `ui/counselor/screen_generic.py`, `ui/counselor/adapters/{__init__,dictation,recall_answer}.py`
- 신규 테스트 `tests/test_counselor_dictation_parity.py`(리팩터링 전 골든과 비교), `tests/test_counselor_report_structure.py`, `tests/counselor_fixtures.py`, `tests/capture_counselor_golden.py`(일회성), `tests/fixtures/counselor_dictation_golden.json`, `tests/test_integration_storage.py`(추가 1건)

## 8단계 — cheonggi_baekgi 어댑터
- **활동 코드 수정(지시키 누르기, 본인 구현)**: `activities/cheonggi_baekgi/items.py`(block_composition 신설, assemble_session(seed, pool, items_per_block, blocks)), `activities/cheonggi_baekgi/config.py`(TRIALS_PER_BLOCK=4, BLOCKS=2, BLOCK_COMPOSITION 제거), `ui/cheonggi_baekgi/cheonggi_baekgi_window.py`(blocks/items_per_block 인자, session_aborted 시그널, stop_session)
- 수정 `core/integration/volume.py`(지시키 누르기 실현 가능성 검사), `core/integration/bootstrap.py`(등록), `core/integration/config.py`(임계값)
- 신규 `core/integration/adapters/cheonggi_baekgi.py`, `ui/counselor/adapters/cheonggi_baekgi.py`
- 신규 테스트 `tests/test_integration_cheonggi_adapter.py`, `tests/test_counselor_cheonggi_adapter.py`, `tests/fixtures/cheonggi_plan_golden_10.json`
- 수정 테스트: test_cheonggi_baekgi_items/config_and_storage/scenarios, test_integration_contracts/daily_flow/planner, test_counselor_report_structure
- 수정 `ui/counselor/adapters/recall_answer.py`(한계 문구 금지어 치환)

## 9단계 — voice_response 어댑터
- **활동 코드 수정(추가형)**: `ui/voice_reaction/session_worker.py`(stop, 읽기 속성, 주입 인자, 중단 점검), `ui/voice_reaction/voice_reaction_window.py`(integrated, 시그널, stop_session, 필터 제거 한 번만)
- 수정 `core/integration/bootstrap.py`(등록), `core/integration/config.py`(VOICE_* 임계값)
- 신규 `core/integration/adapters/voice_response.py`, `ui/counselor/adapters/voice_response.py`
- 신규 테스트 `tests/test_integration_voice_adapter.py`, `tests/test_counselor_voice_adapter.py`, `tests/test_integration_four_activities_flow.py`, `tests/voice_response_helpers.py`
- 수정 테스트 `tests/test_counselor_report_structure.py`, `tests/test_integration_planner.py`(활동 4개)

## 10단계 — 결과 게이트 · 결과 공개 · "전체" 탭
- **활동 코드 수정: 없음**
- 신규 `core/integration/result_gate.py`, `core/integration/overall.py`, `ui/daily_flow/gated_stack.py`, `ui/counselor/screen_overall.py`
- 수정 `ui/daily_flow/daily_flow_controller.py`(GatedStack, 게이트 begin/release, result_panel 확보, 차례 공개), `ui/daily_flow/screen_result_reveal.py`(활동별 카드 차례 공개, set_result 제거, 잠금), `ui/daily_flow/screen_home.py`, `ui/daily_flow/screen_my_records.py`(잠금), `ui/counselor/main_window.py`("전체" 탭)
- 신규 테스트 `tests/test_result_gate_and_reveal.py`, `tests/test_counselor_overall_tab.py`
- 수정 테스트 `tests/test_integration_daily_flow.py`(차례 공개), `tests/test_counselor_report_structure.py`("전체" 탭), `tests/test_integration_four_activities_flow.py`(실제 어댑터 4개 + 차례 공개/패널), `tests/test_integration_planner.py`(활동 4개 별도 테스트), `docs/manual_check.md`(E: 8·9단계 항목)

## 결과 게이트 잠금 변경 + 테스트 모드
- **활동 코드 수정: 없음**
- 신규 `core/integration/test_mode.py`, `tests/test_test_mode.py`
- 수정 `core/integration/result_gate.py`(날짜·단계), `core/integration/contracts.py`(test_mode/partial/completed_trials), `core/integration/storage.py`(표지 저장, include_test 필터), `core/integration/report.py`, `core/integration/overall.py`, `core/integration/bootstrap.py`
- 수정 `ui/daily_flow/daily_flow_controller.py`(테스트 모드, 컨트롤 패널, 띠, 게이트 범위), `screen_home.py`(미평가 안내), `screen_my_records.py`(대기 날짜만 가림), `ui/counselor/main_window.py`(띠, 라벨), `ui/counselor/screen_overall.py`, `daily_main.py`, `counselor_main.py`
- 수정 테스트: `tests/test_result_gate_and_reveal.py`(잠금 범위 변경에 맞게 게이트 테스트 재작성; 10단계에서 추가한 파일)

## 지시키 누르기 채점 재작성 (커밋 전)
- 신규 `core/scoring/flag_alignment.py`(정답 판정·편집 거리 정렬·오류 분류), `tests/test_flag_alignment.py`
- 수정 `core/scoring/classifiers.py`, `session.py`, `raw.py`, `user_view.py` / `docs/audhat_scoring/audhat_config.yaml`(flag_game: item_accuracy, extra_input_policy), `audhat_engine.js`, `audhat_score.py` (파이썬·JS 쌍둥이 동일 규칙)
- 활동 코드 수정: `activities/cheonggi_baekgi/config.py`(CHATTER_MS), `schema.py`(chatter_ignored), `scoring.py`(채터링 제외); 어댑터 `allocation_score` = 문항 정답률
- 화면: `ui/counselor/screen_scoring.py`(오류 유형 라벨, 문항 정답률·하위 지표 요약)
- 테스트 갱신: parity, dev_check, records, config_and_storage, integration_cheonggi_adapter, counselor_scoring_screen, user_result_view, integration_song_word(데모 곡 3개)
