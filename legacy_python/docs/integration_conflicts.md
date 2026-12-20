# 통합 충돌·결정 기록

각 항목: 충돌 → 적용한 기본값(없으면 가장 보수적인 선택) → 상태.

1. **docs/ 문서 부재** (1단계): 프롬프트가 읽으라고 지시한 문서가 저장소에 없다. → 프롬프트 본문을 단일 근거로 하고, 활동 세부는 현재 코드와 기존 SPEC(지시키 누르기 v1.1 등, recall 마스터 프롬프트)을 따른다. 문서를 넣어 주면 재검토. **상태: 사용자가 docs/에 추가했다고 했으나 2026-10-08 확인 시 docs/에는 audit·conflicts 2개 파일뿐이다(다른 위치에서도 이름이 같은 파일을 찾지 못함). 문서 대조는 6단계 전에 끝내야 하며, 문서가 올라오기 전에는 6~9단계를 시작하지 않는다.**
2. **activity_id 불일치**: 프롬프트 D1은 `voice_response`, 코드와 폴더는 `voice_reaction`. → 레지스트리 키와 result.json은 `voice_response`, 별칭 `voice_reaction`(폴더 이름은 그대로). 사용자 확정. 2단계에서 `core/integration/contracts.py`의 ACTIVITY_ALIASES와 레지스트리 조회에 반영.
3. **[해결] recall_answer 분량 해석 모순**: 6-1은 "1/2 = 블록당 이야기 1개 + 질문 2개", 7-2는 "질문 1 × 블록 2 = 2문항". 현재 코드는 이야기당 질문 2개 고정(총 질문 4개). → 사용자 확정: 이야기 1개(질문 2개 포함) × 블록 2개, 질문 총 4개. 현재 코드(이야기당 질문 2개 고정)와 검증기·워커·테스트는 수정하지 않는다. 분량 config에서 recall_answer의 item 단위는 "이야기"다. 질문을 총 2문항으로 줄이려면 `QUESTIONS_PER_BLOCK`을 1로 줄이는 코드 수정(검증기·워커·테스트)이 필요하다.
4. **cheonggi_baekgi 4×2**: 현재 `TRIALS_PER_BLOCK=3`. → 6-1에 따라 4로 바꾸고 `BLOCK_COMPOSITION`을 items_per_block 인자 기반(긍정/부정 반반)으로 일반화한다. 상태: 8단계에서 적용.
5. **stop() 계약**: dictation·voice_reaction 워커에 stop이 없다. → 3단계/9단계에서 최소 수정(stop 플래그 + 대기 이벤트 깨우기)으로 추가하고 보고한다. dictation의 모달 종료 확인창은 통합 모드(콜백 주입)에서는 띄우지 않게 한다.
6. **recall_answer 통합 스위치 부재**: → 7단계에서 `on_session_completed` 선택 인자를 추가(기본 동작 유지)하고 보고한다.
7. **분량 상수의 import 사본**: → 어댑터가 활동을 만들기 전에 원본 config와 사본(모듈 속성)을 함께 덮어쓴다. 사본이 많거나 덮어쓸 수 없는 곳만 최소 수정.
8. **voice_reaction 기록의 식별자 부재**: → 활동 기록은 건드리지 않고 어댑터가 result.json/trials.json 사본에 user_id, activity_id, day_session_id를 채운다.
9. **서비스 점유**: voice_reaction의 앱 전역 키 이벤트 필터는 위젯이 닫혀야 해제된다. → 어댑터 stop()에서 위젯을 close()해 해제하는 것을 우선하고, 안 되면 최소 수정.
10. **문구 카탈로그 중복**: `core/integration/messages.json`의 블록 피드백 3문장은 `ui/dictation_session_worker.BLOCK_ENCOURAGEMENT_TEMPLATES`와 같은 문장을 복사한 것이다(core가 UI 모듈을 import하지 않게 하려는 것). 후속에서 한 곳으로 합치기를 제안한다([가정] 문구, 검토 필요).
11. **분량 단위**: ACTIVITY_VOLUME의 item 단위는 dictation 문장, voice_response 문제, cheonggi 본 trial, recall_answer 이야기다. est_item_seconds는 [가정] 값(파일럿에서 실측).
12. **공통 trial 스키마(통합 설계서 2-4)**: 문서가 없어 2단계에서 정의하지 않았다. 문서가 올라온 뒤 3단계(dictation 어댑터) 전에 정의한다.
13. **[해결] 종료 음성 조사**: 4단계에서 문구 카탈로그가 `을/를` 자동 선택(core/integration/korean.py)을 쓴다. 기존 DailyFlow의 "활동을" 고정 문구는 제거(문서 11절 "받아 말하기를 마쳤습니다"와 일치).
14. **홈/결과 화면의 종합 점수**: 기존 `DailySummary.overall_score_percent`(오늘의 결과: N점)는 활동 간 합산에 해당한다. 4단계에서 `activity_results`를 추가하고 홈·결과 화면은 활동별 "이름 + %"로 표시한다. `overall_score_percent`는 완료 활동이 1개일 때만 그 활동 점수, 그 외 0.0으로 저장(필드는 유지).
15. **planner 주기 단위**: 주기는 "계획된 날 수(7)"로 센다(미수행일 무시, 보충 없음). 첫 주기 균등 비율 3:3:3:3 + 여유분 2는 4개 활동 기준이며 활동 수가 다르면 `EVEN_RATIO=3`을 활동 수만큼 쓴다. 문서(personalization_rules)가 없어 개인화 기본 전략과 순위 문턱(3.0)은 [가정].
16. **[해결] dictation started_at**: 사용자 지시로 역산을 제거하고 어댑터가 start()를 호출한 시각을 started_at으로 기록한다(안내 음성 포함). 활동 코드는 수정하지 않았다. duration_sec도 이 시각 기준.
17. **dictation scoring_version**: 활동 코드에 버전 문자열이 없어 통합 계층이 "dictation-v2"를 붙인다(점수 규칙이 바뀌면 올릴 것).
18. **old registry**: `core/daily/activity_registry.py`(기존 ActivityDescriptor 목록)는 DailyFlow가 더 이상 쓰지 않지만 삭제하지 않았다(다른 호출부 확인 전까지 유지).
19. **[가정] planner 하한선은 소수 유지**: 하한선 = 비율 x 1등분을 분량 단위(소수)로 유지한다(첫 주기 4개 활동: 3 x 1.5 = 4.5). `floor`는 일수로 환산해 보여 줄 때만 쓰는 구현 세부(`lower_bound_days`)다. 선정에는 소수 하한선("남은 하한선 = 하한선 - 계획된 횟수")을 그대로 써서, 하한선을 채운 뒤의 남는 칸도 같은 정렬 규칙(남은 하한선이 큰 순서 -> 전날 하지 않은 활동 -> 점수가 낮은 활동 -> 활동 번호)으로 채운다. 지시문의 "D3 선정 규칙"은 프롬프트 D3(main_domain)가 아니라 D8의 하루 선정 규칙으로 해석했다([가정]). 하한선과 비율은 활성 활동만 대상으로 계산한다(활성 활동이 2개면 첫 주기 3:3 + 여유분 2, 1등분 = 14 / 8). 개인화 문서(personalization_rules)가 없어 규칙 자체의 최종 확인은 대기.
20. **recall_answer 기록 매핑의 빈칸**: (a) 질문 재생 시작 시각을 활동이 기록하지 않아 trial_duration_sec=null, stimulus_start_ms=null. t0(질문 음성 종료)는 stimulus_end_ms로 둔다. (b) review_reasons(검토 사유)는 TrialRecord에 저장되지 않아(ScoreResult.review_flags에만 있음) detail에 없다. needs_review는 있다. (c) key_events는 활동이 기록하지 않아 null. (d) 시각은 활동 내부 시계(time.monotonic_ns) 기준 세션 상대값(첫 trial의 t0 = 0). 활동 코드는 수정하지 않는다(사용자 지시). 상담가 화면(6단계)에서는 이 값들을 "기록 없음"으로 표시하는 방향으로 처리한다.
21. **recall_answer 분량 덮어쓰기**: 블록 수는 활동 내부 BLOCKS_PER_SESSION의 import 사본 4곳(config, question_bank, session_worker, window)을 한 함수가 함께 덮어쓰고 stop() 때 복원한다(테스트로 모든 사본 일치 확인). 이야기당 질문 수는 활동이 2로 고정이라 items_per_block=1만 지원하며 그 외 값은 VolumeError.
22. **recall_answer 통합 모드 수정 범위**: RecallAnswerWindow에 integrated=False(기본) 인자, 완료 전 닫힘 시그널 aborted(str), 완료 시 integrated면 activity_completed만 내고 기분 체크·결과 화면을 건너뛰는 분기만 추가했다. 활동에는 별도의 종료 음성이 없다(블록 보상 음성은 그대로).
23. **[가정] 상담가 화면 구조(6단계, 문서 일부 미수령)**: 프롬프트 10절과 코드를 근거로 진행했다. 공통 화면 = 세션 개요, 원자료 보기, 문항 목록, 문항 상세(마스터-디테일), 블록별 수행, 오류·난이도 분석, 세부 분석, 데이터 품질, 기간별 추이, 수행 특성 요약, 상담가 메모. 활동은 ReportAdapter 훅(MetricSpec 선언, raw_table, trial_table, trial_detail_widget/custom_screen, block_cards, quality_cards/issues, observations, error_distribution, detail_panels, trend)만 제공한다. dictation의 문항 상세(단어 칩, 의미유사 0~3 판정 UI), 오류·난이도 분석, 세부 분석(청각 기억 세부)은 기존 화면 코드를 `DictationReportAdapter.custom_screen`이 그대로 불러 쓴다(출력 동일).
24. **[가정] 텍스트/표시 규칙**: (a) 소표본 안내 문구는 "문항 수가 적어 참고용입니다(n=N). 수치는 경향을 보는 용도로만 참고하세요."이고 임계값은 SMALL_N_NOTICE_THRESHOLD(10). (b) evidence_level이 "자체 설계"/"근거 없음"인 지표는 라벨 뒤에 "[탐색적 지표]"를 붙이고 limitation_text는 개요 하단 접이식에 보여 준다. (c) 개요 카드 캡션 뒤에 "(n=N)"을 붙인다. (d) 값이 없으면 "해석 불가 · 이유"로 표시하고 값을 만들지 않는다. (e) 경고는 개요 최상단(제목 바로 아래)에 둔다. (f) 방향 표시는 3세션 이상일 때만, 변화량은 %p 숫자로만 보여 준다("개선/악화" 표현 없음). (g) 개요는 지난 세션을 현재 config가 아니라 기록된 완료/계획 블록 수로 표시한다(통합 이전 dictation 세션만 기존 방식 "블록 크기 / 전체 블록 수" 유지).
25. **[가정] recall_answer 한계 문구는 관찰형으로 바꿔 씀**: 프롬프트의 고정 문구 "진단 도구가 아님"은 interpretation_guard 금지어("진단")에 걸려 화면에 나오지 못한다. 같은 뜻을 "참고용 지표이며 임상적 결론을 대신하지 않음"으로 썼다("선별용" 표현은 쓰지 않고 "참고용"으로 통일). 나머지 4개는 의미 그대로. 가드 규칙은 바꾸지 않았다. recall_answer 상담가 어댑터는 기본형이며 **상담가 정정 입력(D15)과 reviews/ 저장은 아직 없다**. 경고 임계값 RECALL_AUTO_CUT_WARN_RATIO/RECALL_TIMEOUT_WARN_RATIO(0.5)는 [가정].
26. **[수정] 같은 날 같은 활동의 두 번째 세션이 결과를 덮어쓰던 문제**: data/{user}/{date}/{activity}/ 한 곳에만 저장돼 하루에 같은 활동을 두 번 하면 첫 세션 결과가 사라졌다(상담가 추이 테스트에서 발견). 이제 두 번째 세션부터 data/{user}/{date}/{activity}-{session_id}/ 에 저장하고 ReportRepository가 둘 다 찾는다. §9의 경로 규칙에 대한 추가(첫 세션 경로는 그대로).
27. **상담가 화면 미구현/보류**: (a) "전체" 탭은 10단계. (b) 리포트 인쇄 버튼은 없음(PDF 저장만, 문서 3절의 "저장/인쇄"). (c) cheonggi_baekgi, voice_response 탭은 해당 어댑터(8, 9단계)가 레지스트리에 등록되면 생긴다. (d) 통합 이전 dictation 세션은 활동 자체 저장소(data/sessions)에서 읽어 탭에 보여 준다(legacy). 이 세션의 공통 trial은 화면을 열 때 만든 사본이며 저장하지 않는다.
28. **dictation 문서 대조 항목 처리 결과**: 상담가 문서 3-1(개요 블록 수) -> 기록값 사용, 3-8(품질 confidence) -> "미지원" 표시, 이름(D4) -> 원자료 보기/세부 분석, 활동 탭 하드코딩 -> 레지스트리, 리포트 인쇄 -> 보류(27b).

## 한계 문구 · 금지어 치환 기록 (원문 -> 바꾼 문장, 가드 규칙은 바꾸지 않음)
규칙: 의미를 유지한 채 금지어(ADHD, 진단, 장애, 질환, 판정 등)를 뺀다. "선별용"은 쓰지 않고 "참고용"으로 통일한다. 모든 화면 하단의 고정 면책 문구는 기존 방식 그대로.

| 활동 | 원문 | 바꾼 문장 |
|---|---|---|
| recall_answer | 진단 도구가 아님 | 이 활동의 점수는 참고용 지표이며 임상적 결론을 대신하지 않음 |
| cheonggi_baekgi | "ADHD에 특이적이지 않음"(결정 시트 문구 취지) | 특정 집단에 한정된 지표가 아님 → 실제 화면에는 위 recall과 같은 "참고용 지표이며 임상적 결론을 대신하지 않음"으로 합쳐 씀 |
| cheonggi_baekgi | 진단이 아님 | 참고용 지표이며 임상적 결론을 대신하지 않음 |

## 8단계(cheonggi_baekgi) 기록
29. **[가정] 문서 미수령**: 지시키 누르기 결정 시트 v1.5가 디스크에 없어 프롬프트 7-3/7-4와 코드를 근거로 했다. 아래 값은 모두 [가정]이며 문서가 오면 대조한다.
30. **[가정] 오경보(false alarm) 정의**: 부정 지시에서의 "Negation violation"과, 부정 지시 문항 안의 "Insertion"을 오경보로 센다. allocation_score = 100 x 정답 지시 / (정렬된 지시 수 + 오경보 수). 정렬 실패율 > 0.3(CHEONGGI_ALIGNMENT_FAILURE_NULL_THRESHOLD)이면 null(0.3 정확히는 값 있음).
31. **[가정] 구성 규칙**: items_per_block=n일 때 긍정 n//2, 부정 나머지. 긍정은 2행동 (p+1)//2·3행동 p//2, 부정은 [2행동 부정1, 3행동 부정1, 3행동 부정2] 순환. n=10은 기존 고정 구성과 같고(골든 `tests/fixtures/cheonggi_plan_golden_10.json`으로 회귀 확인), n=4는 긍정2/부정2로 결정 시트 2-3 제약을 만족. 연습 2 trial은 문항 수·정확도에 넣지 않는다.
32. **[가정] 경고 임계값**: CHEONGGI_LOW_RESPONSE_WARN_RATIO / CHEONGGI_EARLY_RESPONSE_RATIO / CHEONGGI_KEY_NOISE_WARN_RATIO = 0.5. RT 변동성은 유효 RT가 10개 미만이면 "데이터 부족".
33. **구간 시각 미검증**: 모든 trial을 low_confidence로 표시하고 RT는 "지시 구간 시각이 검증되지 않아 오차" 주석을 붙인다. 탐색 지표(IKI, Space 지연, Negation violation 시점)는 detail에 저장만 하고 화면에 표시하지 않는다(테스트로 확인).
34. **지시키 누르기 활동 코드 수정(추가형)**: items.py(block_composition, assemble_session 인자), config.py(4x2), 창(blocks/items_per_block, session_aborted, stop_session = interrupt + 마무리, 반복 호출 안전). 단독 실행 기본값은 config 값(4x2)을 따른다. AudioPlayer import 경로는 그대로.

## 9단계(voice_response) 기록
35. **[가정] 문서 미수령**: 목소리 반응하기 상담가 명세가 없어 프롬프트와 코드를 근거로 했다. 지표·문구·임계값은 모두 [가정].
36. **trial/분량**: 공통 trial = 화자 전환 사건(trial_index는 전환 순번, item_index = 문제 번호 1부터, block_index 1부터). 분량 2문제 x 1블록은 `PROBLEMS_PER_BLOCK`/`BLOCKS_PER_SESSION`의 사본 2곳(activities config, ui session_worker)을 한 함수로 함께 덮어쓰고 stop/완료 때 복원. 폴더는 voice_reaction 그대로, 레지스트리 id는 voice_response(별칭 유지).
37. **[가정] allocation_score**: 공식 보류. 임시로 100 x 정반응 / (전환 사건 + 오경보). 오경보 = 전환이 아닌 발화(첫 발화 포함)의 키 입력 수. Late Correct는 분모에만 포함, 별도 비율로 표시, 난이도는 항상 null. 입력 중복 의심 세션은 null.
38. **입력 중복 기록**: 같은 문제·발화에서 같은 키가 VOICE_DUPLICATE_INPUT_MS(1ms) 이내에 두 번 기록되면 세션 단위로 플래그(settings_snapshot.duplicate_input_suspected, 품질 경고, trial.detail.duplicate_input, low_confidence). 상담가 화면은 정확도·반응시간·추가 입력을 "해석 불가(입력 중복 기록)"로 표시하며 저장된 값과 원자료 보기는 그대로 둔다. (참고: 현재 창 코드는 수신자 중복을 막고 있어 새 세션에서는 발생하지 않을 것으로 보이나, 과거 세션 대응용.)
39. **식별자 보충**: 활동 원본(presses.json 등)은 고치지 않고 result.json과 `meta.json`({session_id: {user_id, activity_id, day_session_id, source_session_dir, ...}})에 채움. 시각 필드(stimulus_*, response_*)는 문제 첫 발화 기준 상대값이라 detail에만 두고 공통 시각 필드는 null.
40. **voice_reaction 활동 코드 수정(추가형)**: 워커 `stop()`/`stop_requested`/읽기 속성/주입 인자(sessions_dir, audio_player, play_sound, beep), 문제 사이 대기를 stop 이벤트 대기로(정상 시 동일); 창 `integrated`·`sessions_dir`·`worker_kwargs`, `activity_completed`/`aborted` 시그널, `stop_session()`(앱 전역 키 필터 제거 + 워커 중단, 멱등), 닫힘 시 필터 제거는 한 번만. 통합 모드는 완료 콜백을 워커 스레드가 아니라 큐잉된 시그널로 받는다.
41. **점 지도 재사용**: 상담가 문항 상세는 `reports/view_session.ProblemPanel`을 그대로 import해 쓴다(개발자용 뷰어 코드는 수정하지 않음). 입력이 없는 발화의 위치는 발화 길이 + GAP_MS 누적 추정.
42. **한계 문구**: 6개 모두 가드 통과 문구. "진단이 아님" 계열은 recall/cheonggi와 같은 "참고용 지표이며 임상적 결론을 대신하지 않음"으로 치환.

## 10단계(결과 게이트 · 결과 공개 · "전체" 탭) 기록
43. **결과 게이트 범위(코드 수준)**: `core/integration/result_gate.py`가 하루 세션 시작(`_on_preference_confirmed`)에 대기 세션을 `data/<user>/plans/result_gate.json`에 남기고, 참여 평가 저장(`save_participation_rating`) 뒤에만 `release()`가 지운다(다른 세션 id로는 안 풀림, 저장이 예외로 실패하면 잠긴 채 유지). `ui/daily_flow/gated_stack.py`의 `GatedStack`이 결과·홈·내 기록으로의 `setCurrentWidget/setCurrentIndex`를 잠긴 동안 거부하고, 하단 내비게이션 핸들러, `HomeScreen.refresh`/`MyRecordsScreen.refresh`/`ResultRevealScreen.set_*`도 잠겨 있으면 점수·추이·카드를 그리지 않는다(직접 호출 포함, 테스트 `tests/test_result_gate_and_reveal.py`).
44. **[가정] 잠금 유지 정책**: 참여 평가를 저장하지 않고 앱을 닫으면 잠금이 파일로 남아, 다음 접속에서도 새 세션의 평가를 저장할 때까지 홈·내 기록(과거 기록 포함)이 잠긴다. 잠금은 "대기 세션 1개" 모델이라 과거 날의 미평가 세션 결과만 따로 가리지는 못하고, 홈/내 기록 전체를 잠근다. 과거 기록을 항상 열어 두는 쪽을 원하면 홈/내 기록 잠금을 오늘 세션이 진행 중일 때로 한정할 수 있다(확인 요청).
45. **결과 공개 방식 변경**: 결과 화면이 활동별 카드를 한 장씩 차례로 보여 준다(이전: 한 화면에 줄바꿈 목록). 카드 = 활동 이름 + 정수 %(점수가 없으면 "완료"). `result_panel()`이 있는 활동(recall_answer 정답 표, cheonggi_baekgi trial 표, voice_response 전환 표)은 활동이 끝나 stop()되기 전에 패널을 확보해 두었다가 자기 카드에서 함께 보여 준다. 종합 점수 필드와 `ResultRevealScreen.set_result`(오늘의 결과: N점)는 제거. 기존 테스트 `test_full_flow_...`의 결과 단정을 차례 공개에 맞게 바꿨다.
46. **"전체" 탭(최소 구현)**: 상담가 탭 맨 앞(항상 열림, 데이터 없는 사용자도). 한 화면에 (1) 주기 활동 구성과 완료 분량(블록), (2) planner 배분표(하한선 소수/일수, 계획된 날, 완료한 날, 남은 하한선), (3) 선호 선택 기록, (4) 기분·참여 자기보고 요약(interpretation_guard 통과 문구만, 자유 의견 원문은 표시하지 않고 건수만), (5) 활동별 데이터 품질 요약. 점수·정확도·순위·합계 열을 만들지 않는다. 세션 선택기와 11개 화면 사이드바는 이 탭에서 비활성. [가정] 주기 구성의 "완료"는 그 날짜의 활동 result.json 상태를 읽어 판단한다.
47. **이번 단계에서 하지 않은 것**: recall_answer 상담가 정정 입력, 리포트 인쇄 버튼. 활동 코드는 수정하지 않았다.

## 결과 게이트 잠금 변경 · 테스트 모드 기록
48. **결과 게이트 잠금 범위 변경(44번 대체)**: 결과 공개 화면은 대기 중인 세션이 있는 동안(진행 중이거나 평가 대기) 열리지 않는다. 과거 날짜 기록(홈, 내 기록, 상담가 "전체" 탭)은 항상 열려 있고, 대기 세션의 날짜 자료만 가린다(`ResultGate.pending_date`). 대기 상태 파일(`plans/result_gate.json`)은 {pending_session_id, pending_date, phase(in_progress/awaiting_rating)}를 저장해 재시작 후에도 유지한다. 모든 활동이 끝나면 phase가 awaiting_rating이 되고, 이때(또는 이전 세션이 남아 있을 때) 홈에 미평가 안내가 보인다. 새 세션을 시작하면 대기 세션이 새 세션으로 바뀐다. 상담가 "전체" 탭은 상담가용 화면이므로 이 가림의 대상이 아니다.
49. **테스트 모드**: `--test-mode` 또는 `AUDHAT_TEST_MODE=1`로만 켠다. 모든 기록(결과 사본, 활동 원본 세션, planner·선호, 기분·참여, 하루 요약)을 `data/test_mode/` 아래에 저장하고 게이트 호출을 건너뛴다. `result.json`에 test_mode/partial/completed_trials가 들어가고(저장소 한 곳에서 채움), 끝까지 못 한 기록은 status가 aborted다. 일반 모드의 `ReportRepository`는 test_mode 기록을 조회하지 않아 상담가 리포트·전체 탭·추이·내보내기에서 빠진다. 테스트 모드 상담가 화면은 "(테스트·부분)"/"(테스트)" 라벨을 붙인다. [가정] 홈/내 기록은 일반 데이터를 읽기만 한다.
