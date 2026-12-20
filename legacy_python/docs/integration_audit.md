# 통합 선행 감사 (1단계, 코드 수정 없음)

작성 기준: 2026-10-08, 브랜치 `cheonggi-baekgi`. 환경은 프롬프트 3절과 일치 확인(Windows 10 10.0.19045, Python 3.13.3, PyQt5 5.15.11, edge-tts 7.2.8).
**docs/ 폴더는 없었다.** 프롬프트가 읽으라고 한 문서(통합 설계서 v1.1, 지시키 누르기 결정 시트 v1.5, 상담가 레포트 명세, 기획서 등)를 하나도 볼 수 없어, 이 감사는 프롬프트 본문과 현재 코드만 근거로 했다.

## 0. 요약 표

| 항목 | dictation | recall_answer | cheonggi_baekgi | voice_response(코드명 voice_reaction) |
|---|---|---|---|---|
| 창 형태 | QWidget (`ui/dictation_user_window.py`) | QWidget (`ui/recall_answer/recall_answer_window.py`) | QWidget (`ui/cheonggi_baekgi/cheonggi_baekgi_window.py`) | QWidget (`ui/voice_reaction/voice_reaction_window.py`) |
| 종료 알림 | 생성자 콜백 `on_session_completed(trials)` + 워커 시그널 `session_completed` | 시그널 `activity_completed(list)`만. **콜백 없음** | 생성자 콜백 `on_session_completed(records)` + 시그널 `activity_completed` | 생성자 콜백 `on_session_completed(events)` + 워커 시그널 |
| 통합 모드 스위치 | **있음**(콜백 주입 시 자체 COMPLETE 화면 생략). 자체 기분 체크는 원래 없음 | **없음**(자체 기분 체크·결과 화면·종료 음성이 항상 동작) | **있음**(콜백이면 기분 체크·결과 생략, 종료 음성도 생략) | **있음**(콜백이면 종료 음성·기분 체크 생략). 결과 뷰어는 별도 프로세스(활동 밖) |
| abort 알림 | 없음 | 워커 `failed(str)`는 화면 에러만 | 컨트롤러 `session_ended("interrupted")`는 창 내부 처리뿐 | 없음 |
| stop() | **없음**(워커에 stop 없음, 창 closeEvent가 `QMessageBox` 모달 확인을 띄움) | 워커 `stop()` 있음, 창 closeEvent에서 stop+wait(1000) | 컨트롤러 `interrupt()` + closeEvent. 창에는 stop()이 없고 두 번 불러도 안전(상태 가드) | **없음**(워커 stop 없음. closeEvent는 전역 이벤트 필터만 제거, 워커는 계속 돌 수 있음) |

## 1. dictation (받아 말하기)

- **창/종료 알림**: `DictationUserWindow(tts, stt, user_id, session_id, block_count, on_session_completed)`. 콜백은 워커 `session_completed` 뒤에 호출된다. `DailyFlowController`가 이미 이 방식으로 쓰고 있다.
- **서비스**: TTS·STT는 주입받는다. 마이크는 `activities/dictation/pipeline.py`가 `sounddevice`로 직접 열고 `stt.start_stream/feed_chunk/end_stream`을 호출한다(trial 단위로 열고 닫음). 신호음은 `winsound.Beep`.
- **정리/stop()**: 워커(QThread)에 stop이 없다. 중간 종료 수단은 창을 닫는 것뿐이고 `closeEvent`가 **모달 `QMessageBox`**를 띄운다(프롬프트 3절 "활동 중 모달 금지"와 충돌). 활동 도중 마이크 스트림이 열려 있으면 정리 보장이 없다.
- **분량**: `activities/dictation/config.BATCH_SIZE = 5`. 워커(`ui/dictation_session_worker.py`)와 상담가 개요(`ui/counselor/screen_session_overview.py`)가 **모듈 import 시점에 값을 복사**해 쓴다. 창은 `block_count`로 문장 목록을 `block_count × BATCH_SIZE`개로 자른다. 6-1처럼 config로 덮어쓰려면 `activities.dictation.config`뿐 아니라 이 import 사본들도 같이 바꿔야 한다(어댑터에서 가능하지만 최소 수정이 필요할 수 있음). 문제은행은 20문장(요구 6문장 충족).
- **기록**: `data/sessions/<session_id>.json`(trial 목록), `<session_id>_summary.json`. `TrialRecord`에 userid/session_id는 있으나 `activity_id`, `day_session_id`는 없다(기존 기록은 dictation으로 간주 가능). 기분 체크는 DailyFlow가 저장.
- **점수**: 단어 정렬(Damerau-Levenshtein), 의미유사 0~3 상담가 판정(`sentence_meaning_score`). allocation_score(D9)에 필요한 "정반응 단어 수 ÷ 원문 단어 수"가 trial 필드에서 계산 가능한지는 3단계에서 확인.
- **하드코딩 문구**: `ui/dictation_screens.py`(시작하기, 블록을 마쳤어요 등), `ui/dictation_session_worker.py`(`BLOCK_ENCOURAGEMENT_TEMPLATES`, 안내 음성), `ui/daily_flow/*`(기분·전환 문구).
- **전용 색**: `ui/design_tokens.py`의 공통 토큰, 상담가 쪽 `ui/counselor_design_tokens.py`.
- **코드 의존**: 다른 활동이 이 활동 모듈을 import한다: `BLOCK_ENCOURAGEMENT_TEMPLATES`(3개 활동), `BlockCheckpointScreen`(cheonggi), `activities.dictation.pipeline`의 신호음 상수(voice_reaction), `activities.dictation.phonetic`(recall).

## 2. recall_answer (기억하고 답변하기)

- **창/종료 알림**: `RecallAnswerWindow(user_id, session_id, dayindex, tts, ...)`. 종료는 시그널 `activity_completed(list[TrialRecord])`이고 **통합 모드 스위치(콜백/integrated)가 없다.** 활동이 끝나면 자체 기분 묻기(`MoodCheckScreen`) → 자체 결과 화면(정답 공개) 순서로 항상 진행하고, 완료 음성은 워커 쪽에서 재생한다. D13에 따라 최소 수정이 필요하다(선택 인자 추가, 기본 동작 유지).
- **서비스**: TTS 주입(기본값 `Pyttsx3TTS`). 신호음은 `winsound.Beep`(스레드). 마이크·STT 없음. 입력은 `AnswerInput(QLineEdit)`.
- **정리/stop()**: `RecallAnswerSessionWorker.stop()`이 있고 이벤트로 대기 루프를 깨운다. 창 closeEvent가 stop+wait(1000)을 호출한다. 활동 단위 `stop()`(여러 번 호출 안전, `stopped` 시그널)은 어댑터가 감싸면 된다. 중단 시 현재 trial은 `invalid`(interrupted)로 저장된다.
- **분량**: `activities/recall_answer/config.py`의 `BLOCKS_PER_SESSION=2`, `QUESTIONS_PER_BLOCK=2`(고정, 문제은행 검증기와 워커가 "이야기당 정확히 2문항"을 요구), `BANK_STORY_COUNT=5`. `BLOCKS_PER_SESSION`은 어댑터에서 덮어쓸 수 있으나 import 사본이 있다(`ui.recall_answer.session_worker`, `recall_answer_window`).
- **기록**: `data/recall_answer/sessions/<session_id>.{json,jsonl,csv}`. `TrialRecord`에 userid, sessionid, dayindex, activityid, `scoring_version`, `config_snapshot_id`가 있다(`day_session_id` 없음). 상담가 정정 저장소(D15)는 없다.
- **점수**: trial별 score(1.0/0.5/0)와 status/error_type이 이미 계산됨. allocation_score(D9)는 합/문항 수×100으로 바로 계산 가능.
- **하드코딩 문구**: `activities/recall_answer/tts_audio_sequence.py`(안내·다음 질문 음성), `ui/recall_answer/screens.py`(시작·결과 화면 라벨).
- **코드 의존**: `ui.dictation_session_worker.BLOCK_ENCOURAGEMENT_TEMPLATES`, `activities.dictation.phonetic.levenshtein_distance`(어댑터 `spelling_adapter.py` 경유), `core.daily.*`(기분 저장).

## 3. cheonggi_baekgi (지시키 누르기)

- **창/종료 알림**: `CheonggiBaekgiWindow(tts, user_id, session_id, dayindex, on_session_completed, ...)`. 콜백 모드에서 기분 체크를 부르지 않고 `session_complete`에서 세션을 finalize한 뒤 콜백에 records를 넘긴다. 콜백이 없으면 완료 음성 → 기분 체크 → 결과(S9) 순이다. 결과 표는 `ResultScreen`으로 분리돼 있어 `result_panel()`로 노출 가능하다.
- **서비스**: TTS 주입(안내 음성·칭찬). 문항 음원은 사전 생성 wav를 `ItemPlayback` → `activities.voice_reaction.audio_player.AudioPlayer`(sounddevice)로 재생한다(자체 생성). 키 입력은 `KeyCaptureWidget`(scan code, IME 비활성화, auto-repeat 무시). 마이크 없음.
- **정리/stop()**: 컨트롤러 `interrupt()`는 상태 가드로 여러 번 불러도 안전하고 closeEvent가 호출한다. 재생 스레드는 daemon이라 종료를 막지는 않지만, 재생 중인 음원을 중단하는 수단은 없다(`AudioPlayer.play`는 끝까지 블로킹, 수정 금지 모듈). stop()이 끝났음을 알리는 `stopped` 시그널은 없다.
- **분량**: `activities/cheonggi_baekgi/config.py`의 `BLOCKS=2`, `TRIALS_PER_BLOCK=3`, `PRACTICE_TRIALS=2`. 프롬프트의 4×2(블록당 4문항)와 **다르다**. `BLOCK_COMPOSITION`은 현재 3문제 구성으로 하드코딩돼 있고 합계가 `TRIALS_PER_BLOCK`과 같아야 검증을 통과한다. 6-1 규칙 4(블록당 긍정/부정 반반)로 일반화가 필요하다(내가 만든 코드라 수정 가능, 보고 대상). 문항 음원은 층화 부분집합 152개만 생성돼 있다.
- **기록**: `data/cheonggi_baekgi/sessions/<session_id>.{json,jsonl,csv}`. `TrialRecord`에 userid, sessionid, dayindex, activityid, scoring_version, config_snapshot_id. 세션 JSON에 `aggregate`(aggregate_session)와 `output_device`, `output_bluetooth_guess`. `day_session_id`는 없다.
- **점수/시계**: trial_accuracy, instruction_correct, labels 등 계산 완료. 시계는 `time.perf_counter_ns` 기반(AudioPlayer와 동일).
- **하드코딩 문구**: `activities/cheonggi_baekgi/texts.json`(별도 파일), 칭찬은 dictation 템플릿.
- **코드 의존**: voice_reaction `AudioPlayer`, `tts_prerender._find_ffmpeg`, dictation의 `BLOCK_ENCOURAGEMENT_TEMPLATES`·`BlockCheckpointScreen`, `core.daily`(기분 저장).

## 4. voice_response (목소리 반응하기, 코드/폴더명은 voice_reaction)

- **창/종료 알림**: `VoiceReactionWindow(tts, stt, user_id, session_id, block_count, on_session_completed)`. 콜백 모드에서 자체 종료 음성·기분 체크를 건너뛴다. 결과 뷰어(`reports/view_session.py`)는 활동 밖 별도 프로세스(활동 종료 화면의 버튼으로만 실행).
- **서비스**: TTS 주입(칭찬·종료 음성). 안내·cue 음성은 `playsound`로 mp3 재생(자체), 발화 재생은 `AudioPlayer`(자체 생성). 키 입력은 **`QApplication.installEventFilter`(앱 전역)**이고 `closeEvent`에서만 제거한다. 활동 위젯이 닫히지 않은 채 다른 활동이 시작되면 이 필터가 남아 키를 가로챌 수 있다.
- **정리/stop()**: 워커에 stop이 없다. cue 단계는 `threading.Event.wait()`로 무한 대기한다. 창 closeEvent는 워커를 멈추지 않는다 → D13/stop() 계약을 맞추려면 활동 내부 수정(워커에 stop 플래그와 이벤트 깨우기)이 필요하다.
- **분량**: `activities/voice_reaction/config.py`의 `PROBLEMS_PER_BLOCK=2`, `BLOCKS_PER_SESSION=1` (6-1 값과 이미 일치). `SCRIPT_IDS`는 2개(`proto_001`, `proto_002`)라 문제 수가 늘면 스크립트가 부족하다. 워커가 상수를 import 사본으로 쓴다(`ui.voice_reaction.session_worker`).
- **기록**: `data/voice_reaction/sessions/<session_id>/{presses,utterance_events,problems}.json`(폴더 단위). **userid·activity_id·dayindex가 기록에 없다**(`user_id`는 워커 인자로만 전달). 어댑터가 result.json에 보충해야 한다. 입력 중복 기록(1회 입력이 여러 번 기록되던 수정 전 세션)이 일부 디렉터리에 남아 있다(D11).
- **점수**: 전환 사건별 Correct/Late/Out_of_window/Miss 분류와 추가 오류는 계산 완료. 공식 점수는 보류(`allocation_score` basis="provisional").
- **하드코딩 문구**: `config.py`의 `GUIDE_TEXT`, `CUE_TEXT`, 칭찬은 dictation 템플릿.
- **전용 색/범례**: `reports/view_session.py`(PyQt 도트 맵 뷰어).
- **코드 의존**: dictation 신호음 상수·칭찬 템플릿, `tts_prerender`, `ui.dictation_session_worker`.

## 5. DailyFlow / 레지스트리 / 상담가 현황

- `core/daily/activity_registry.py`: `ActivityDescriptor(activity_id, display_name, create_window)` 목록에 **dictation 하나만** 등록돼 있다. `create_window(user_id, session_id, block_count, tts, stt, on_session_completed)` 시그니처는 dictation 전용이다. 프롬프트의 `ActivityManifest/ActivityRunner/ReportAdapter`와 서비스 컨테이너는 **존재하지 않는다**.
- `ui/daily_flow/daily_flow_controller.py`: `SimplePersonalizationStub`(가장 약한 활동 1개 중심)이 계획을 만든다. 화면은 login/today_plan/mood_check/transition/participation_rating/result_reveal/home/my_records가 있어 재사용 가능. planner(D8), 선호 선택, `stop()` 완료 확인, 참여 평가 게이트는 없다.
- `ui/counselor/`: 11개 화면이 모두 **dictation 데이터를 직접 import**한다(`activities.dictation.*`, `data/sessions`). 활동 탭/ReportAdapter 구조는 없다. 사이드바 화면 개수는 유지해야 한다.
- 디자인 토큰·기분 체크·참여 평가 화면은 이미 존재한다.

## 6. 프롬프트와 충돌하는 지점 (상세는 `docs/integration_conflicts.md`)

1. docs/ 문서가 없다.
2. activity_id: 프롬프트 `voice_response` vs 코드 `voice_reaction`(폴더, 기록에 activity_id 없음).
3. recall_answer "1/2" 해석이 6-1과 7-2에서 서로 다르다(질문 1개/블록 vs 이야기 1 + 질문 2).
4. cheonggi_baekgi 4×2 vs 현재 3×2, 블록 구성 하드코딩.
5. dictation·voice_reaction에 stop()이 없고(dictation은 모달 확인창), voice_reaction은 전역 키 필터가 남는다.
6. recall_answer에 통합 모드 스위치가 없다.
7. 분량 상수가 import 사본으로 여러 곳에 퍼져 있다(dictation BATCH_SIZE, 그리고 recall/voice_reaction/cheonggi도 같은 패턴).
8. voice_reaction 기록에 user/activity/day 식별자가 없다.
9. 상담가 화면이 dictation 직결이고, planner/레지스트리/계약 타입이 없다(2~6단계 작업량).

## 7. "공개 동작을 바꿔야만 하는" 변경 여부

없다. 필요한 수정은 모두 **추가형**이다(선택 인자, 새 메서드, 시그널). 다만 기존 활동 코드를 건드리게 되는 지점이 있어 해당 단계에서 사전 보고하겠다: (a) dictation 워커/창에 stop 경로, (b) voice_reaction 워커 stop과 전역 필터 해제, (c) recall_answer 통합 모드 스위치, (d) 각 활동의 분량 상수 덮어쓰기(어댑터에서 import 사본을 함께 패치하는 방식을 우선).

## 8. 문서 대조

대조 문서 8개 중 **2개를 받아 완료**했고(`docs/activities/dictation_spec.md`, `docs/counselor_ui_spec.md`, 다운로드의 1번·4번 기획서를 복사), 나머지 6개는 아직 `docs/`에 없다. 6단계(상담가 화면)와 7~9단계(어댑터) 전에 나머지를 받아 이 절을 이어서 채운다. 코드는 수정하지 않았다(대조 자체는 읽기만).

| 문서 | 상태 |
|---|---|
| dictation_spec (1번 기획서) | 대조 완료 (아래 8-1) |
| counselor_ui_spec (4번 기획서) | 대조 완료 (아래 8-2) |
| integration_design_v1.1 | **대기** — 공통 trial 스키마(2-4)는 사용자가 붙여넣은 정의로 구현함. 문서 대조 필요 |
| cheonggi_baekgi_decision_sheet_v1.5 | **대기** (8단계 전) |
| voice_response_counselor_report_spec | **대기** (9단계 전). 참고용 docx(목소리 반응하기 평가설계서)는 대체가 아님 |
| recall_answer_master_prompt | **대기** (7단계 전). 이 세션에 붙여넣은 마스터 프롬프트 본문은 있음 |
| personalization_rules | **대기** — planner 개인화 기본 전략(첫 주기 대비 변화량 + 0.6/0.4 + 순위 문턱)은 [가정]으로 구현 |
| principles | **대기** |

### 8-1. dictation: 문서(1번 기획서)와 코드

문서와 코드가 다른 점
1. **종료 음성 문구**: 문서 11절은 "받아 말하기를 마쳤습니다. 수고하셨습니다."인데, 기존 DailyFlow 코드는 "받아 말하기 활동을 마쳤습니다..."로 고정돼 있었다. → 4단계에서 문구 카탈로그(조사 자동 선택)로 문서대로 맞췄다.
2. **블록 크기**: 문서 6절은 기본 5문항(`BATCH_SIZE`), 데모 3. 통합 분량은 2×3. → 활동 코드의 `BATCH_SIZE=5`와 단독 실행 기본값은 그대로 두고 어댑터가 `batch_size` 선택 인자로 넘긴다(테스트로 단독 실행 기본값 불변 확인).
3. **저장 스키마**: 문서 8절의 문항 단위 JSON에는 `activity_id`, `day_session_id`가 없다. → 공통 스키마 사본에서 보충하고 원본(`data/sessions/*.json`)은 그대로 둔다. 코드의 `WordLevelError.word_position_time_ratio`는 문서 8절 예시에 없는 보조 필드(문서 5-2의 "시간 비율은 보조 지표"와 일치)다.

문서가 요구하는데 코드에 없는 것
1. **confidence 기반 신뢰도 관리(문서 3-4)**: Qwen은 confidence를 주지 않아 `low_confidence`가 항상 false다(문서 10-1이 알려진 한계로 인정). → 통합 품질은 `low_confidence_trials=None`("미지원")로 표시하도록 어댑터에 반영했고, 상담가 화면의 "신뢰도 낮음 건수 0" 표시는 6단계에서 "미지원"으로 바꿔야 한다.
2. **실기기 통합 테스트(문서 10-2)**: 여전히 미완료. 새로 추가한 `stop()`(듣기 중단, 마이크 스트림 해제)도 모의 테스트만 있다. 실기기 확인 필요.
3. 영역 점수(문서 7절 "청각 기억 / 청각 지속적 주의력 점수화")와 통합의 allocation_score(D9 word_match_rate)는 별개다. D9 값은 문서에 없는 통합 요구라 새로 만들었다(의미유사 등급 미사용).

### 8-2. 상담가 화면: 문서(4번 기획서)와 코드

문서와 코드가 다른 점
1. **사이드바 이름**: 문서와 코드는 일치("원문 보기", "청각 기억 세부"). 통합 프롬프트 D4는 "원자료 보기", "세부 분석"으로 바꾸라고 한다 → 프롬프트 우선(6단계, 이름은 한 곳의 상수로).
2. **활동 탭**: 문서·코드 모두 5개 pill(받아 말하기/목소리 반응하기/기억하고 답변하기/노래 속 단어 찾기/청기 백기)이고 받아 말하기만 활성인데, 코드는 `is_active = label == "받아 말하기"`로 **하드코딩**돼 있고 표기가 "청기 백기"(띄어쓰기)다. 프롬프트 D1은 "지시키 누르기"이고 탭은 4개 + song_word(준비 중) → 레지스트리 바인딩으로 교체(6단계).
3. **리포트 저장/인쇄**: 문서는 "리포트 저장/인쇄" 버튼, 코드는 "리포트 저장 (PDF)"만 있고 인쇄가 없다.
4. **개요의 블록 수**: 문서 3-1은 batch_size/전체 블록 수를 표시하는데, 코드는 `BATCH_SIZE` 상수와 `compute_total_blocks`로 **계산**한다(`screen_session_overview.py:51`). 분량 config가 바뀌면 지난 세션이 틀리게 보인다 → 기록된 planned/completed 블록 수를 쓰도록 변경(6단계).
5. **자기보고 연동**: 문서 5절은 이번 범위에서 제외인데, 프롬프트는 "전체" 탭에 기분·참여 요약(가드 규칙 적용)을 넣으라고 한다 → 프롬프트 우선.

문서가 요구하는데 코드에 없는 것(= 6단계 작업)
1. 활동별 ReportAdapter 구조(문서 3층 구조는 dictation 기준으로만 구현). 문항 목록 열(난이도/누락/추가/발음유사/…)은 dictation 전용이라 활동 선언 열로 바꿔야 한다.
2. 데이터 품질 화면의 confidence "미지원" 안내(위 8-1과 연결).
3. "세션 간 비교 (준비 중)"는 문서대로 비활성으로 이미 구현돼 있다. 노트 저장 경로(`notes/{user_id}/{session_id}.json`)와 해석 문구 가드(`report/interpretation_guard.py`, 금지어 블랙리스트 + 고정 면책 문구)는 문서와 일치한다.

### 8-3. 새 문서 3종 (통합 설계서 v1.1, 지시키 누르기 결정 시트 v1.5, 목소리 반응하기 상담가 레포트 명세)

**상태: 이 세션에서 `docs/`를 다시 확인했으나 위 3개 문서가 없었다**(`docs/`에는 이 감사, conflicts, progress, manual_check, change_log, counselor_ui_spec, activities/dictation_spec.md만 있음. 홈·다운로드·OneDrive 전체에서 같은 이름의 파일도 찾지 못함). 8단계 시작 전 대조를 요청받았지만 읽을 문서가 없어 **문서 대조는 수행하지 못했다**. 대신:
- 8단계(cheonggi_baekgi)는 통합 프롬프트 7-3절(결정 시트 5·16·17장을 요약한 부분)과 앞서 받은 지시키 누르기 SPEC(v1.1 A~D)·기존 코드를 근거로, 9단계(voice_response)는 통합 프롬프트 7-4절과 현재 코드를 근거로 진행했다.
- 문서 없이 내가 정한 값(한계 문구 6개, 템플릿 문구, 오경보 정의, 세부 분석 패널 구성 등)은 모두 integration_conflicts.md에 [가정]으로 기록했다. 문서를 넣어 주면 그 항목들을 대조하고 다르면 보수적인 쪽(경고가 많은 쪽, 값을 만들지 않는 쪽)으로 맞춘다.
- 참고용 docx(목소리 반응하기 기획·평가설계서)는 대체 문서가 아니므로 대조 근거로 쓰지 않았다.
