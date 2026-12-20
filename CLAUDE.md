# AUDHAT Web 작업 기준

AUDHAT은 청각적 주의력을 여러 활동으로 재는 브라우저 앱이다. 화면은 한국어이며, 앱(`src/`, Vite + 순수 JavaScript)과 서버(`server/`, Node + Fastify + 내장 SQLite)로 이루어진다.
이 파일은 사람 기여자와 Claude Code가 함께 읽는 **프로젝트 규칙**이다. 개인 작업 방식은 저장소에 올리지 않는 `CLAUDE.local.md`에 있다.
새로운 공개 규칙이 생기면 이 파일도 함께 고친다.

## 1. 저장소 경계 규칙
- **기록을 저장하고 읽는 코드는 `src/storage/` 한 모듈에만 둔다.** 활동, 화면, 채점(`src/scoring_v3/` 포함)은 IndexedDB·localStorage·fetch 같은 저장·네트워크 API를 직접 쓰지 않고 이 모듈의 함수(`saveRecord` / `getRecords` / `listRecords`)로만 저장하고 읽는다. 채점 함수는 원자료를 인자로 받는 순수 함수로 두고, 읽는 일은 부르는 쪽이 한다. 저장 위치를 바꿀 때 이 모듈만 고치면 되게 하려는 규칙이다.
- 네트워크(`fetch`)는 `src/storage/serverApi.js`에만, `localStorage`는 업로드 큐 목록(`src/storage/uploadQueue.js`)에만 쓴다(`tests/storage/boundary.test.js`가 검사).
- 외부 CDN과 외부 API를 쓰지 않는다. 데이터는 자체 서버로만 올라간다.
- 사용자 기록, 계정, 서버 데이터베이스(`server/data/`, `*.sqlite`), 개인 작업 파일은 git에 올리지 않는다(`.gitignore`).
- 연구 자료에는 불변 계정 코드(A-/E-/C-/CG-0001)만 쓴다. **로그인 아이디는 기록·내보내기·감사에 넣지 않는다.** 음성은 녹음·저장하지 않는다.
- 가중치 같은 확정되지 않은 숫자를 코드나 config에 지어 넣지 않는다(예시 값은 "예시"로 표시된 프리셋 안에서만, §5).
- `legacy_python/`은 웹으로 옮기기 전의 Python 앱이다. 비교 테스트와 음원 복사 도구가 **읽기 전용**으로 쓴다. 수정하지 않는다. `tests/fixtures/python_*_baseline.json`은 그 Python에서 `tools/py/` 스크립트로 만든 기준값이라 손으로 고치지 않는다. 옛 단계별 보고서는 `legacy_python/docs/`에 있다.

## 2. 원칙
- **핵심 원칙: 시행(trial) 단위 원자료를 모든 활동에서 기록한다.** 자극 시각, 반응 시각, 누른 키, 정답, 오류 유형, 난이도 레벨, 연습 여부, 내용/템플릿 ID. 원자료를 제공하고 해석을 과하게 하지 않는다. 원자료가 있으면 채점 규칙을 나중에 바꿔 옛 기록을 다시 채점할 수 있다.
- 하지 않는 것: ADHD 진단, 장애 확정, 치료 효과의 임상적 입증. 화면·리포트 문구에 "판정" 같은 단어를 쓰지 않는다. 금지어 검사(`tools/checkForbiddenWords.mjs`, 이 파일도 검사 대상)와 가드 테스트가 있다.
- 새 설정 값은 코드에 흩뿌리지 않고 `src/config/`에 둔다(목록과 읽는 곳은 `src/config/configIndex.js`). 확정 전 값은 `[TBD]`/`[가정]`으로 표시한다.
- 반응시간(평균, 중앙값, SD)은 모든 활동에서 원자료 지표로 기록한다.

## 3. 활동과 이름
- 활동 8개: 지시키 누르기(`instruction_key`), 청기백기(`cheongbaek_flags`), 모양 방향 바꾸기(`shape_direction_switch`), 목소리 반응하기(`voice_reaction`), 노래 속 단어 찾기(`song_word`), 받아 말하기(`dictation`), 기억하고 답변하기(`recall_answer`), 소음 속 듣기(`listening_in_noise`). 자세한 사실은 `docs/activity_specs.md`.
- **"지시키 누르기"와 "청기백기"는 서로 다른 활동이다.** ID, 파일명, config 키, 기록 유형, 음원 폴더를 섞지 않는다. 지시키 누르기의 음원 폴더만 옛 이름 `cheonggi_baekgi`를 그대로 쓰고(`src/stimuli/provider.js`의 `AUDIO_FOLDERS`), 이 문자열을 청기백기에 쓰지 않는다.
- 사람이 보거나 듣는 곳(UI, 안내문, 안내 음원, 결과, 리포트, 상담가, 내보내기)의 활동 이름은 위 한국어 이름을 쓴다.
- 반응 창은 활동별 config로 정한다. 창의 끝은 `다음 자극 시작 − 마진(기본 200ms)`을 넘지 않는다.

## 4. 청각 요소 체계
청각적 주의력 아래 **MAIN 5개 + 보조 요소 1개**를 쓴다. 이름은 UI·리포트·상담가·config 라벨 어디서나 아래 한국어를 쓴다.
- MAIN: 청각적 선택적 주의력 / 청각적 지속적 주의력 / 청각적 전환 주의력 / 청각 기반 억제력 / 청각적 작업기억력
  - 청각 기반 억제력 = 범주 "주의 통제". 청각 자극·지시에 대한 키 반응을 보류하는 능력(소리를 억누르는 것이 아니다).
  - 청각적 작업기억력 = 범주 "주의 속 정보 유지". 범주는 요소의 설명 속성이며 상담가 화면에서 작은 캡션/툴팁으로 보인다. 표시 이름은 항상 요소 이름 그대로다.
- 보조 요소: 정보처리속도. 어느 한 MAIN 요소에도 속하지 않고 모든 활동을 가로지른다. 화면에서 MAIN과 시각적으로 구분해 보인다.
- 지표 수준 라벨(요소가 아니며 점수가 없다): 음운 루프 / 일화적 완충기 / 중앙집행기. 청각적 작업기억력과 관련된 지표·오류 유형에 붙이는 선택 라벨이다(config, 지금은 비어 있음). 지우지 않는다. 별도 점수를 계산하지 않는다.
- 정의 위치: `src/core/constructs/`(요소·지표·정규화)와 `src/config/constructs.json`.
- **가중치는 확정되지 않았다.** 어떤 활동이 어떤 요소에 "속하는지"는 코드가 정하지 않는다. 한 요소의 값이 정해지지 않았으면 점수 대신 **"가중치 미설정"** 을 보인다(0점 아님, 0으로 나누지 않음). 실제 값은 설계자(§5)만 넣는다. 0이 아닌 값은 테스트 fixture와 "예시"로 표시된 프리셋 안에서만 쓴다.

## 5. 설계자 모드
- 로그인한 설계자·관리자만 연다(참가자 모드가 아니다). 설계자가 가중치와 연결표를 입력하는 창: 활동 점수 가중치 / ①→② 계산값 / ②→지표 / ②→요소 / 활동–요소 연결 / 태그 기준값 / 개인화 배정 / 버전 기록 / 내보내기·가져오기 / 재채점 미리보기.
- **3상태 칸 규칙**: 빈칸(null) = 미정, `0` = 관계 없음, 숫자 = 값. 미정은 0이 아니다. 미정이 남으면 계산하지 않고 "가중치 미설정"으로 보인다. 활동 점수 표의 오류 태그 칸에서 0은 "감점 최대"(가중치가 클수록 감점이 줄어듦), 다른 표의 0은 "관계 없음", 빈칸은 항상 "미정".
- 점수는 항상 원자료에서 그때그때 계산한다(저장하지 않음). 계산 입구: 사용 중인 설계자 설정 → 설정이 없으면 기존 config. 순수 모델은 `src/designer/`, 로컬 저장은 `src/storage/designerStore.js`(IndexedDB `audhat-designer`, 버전 추가만 가능, 사용 중 버전 지정 가능).
- 형식: JSON = 전체 문서(`schemaVersion`, `settingsVersion`, `savedAt`, `note`, `activityScoreWeights`, `calcValueMaps`, `indicatorMaps`, `elementMaps`, `activityElementLinks`, `tagThresholds` + 선택 키 `exampleCells`, `personalization`, `resultVisibility`, `report`). CSV = 표 하나(첫 칸 = 표 이름, 둘째 칸 = 행 속성, 나머지 = 열), 빈 칸 = 미정, `0` = 관계 없음. 자세한 계획은 `docs/designer-mode-plan.md`, 표와 값 목록은 `docs/designer_tables_inventory.md`.
- **재태깅**: 원칙은 "원자료만 저장, 규칙을 바꾸면 전부 다시 채점". 점수·계산값·지표·요소는 저장된 원자료(키 입력 시각, 소리 시각, 전사 글)에서 **다시 만든 태그**와 사용 중인 기준값으로 계산한다(`src/designer/retag.js`). 기록 당시 태그는 `data.units`에 남지만 감사용이며 점수에 쓰지 않는다. 원자료가 없는 기록은 기록 당시 태그를 그대로 쓰고 표시한다. 기준값은 두 종류: 판정 기준(저장된 기록에도 다시 적용: 판정 창 시작·끝, HIT 창, 중복 입력 무시 등)과 진행 설정(새 세션부터: 반응 창이 열려 있는 시간, 답변 제한 시간 등). 목록과 이유는 `docs/retagging-plan.md`.
- **시행 단위 비율·시간 값**(①→② 메뉴): `unit_ratio`(분자 조건 ∧ 분모 조건 시행 수 ÷ 분모 조건 시행 수, 조건 all/any/none, 분모 0이면 자료 부족, 분자⊂분모 검증)와 `time:mean|median|sd`(rt_ms)를 계산값 종류로 쓸 수 있다. 시간 값은 정보처리속도 요소에만, 비율과 섞지 않는다. 기존 가중평균 방식은 그대로다.
- **예시(starter) 표식**: 설계자 설정 문서의 선택 키 `exampleCells`(`{표 ID: {행: {열: true}}}`)가 숫자가 든 칸에 붙고, 칸을 고치면 사라진다. 화면에 "예시" 배지가 보이고, JSON·CSV(`0.5*`)로 내보내고 가져올 때 유지된다. 결과 카드·상담가 화면·재채점 미리보기는 예시값이 쓰였을 수 있을 때 "예시 가중치로 계산됨"을 보인다(보수적: 그 활동의 점수 관련 표에 표식이 하나라도 있으면).
- **프리셋**: `src/config/designerPreset.json`은 설계자 설정 문서와 같은 형식의 **예시 값 묶음**이다(`allExamples: true`, 모든 숫자가 "예시", 확정된 값이 아님). 점수 가중치, 연결표, 개인화 배정, 4개 정확도 계산값, 지표, 요소 연결, 날짜별 일정이 들어 있고 시간 기준값 18개는 미정이다.
  - 로그인 없이 쓰는 로컬 저장소 모드에서만, 설계자 설정이 하나도 없을 때 첫 실행에 버전 1로 심는다(`src/designer/seed.js`). **서버 로그인 모드에서는 심지 않는다**(서버에 설정 버전이 없으면 내장 config로 시작).
  - 개발용 시드(`npm run server:seed-dev`)가 전문가 E-0001(설계자 모드)의 사용 중 버전 1로 저장해 둔다. "예시값으로 되돌리기"(표별·전체)는 새 버전을 만들고 기록은 지우지 않는다.
  - 사람이 확정 값을 줄 때는 이 파일을 채우거나 같은 형식의 JSON/CSV를 가져오면 된다.
- **개별 설계**(설계자 모드의 둘째 탭, 첫째는 「공통 설계」): 설계자는 자기 참가자(사용자번호만; 이름은 설계자에게 공개되지 않음)별로 받을 활동을 골라 새 버전으로 저장하고 「사용 지정」으로 적용한다. 서버 표 `subject_plans`(덧붙이기만, 설계자만 쓰기, 설계자·관리자 읽기, 상담가 불가), 참가자는 로그인 때 `GET /my/plan`을 받아 배정의 **후보 풀을 줄이는 필터**로만 쓴다(`src/designer/individual.js`, 배정 엔진은 그대로, 선택이 없으면 지금과 같다, 스냅샷에 `planUsed`). 서버 로그인 모드에서만 쓸 수 있다. 같은 주 요소(연결표의 가장 큰 요소) 묶음의 난이도 규칙은 묶음 모두에 난이도가 있을 때만 적용한다.
- 설계자 설정 문서의 선택 키 두 개 더: `activityDifficulty`(활동별 1~5, 빈칸 = 미정; 「활동 난이도」 메뉴; 점수에는 쓰지 않음)와 `guardianVisibility`(보호자 열람 범위; 없으면 가장 좁음 = 날짜별 참여 여부만; 보호자 화면(`src/guardian/`)은 이 값을 아직 쓰지 않고 저장·표시·검증만).
- **개인화 배정**(`doc.personalization`, 순수 엔진 `src/designer/allocation.js`): 요소 점수가 낮은 순으로 5개 주요 요소(정보처리속도 제외)에 순위를 매기고 `rankRatios`(기본 6,5,4,3,3)를 목표 노출 비율로 삼아, 활동 노출(= 분 × 연결 가중치)의 누적 비율과 목표의 L1 거리가 가장 많이 줄어드는 활동을 하루 N개 고른다. λ(`activityScoreInfluence`)는 같은 요소를 맡은 활동 중 점수가 낮은 활동을 선호하게 한다(0 = 끔). 정확도(rate)형 요소 점수만 순위에 들어가고 ms형은 들어가지 않는다. 연결표·점수가 비었거나 시작 기간(`startupDays`)이면 순환(로테이션)으로 대신한다. 선택 결과의 스냅샷은 일일 기록(flow 기록)의 `data.allocation`에 저장된다.
  - `recomputePolicy` 기본은 `once`. `activityScoreWindowDays`(기본 7): 활동 점수와 누적 노출은 배정 날짜 직전 n일 기록만 쓴다. 순위용 요소 점수는 화면에 보이는 요소 점수와 같은 코드(`evaluateWithSettings` + `aggregateOverTime`)로 만든다.
  - 최소 노출: `minExposure`(활동별, 기본 1, 0 = 보장 없음), `minExposureWindowDays`(기본 7), `minExposureMode` `reserve`(기본) | `end`. 스냅샷의 `chosen[].rule`과 `minExposure.filledSlots`에 기록된다. 정보처리속도 연결 칸은 참고용이라 행 합계·"연결표 완전" 검사에서 뺀다.
  - 활동–요소 연결 화면은 행 합계(주요 요소 5개 합 ≠ 1이면 경고), 요소별 합계, "활동 하나에만 연결된 요소"·"0.4 이상인 요소가 없는 활동" 경고를 보인다(저장은 막지 않는다).
  - **날짜별 일정**(`daySchedule`: `{ fromDay, toDay, mode: all|rotation|allocation, count, minutes, totalMinutes }`): `totalMinutes`가 있으면 활동당 목표 시간 = `totalMinutes × 60 ÷ 그날 활동 수`(가장 가까운 정수 초로 반올림)이고 시간 맞춤(`fitVolume`)의 `targetSeconds`로 쓰인다. 없으면 `minutes`(활동당 분, 기록용)만 있다. 날짜 번호는 첫 완료 기록일이 1일이다.
  - **내장 기본 일정**(`src/config/defaultDaySchedule.json`): 설계자 설정이 없거나, 개인화 값이 비었거나, 연결표가 불완전하면 1일차 = 활동 전부 + 하루 합계 25분(안내·연습을 줄이지 않음), 일정이 덮지 않는 날은 3개짜리 임시 목록(`src/config/dailyActivities.json`, `todaysActivities*.json`)을 쓴다. 가중치나 연결표 숫자는 들어 있지 않다. 개인화 값과 연결표가 완전하면 설계자 설정이 우선한다.
  - 훅: `src/modes/personalization.js`의 `createAllocatingPersonalization`(`src/main.js`에서 사용).

## 6. 서버와 로그인·저장·업로드
- **서버(`server/`)**: Node + Fastify + `node:sqlite`. 계정은 불변 코드로 식별하고(관리자 A- · 전문가 E- · 내담자 C- · 보호자 CG-; 옛 D-/S-/옛 상담가 C-는 거절), 로그인 아이디(소문자로 바꿔 저장)는 기록·내보내기·감사에 넣지 않는다. **계정 유형 4개**(`user_roles`에 계정당 한 줄, 바꿀 수 없음): 관리자(모드 admin) / **전문가**(모드 issuer·designer·counselor 묶음 = 화면의 「계정 발급」「설계자」「상담자」) / 내담자(client) / 보호자(caregiver, 내담자와 1:1, 내담자 코드를 만들 때 자동 생성, 이름·생년월일 없음). **한 요청은 한 모드로만 일한다**: 헤더 `X-Audhat-Mode`를 서버가 요청마다 DB의 계정 유형과 맞춰 보고(합집합 없음, 전문가는 헤더 필수), 모든 라우트가 허용 모드를 적는 **기본 거부**다(표: `tests/server/defaultDeny.test.js`). 역할은 세션에 담지 않는다. 관리자 = 전문가 코드 만들기·모든 계정의 코드 재발급·비밀번호 재설정·비활성화·추가 전문가 연결·담당 전문가 지정·백업(내담자는 만들지 않음). 전문가 issuer 모드 = 내담자(+보호자) 코드 만들기, **자기 내담자·그 보호자에 한해** 코드 재발급·비밀번호 재설정·비활성화(다른 전문가의 내담자는 건드릴 수 없음; 담당 전문가가 바뀌면 권한도 새 담당에게 넘어감). designer 모드 = 연구 설정과 자기 참가자 읽기(계정 관리 없음, 이름·생년월일 못 읽음). counselor 모드 = 현재 연결된 내담자 읽기와 메모·제외 표시. 마지막 관리자는 비활성화할 수 없다. 감사 기록 `audit_log.role`에 서버가 정한 행동 모드가 남는다. 관리자 계정은 화면이 아니라 명령(`npm run server:create-admin`)으로만 만든다. 옛 형식 코드가 든 DB는 마이그레이션이 한국어 메시지와 함께 열기를 거부한다(연습용 DB는 시드로 다시 만든다). 화면 문구: 계정 발급·관리자 계정 화면·내담자 가입 화면은 "내담자", 결과·연구 화면은 "참가자". 설정 적용 순서는 `src/designer/resolveSettings.js`(담당 전문가 사용 중 → SYSTEM 사용 중 → 내장 config). 문서: `docs/server-api.md`, `docs/server-policy.md`(열린 결정), `docs/server-phase-b-plan.md`, 배포 `docs/deploy.md`, 로컬 실행 `docs/run-locally.md`.
- **이름·생년월일과 상담 기록**: 내담자의 이름·생년월일은 내담자가 가입할 때 적고(다른 유형은 없음) 별도 표(`subject_profiles`)에 두며, **관리자·연결된 상담자 모드·자기 내담자(+연결)의 계정 발급 모드만** 읽는다(설계자 모드는 못 읽음; 로그·감사·CSV·내보내기·백업·오류 문구에 넣지 않음). 상담 기록(`consultations`, Today Memo)은 덧붙이기만 하는 표로, 연결된 상담가가 쓰고 관리자가 읽는다. 상담가 화면은 `src/counselor/consult/`(목록 Results → 참가자 Brief Report | 상세 기록 + Today Memo)이며 틀(`frame`)만 받는 독립 모듈이다.
- **로그인**: 앱은 서버 로그인으로 시작한다(`src/auth/sessionManager.js`가 사용자·저장소 전환·설정 저장소를 관리, 화면은 `src/auth/screens.js`, 계정 관리는 `src/accounts/screens.js`). 유형별 진입: 내담자 = 활동, 관리자 = 관리 화면(+ 테스트/시연/점검 버튼), 보호자 = 읽기 전용 화면(`src/guardian/`: 요약·날짜 선택·상세 > 세션 기록·추이만, 메모·제외 표시·결과·비교 없음). **보호자는 최종 결과만 본다**: 서버가 `GET /guardian/results` 한 곳으로만, 연결된 자기 내담자의 계산된 결과(점수·반응시간 중앙값·참여·시행별 맞음/틀림/늦음/없음과 입력·정답)를 보내고(`src/guardian/results.js`, 상담가가 제외한 기록은 뺌), 원자료·설정·태그 이름/코드·가중치·연결표·채점 조건은 화면에도 네트워크 응답에도 없다. 보호자 모드는 그 한 경로 외에 읽기·쓰기 모두 거절, 전문가 = 탭 3개(상담자 · 설계자 · 계정 발급; 시작 탭은 이 페이지에서 마지막에 쓴 탭, 없으면 상담자 → 설계자 → 계정 발급; 마지막 탭은 메모리에만 두고 저장하지 않음). 탭이 곧 요청의 모드이고(`X-Audhat-Mode`), 서버가 403을 주면 앱이 `/me`를 다시 읽어 탭을 계정에 맞춘다.
- **local-first 업로드**: 기록은 항상 먼저 이 기기(IndexedDB)에 저장하고, 최종 기록만 `POST /records`(안정적인 `clientRecordId` = 기록 id)로 큐에 올린다(`src/storage/uploadQueue.js`, `syncedStorage.js`). 201/200 완료, 409 `conflict`·422/403 `invalid`(이 기기 기록은 그대로, 안내 표시), 네트워크·5xx 백오프 재시도(앱 시작 때도), 401은 로그인할 때까지 멈춤(큐는 유지). 큐에는 id와 상태만 저장한다(내용·음원 없음). 진행 중 flow 기록(`status: in_progress`)은 올리지 않는다. 로그인하면 `GET /my/records`를 로컬과 합친다.
- **설정**: 참가자는 `GET /my/settings`(실패하면 같은 사용자의 마지막 캐시 → 내장 config), 기록에는 실제로 쓴 `settingsUsed`가 붙는다. 설계자·관리자는 서버 설정 버전 API(`src/storage/serverDesignerStore.js`; 설계자 = 자기 버전, 관리자 = SYSTEM 버전)로 저장·목록·사용 지정하고 JSON 가져오기·내보내기는 그대로다.
- **참가자 결과 탭**: `src/results/`(순수 `visibleResults.js`의 `getVisibleResults`/`getVisibleTrend`가 유일한 공개 판단 함수, 화면 `screens.js`, 차트 `charts.js`). 점수는 하루 활동을 모두 마친 뒤에만, 설계자 설정 `resultVisibility`(기본 활동 점수만, 잠정)로 범위를 정한다. 저장하지 않고 원자료에서 계산하며 하루 끝 카드도 같은 함수를 쓴다.

## 7. 개발자 진입 (개발 서버 전용)
- `npm run dev`에서만 쓰는 개발자 메뉴(`src/dev/devEntry.js`)가 있다. 서버·로그인 없이 로컬에서 모든 화면을 써 보려는 용도이며, 기록은 이 브라우저의 로컬 저장소에만 들어가고 어디에도 올리지 않는다. 화면 위에 "개발자 버전 - 서버와 무관, 로컬 저장" 띠가 보인다. 들어가는 코드는 이 문서에 적지 않는다(`src/dev/devEntry.js`).
- 주소에 `?legacy-start`를 붙이면 로그인 없는 옛 시작 화면이 열린다(브라우저 테스트용, 개발 서버 전용).
- **운영 빌드에서는 코드째 없어진다**: `src/ui/app.js`가 이 모듈을 `if (import.meta.env.DEV)` 안에서만 쓰므로 `npm run build`가 코드와 문구를 번들에서 지운다(숨기는 게 아니라 없앤다). `npm run check:dev-entry`(= `node tools/checkNoDevEntry.mjs dist`)와 `tests/dev/noDevEntryInBuild.test.js`(운영 모드로 따로 빌드해 검사)가 흔적이 보이면 실패한다. 참가자가 개발자 화면에 들어갈 수 없게 하려는 것이다.
- 활동 코드는 이 모듈을 부르지 않는다. 운영 빌드 대상 코드에는 `DEV ENTRY` 표시가 붙은 부분만 개발자 진입과 닿아 있다.
- 개발용 서버·시드(`npm run server:start-dev`, `npm run server:seed-dev`)는 `NODE_ENV=production`에서 실행을 거부한다. 개발용 계정은 `docs/run-locally.md`에 있고 로컬 개발 전용이다.

## 8. 확인 명령
- 단위 테스트: `npm test`(= `vitest run`). 테스트는 실제 기록이나 서버 데이터를 건드리지 않는다.
- 빌드: `npm run build`(앱), `npm run server:build`(서버). 빌드 뒤 `npm run check:dev-entry`.
- 검사 도구: `tools/checkPrivacy.mjs`, `tools/checkForbiddenWords.mjs`, `tools/checkBrowserBindings.mjs`, `tools/findUnused.mjs`(대부분 테스트가 함께 돌린다).
- 브라우저 점검(실제 서버 + 임시 DB): `node e2e/login.mjs [--skip-flow]` 등 `e2e/` 아래 스크립트. 전체 묶음은 `npm run e2e`.
- 음원 도구: `tools/audio/`(`copy_audio.mjs`, `build_tts_texts.mjs`, `generate_tts.py`, `build_manifests.mjs`). 음원은 `public/audio/<활동>/manifest.web.json`으로 찾고 `src/stimuli/provider.js`만 거친다.
