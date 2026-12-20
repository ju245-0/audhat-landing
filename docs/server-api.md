# 서버 API (1단계: 서버·인증·역할·소유권)

스택: Node(내장 `node:sqlite`) + Fastify 5, ESM. 같은 출처만 쓴다(CORS 없음). 운영에서는 빌드된 클라이언트(`dist/`)를 같은 서버가 정적 파일로 내보낸다.
실행: `npm run server:build` → `AUDHAT_ADMIN_LOGIN_ID=… AUDHAT_ADMIN_PASSWORD=… npm run server:create-admin`(첫 관리자, 비밀번호는 환경변수 또는 입력창, 기본 계정 없음) → `npm run server:start`.
환경변수: `AUDHAT_DB_PATH`(기본 `server/data/audhat.sqlite`), `AUDHAT_STATIC_DIR`(기본 `dist`), `PORT`, `HOST`, `AUDHAT_TOKEN_PEPPER`(32자 이상 필수, 개발 모드 제외), `AUDHAT_DEV=1`(개발 모드: 쿠키 Secure 끔·pepper 검사 생략), `AUDHAT_HSTS=1`(HSTS 헤더), `GET /healthz`(상태 확인); 쿠키는 개발 모드가 아니면 항상 Secure. 자세한 배포 방법은 `docs/deploy.md`, `AUDHAT_ORIGIN`(허용 Origin 목록, 쉼표), `TRUST_PROXY`(기본 꺼짐; `1`/`true` = 앞단 프록시를 믿음, 숫자 = 프록시 단 수, 쉼표 목록 = 믿을 주소. 프록시 뒤에서 IP별 로그인 제한이 진짜 접속자 주소를 보려면 켠다. 옛 이름 `AUDHAT_TRUST_PROXY`도 읽는다), `AUDHAT_TOKEN_PEPPER`(토큰 해시 비밀값, 선택).

## 공통 규칙
- **쓰기 요청(POST/PUT/DELETE)** 은 헤더 `X-Audhat-Csrf: 1`이 있어야 하고, `Origin` 헤더가 있으면 같은 출처여야 한다. 아니면 403 `csrf`.
- 쿠키 `audhat_sid`(httpOnly, SameSite=Strict, 운영에서 Secure, 12시간). DB에는 해시만 저장한다.
- 오류 모양: `{ "error": "<코드>", "message": "<한국어 안내>" }`. 서버 내부 경로·메시지는 나가지 않는다.
- 모든 요청 본문은 스키마로 검사한다(모르는 필드 422). 본문 크기 상한 2 MiB(413).
- 계정 식별은 **코드**(A-0001 관리자, E-0001 전문가, C-0001 내담자, CG-0001 보호자). 코드는 바꿀 수 없고(트리거), 옛 형식(D-/S-/옛 상담가 C-)은 검증에서 거절한다. `loginId`는 기록·내보내기·감사 대상에 절대 들어가지 않고, 본인(`/me`)과 관리자(`GET /users`)만 본다.
- 권한이 없는 것과 없는 대상은 같은 403으로 답한다(존재 여부를 알려 주지 않는다).
- **기본 거부**: 모든 라우트는 공개(`/healthz`, `/auth/login`, `/auth/activate`, `/auth/reset`)이거나 허용 **모드** 목록을 적는다. 모드 목록 없는 `auth()`는 없고(서버가 시작할 때 실패), 모드 검사는 본문 검사보다 먼저라서 맞지 않는 모드는 본문과 상관없이 403, 로그인 안 한 사람은 401이다. 전체 표(라우트 × 계정 유형 × 모드)는 `tests/server/defaultDeny.test.js`의 `EXPECTED`.
- **계정 유형과 모드**: 계정은 유형이 하나다(`user_roles.role`, 계정당 한 줄, 바꿀 수 없음): `admin`(모드 admin), `expert`(모드 issuer·designer·counselor를 묶음으로 가짐), `client`(모드 client), `caregiver`(모드 caregiver; 내담자와 1:1, 내담자 코드를 만들 때 함께 자동 생성, 이름·생년월일 없음, 보호자 화면은 아직 없음).
- **한 요청은 한 모드로만 일한다**: 요청 헤더 `X-Audhat-Mode`(서버가 **요청마다** DB에서 계정을 읽고, 그 유형이 그 모드를 가졌는지와 라우트가 그 모드를 허용하는지 확인한다). 유형이 갖지 않은 모드·라우트가 허용하지 않는 모드는 403. **모드를 합쳐서(합집합) 권한을 넓히지 않는다.** 전문가는 헤더가 꼭 있어야 한다(없으면 400 `mode_required`; `/me`·`/auth/logout`은 모드 없이도 된다). 관리자·내담자·보호자는 헤더가 없으면 자기 모드로 본다. 역할은 세션에 담아 두지 않는다(비활성화·유형 변경이 바로 반영).
- **모드별 책임**: 관리자 = 전문가 코드 만들기·모든 계정의 코드 재발급·비밀번호 재설정·비활성화·추가 전문가 연결·담당 전문가 지정·백업(내담자는 만들지 않음). 전문가 issuer 모드(「계정 발급」) = 내담자(+보호자) 코드 만들기, **자기 내담자와 그 보호자에 한해** 코드 재발급·비밀번호 재설정·비활성화·보호자 코드 만들기, 자기 내담자 목록(이름·생년월일 포함). 전문가 designer 모드 = 연구 설정(가중치, 연결표, 결과 공개 범위, 일정·개인화)과 자기 참가자의 읽기·결과 공개 표시·개별 설계(이름·생년월일은 읽지 못함). 전문가 counselor 모드 = 현재 연결된 참가자의 읽기와 메모·제외 표시·상담 기록. 내담자 = 자기 기록과 자기에게 적용되는 설정. 한 전문가는 **다른 전문가의 내담자에게 손댈 수 없다**(모든 `:code` 라우트에서 403, `tests/server/accountsExpert.test.js`).
- **담당 전문가(`ownerDesignerId`)**: 내담자를 발급한 전문가가 설계자 담당이자 상담 연결 상대가 된다. 관리자가 담당을 바꾸면 **발급·재설정 권한도 새 담당에게 넘어가고** 새 담당은 상담 연결이 자동으로 생긴다. 관리자가 추가로 연결한 전문가는 상담자 모드로 읽기만 한다.
- **마지막 관리자**는 비활성화할 수 없다(409 `last_admin`). 자기 자신 비활성화는 422.
- 결과(점수)는 저장하지 않고 읽을 때 원자료에서 계산한다. 결과에는 `settingsUsed { ownerType: DESIGNER|SYSTEM|CONFIG, ownerId(설계자 코드), version, isActive }`가 붙는다.

## 인증 (로그인 불필요)
| 요청 | 본문 | 설명 |
|---|---|---|
| POST /auth/login | `{loginId, password}` | 아이디는 공백 제거 후 소문자로 바꿔 비교. 모르는 아이디·틀린 비밀번호·잠김·비활성은 모두 같은 401. 계정당 5회 실패 → 15분 잠금, IP당 10분 30회(429). |
| POST /auth/logout | — | 세션을 폐기한다(로그인 필요). |
| POST /auth/activate | `{code, loginId, password, name?, birthDate?}` | 일회용 활성화 코드(7일)로 아이디·비밀번호를 정한다. **내담자 코드만** 이름·생년월일이 필수이고, 전문가·보호자 코드가 보내면 422 `profile_only_clients`. 아이디 규칙: 소문자로 바꾼 뒤 4~32자, a-z 0-9 . _ - . 이미 있는 아이디는 409(코드는 그대로 남음). 비밀번호: 8자 이상, 대소문자 구분, 아이디와 같으면 안 됨(대소문자 무시), 흔한 비밀번호 목록 제외, 구성 규칙 없음. |
| POST /auth/reset | `{code, password}` | 일회용 재설정 코드로 새 비밀번호. 기존 세션은 모두 폐기. |
| GET /me | — | `{code, type, modes, loginId, status, resultDisclosure?, ownerDesignerCode, recordModes}`. 모드 없이 불린다. (로그인 필요) |

## 관리자 (모드 admin)
| 요청 | 설명 |
|---|---|
| POST /experts | 전문가 계정 만들기 → `{code, activationCode, expiresAt}`(코드는 이때 한 번만 보임). 관리자 계정은 CLI로만(`npm run server:create-admin`). 내담자는 전문가가 만든다(관리자는 못 만듦). |
| GET /users | 전체 계정 목록(loginId 포함): `type`, `modes`, `status`, `issuedByCode`, 내담자의 `caregiverCode`·`profile`, 보호자의 `clientCode`. |
| POST /users/:code/disable | 비활성화(세션 폐기). 내담자면 보호자도 함께. 계정은 지우지 않는다. 마지막 관리자는 409 `last_admin`. |
| POST /users/:code/enable | 비활성 계정 복구. 내담자면 보호자도 함께. 세션은 되살리지 않아 다시 로그인해야 한다. 비밀번호를 정한 적 없는 계정은 `invited`로 돌아가 코드를 다시 발급받는다. 활성 계정이면 409. |
| POST /users/:code/reset-code | 새 재설정 코드(24시간, 아직 활성화 전이면 새 활성화 코드 7일). 이전 미사용 코드는 무효. 관리자 계정은 CLI. 코드를 쓰면 그 계정의 세션이 모두 풀린다. (내담자·보호자는 전문가도 자기 계정에 한해 아래 경로로 한다.) |
| POST /clients/:code/reset-code, POST /caregivers/:code/reset-code, POST /clients/:code/disable, POST /clients/:code/enable, POST /clients/:code/caregiver | 관리자도 쓸 수 있다(전문가는 자기 내담자만; 아래 표). |
| PUT /subjects/:code/designer `{designerCode: 전문가 코드|null}` | 내담자의 담당 전문가를 지정·해제(감사 `subject.designer.set`). 발급 권한이 새 담당에게 넘어가고 상담 연결이 자동으로 생긴다. 기록·연결 이력은 그대로. |
| POST / DELETE /links/counselor-subject `{counselorCode, subjectCode}` | 전문가–내담자 상담 연결/해제(해제는 이력을 남기고 접근은 바로 끝남). `POST / DELETE / GET /subjects/:code/counselors`도 같은 일. 추가로 연결된 전문가는 상담자 모드로만 읽는다. |
| PUT /subjects/:code/disclosure `{resultDisclosure}` | 결과 공개 여부(감사 기록). 담당 전문가의 설계자 모드도 가능. |
| GET/POST /settings/system/versions, GET …/:v, POST …/:v/activate | SYSTEM 설정 버전 목록/만들기/보기/사용 지정. |

(옛 `POST /users`, `POST /users/:code/roles`, `POST /subjects`, `POST /subjects/:code/reset-code`는 없어졌다.)

## 전문가 · 계정 발급 (모드 issuer)
| 요청 | 설명 |
|---|---|
| POST /clients | 내담자 코드와 보호자 코드를 **함께** 만든다 → `{client:{code, activationCode, expiresAt}, caregiver:{code, activationCode, expiresAt}}`(한 번만 보임). 발급한 전문가가 담당(설계자 쪽)이자 상담 연결 상대가 된다. 감사 `client.issue`·`link.add`·`caregiver.issue`. |
| GET /clients | 내가 담당하는 내담자: `{clients:[{code, status, createdAt, caregiver:{code, status}|null, profile?}]}`. 이름·생년월일(`profile`)은 **내가 담당이고 상담 연결도 있는 내담자**에게만 붙는다. |
| POST /clients/:code/reset-code, POST /caregivers/:code/reset-code | 자기 내담자/그 보호자의 활성화·재설정 코드 다시 만들기(감사 `role`=issuer). 남의 내담자는 403. |
| POST /clients/:code/disable, POST /clients/:code/enable | 자기 내담자 비활성화/복구(보호자도 함께). |
| POST /clients/:code/caregiver | 보호자가 없는 내담자(옛 계정)에게 보호자 코드 만들기 → `{caregiver:{code, activationCode, expiresAt}}`. 이미 있으면 409 `caregiver_exists`. |

보호자는 내담자와 1:1이다(`client_caregivers`; 부분 유일 인덱스 `one_client_per_caregiver`·`one_caregiver_per_client`, 뒤쪽을 없애면 1:N으로 넓힐 수 있다).

## 설계자 모드 (designer) — 연구 설정만 (계정 관리 없음)
| 요청 | 설명 |
|---|---|
| GET/POST /settings/versions, GET /settings/versions/:v, POST /settings/versions/:v/activate | 자기 설정 버전(설계자 설정 문서 형식, 기존 검증 그대로). 버전 번호는 전문가마다 따로. |
| PUT /subjects/:code/disclosure | 자기 참가자의 결과 공개 여부(감사 기록). 관리자도 가능. |
| GET /settings/resolved | 나(설계자 모드)에게 적용되는 설정(자기 사용 중 버전 → SYSTEM → 내장 config). 관리자도 가능. 다른 모드·내담자·보호자는 403. |

(코드 만들기·재발급은 issuer 모드, 연결/해제는 관리자다. 자기 참가자의 읽기 경로는 아래 "읽기".)


## 읽기 (관리자·설계자·상담가, 범위 안에서)
| 요청 | 설명 |
|---|---|
| GET /subjects | 내 범위의 내담자 목록(모드마다 범위가 따로이고 합치지 않는다): 설계자 모드 = 자기 참가자, 상담자 모드 = 현재 연결된 내담자, 관리자 = 전체. |
| GET /subjects/:code/records `?settingsVersion=N&settingsOwner=designer|system` | 원자료와 그때그때 계산한 결과. `settingsVersion`은 참가자의 담당 설계자 또는 SYSTEM의 버전만 허용(그 밖은 404). 읽을 때마다 감사 기록(`records.read`). |
| GET /subjects/:code/counselors | (B2b) **관리자만**: `{linked:[{counselorCode, linkedAt, unlinkedAt}], former:[…]}`. 연결을 푼 상담가는 `former`에 시각과 함께 남는다(지움 없음). |
| GET /subjects/:code/notes | (B2b) 연결된 상담가·담당 설계자·관리자. **제외 항목(`exclusion` / `exclusion_revoked`)은 읽을 수 있는 모두에게 같게 보이고**(작성자 코드·시각·사유 포함), 일반 메모는 작성자 본인만(관리자는 전부, 설계자는 없음). `{notes:[{id, entryType, text, recordId, reason, createdAt, correctionOf, …}], excludedRecordIds}`. `excludedRecordIds` = 지금 제외 상태인 세션 기록 번호(작성자와 상관없이 **가장 마지막 항목**이 정한다). 감사 `notes.read`. |
| POST /subjects/:code/notes `{text}` 또는 `{entryType:"exclusion", recordId, reason}` 또는 `{entryType:"exclusion_revoked", recordId, reason?}` | 상담가가 항목 추가(연결된 참가자만). `note`는 내용 필수. `exclusion`은 세션 기록(`kind: session`) 하나를 가리키고 **사유 필수**, 이미 제외된 기록은 409 `already_excluded`. `exclusion_revoked`는 제외를 되돌리는 **새 항목**(연결된 상담가 누구나, 설계자·관리자는 쓸 수 없음)(제외돼 있지 않으면 409 `not_excluded`). 없는 기록 404, 세션이 아니면 422. 기록은 절대 바뀌지 않는다. 감사 `note.add` / `exclusion.add` / `exclusion.revoke`. |
| GET /subjects/:code/profile | 이름·생년월일(별도 표 `subject_profiles`). **관리자, 그 내담자에 연결된 상담자 모드, 자기 내담자(+연결)의 issuer 모드만**(설계자 모드·내담자·보호자·연결 안 된 전문가는 403). 로그·감사 상세·CSV·내보내기·백업·오류 문구·주소에 넣지 않는다. 기존 계정은 `profile: null`. |
| PUT /subjects/:code/profile `{name, birthDate}` | 관리자만. 이름 1~40자, 생년월일은 실제 있는 날짜(1900-01-01 이후, 오늘 이후 불가). 감사 `profile.set`(코드만). 가입(`POST /auth/activate`, 내담자 코드)도 같은 두 칸을 받는다. |
| GET /subjects/:code/consultations | 상담 기록(Today Memo). 관리자·연결된 상담가. `{versions:[…], current:[…]}`(`current` = 상담일마다 가장 마지막 버전). 감사 `consult.read`. |
| POST /subjects/:code/consultations `{consultDate, story, opinion, prescription}` | **연결된 상담가만** 새 버전을 추가(덧붙이기만, 고치기·지우기 없음, 칸마다 5000자 이하). 마지막 버전과 같은 내용이면 저장하지 않고 `saved:false`. 감사 `consult.save`(코드만, 날짜·내용 없음). |
| GET /subjects/:code/raw-records `?limit=1..200&after=<커서>` | (B2a) 참가자의 원자료를 한 쪽씩: `{records:[{clientRecordId, uploadedAt, uploadedUnderSettings, record}], total, nextCursor}`. 점수 없음(클라이언트가 `buildReport`로 계산). 상담가(연결)·설계자(자기 참가자)·관리자. 첫 쪽에서만 감사 `records.read`. |
| GET /subjects/:code/settings `?version=N&owner=designer|system` | (B2a) `{active, used:[{…settingsUsed, records}], selected:{settingsUsed, document}}`. `used` = 이 참가자의 기록이 올라올 때 적용된 설정 버전들(기록 수 포함), `active` = 지금 적용되는 버전, `selected` = 요청한 버전(없으면 active)의 문서. 같은 범위 규칙, 감사 `settings.read`. 설계자 코드로만 표시(내부 id 없음). |
| POST /notes/:id/correct `{text}` | 정정: 새 행을 더하고 원본은 그대로(쓴 상담가만, 지금도 연결돼 있을 때만). |
| (참가자 설정) | 참가자의 앱은 `GET /my/settings`를 쓴다. 활동 점수·결과·개인화 배정을 기기에서 계산하므로 문서의 `activityScoreWeights`, `calcValueMaps`, `indicatorMaps`, `elementMaps`, `activityElementLinks`, `tagThresholds`, `personalization`(일정 포함), `resultVisibility`가 필요하다(이 경로 말고는 참가자에게 설정 문서가 나가지 않는다). |

## 내담자 (모드 client)
| 요청 | 설명 |
|---|---|
| POST /records `{record}` | 기록 올리기. `record.id`(기기에서 만든 기록 번호) 필수, `userId`는 서버가 계정 코드로 바꾼다. 처음 = 201, 같은 번호+같은 내용 = 200(저장된 기록 돌려줌), 같은 번호+다른 내용 = 409, 형식 오류(기존 기록 검사기 그대로) = 422. 정규(regular) 모드만. 테스트·시연·점검 모드는 로그인한 설계자·관리자만(자기 계정으로 저장). |
| GET /my/records | 본인의 원자료 기록(점수 없음). `resultDisclosure`와 상관없이 읽힌다(다른 기기에서 개인화 배정에 쓰려는 용도). 참가자만. |
| GET /my/settings | 본인에게 적용되는 설정 문서와 `settingsUsed`(`ownerType`, `ownerId`, `version`, `isActive`). 참가자만. |
| (삭제됨) GET /my/results | (R2 후속에서 제거, 404) 옛 경로였다. 본인 결과. `resultDisclosure`가 켜져 있을 때만(기본 꺼짐, 403 `results_hidden`). 참가자가 보는 점수는 이 경로가 아니라, 앱이 `/my/records` 원자료로 그때그때 계산하며 **설계자 설정의 `resultVisibility`와 "그날 활동을 모두 마침"** 으로 공개 범위가 정해진다(R2). `resultDisclosure` 열은 남겨 두되 참가자 본인 점수 보기를 막지 않는다. |

## 감사 기록(audit_log)
`actor`(코드) · `action` · `target`(코드) · `at` · `role`(그 행동을 한 **모드**: admin|issuer|designer|counselor|client|caregiver, **서버가 정하고** 요청 헤더의 모드를 검사한 뒤 적음. 옛 행과 모드가 하나로 정해지지 않는 줄(실패한 로그인, 전문가의 로그인)은 NULL; 기록 읽기는 접근 권한을 준 모드를 admin → 담당 설계자 → 연결된 상담자 순으로 적음). 로그인 성공/실패/잠금, 활성화, 비밀번호 재설정(코드 발급·사용), 계정·내담자·보호자 발급·비활성화, 설정 생성·활성화, 공개 여부 변경, 연결 변경, 메모 추가·정정, 기록 제외·제외 취소(`exclusion.add`/`exclusion.revoke`), 설정 읽기(`settings.read`), 전문가·관리자의 기록 읽기. 실패한 로그인에는 입력한 아이디를 기록하지 않는다.

## 표 (SQLite)
`counselor_notes`에는 B2a에서 열 3개가 더해졌다(`entryType` 기본 `note`, `recordRef`, `reason`; 기존 DB는 시작 때 `ALTER TABLE ADD COLUMN`으로 한 번 올린다).
users · user_roles(계정당 한 줄, 유형 admin|expert|client|caregiver, 수정 금지 트리거) · client_caregivers · code_counters · invites · sessions · counselor_subjects · settings_versions · settings_active · records · counselor_notes · audit_log.
settings_versions·records·counselor_notes·audit_log는 트리거로 수정·삭제가 막혀 있고, users는 삭제가 막혀 있다.

## 설정 버전: 저장과 사용 지정 (B2b)
- `POST /settings/versions`(설계자) · `POST /settings/system/versions`(관리자)는 **새 불변 버전만 만들고 사용 중인 버전은 바꾸지 않는다.** 사용 지정은 별도 `POST …/versions/:v/activate`(포인터만 바꿈; 설계자는 자기 버전만, 관리자는 SYSTEM만. 그 밖은 403/404).
- 버전 목록 항목: `{version, savedAt, note, active, authorCode}`. `authorCode`는 만든 계정 **코드**(감사 기록 `settings.create`에서 읽음, 로그인 아이디 아님).
- 앱 화면은 "저장"에서 활성화를 부르지 않고, "버전 기록"의 "사용 지정"(확인창: 새로 쓸 버전·적용되는 참가자 수·경고)에서만 부른다. 참가자 쪽 설정 해석(사용 중 → 캐시 → 내장 기본값)은 그대로다.

## 개별 설계: 참가자별 활동 선택 (`subject_plans`)
- 설계자가 **자기 참가자**마다 "받을 활동"을 고른다(후보 풀을 줄이는 필터; 배정 엔진은 그대로). 덧붙이기만 하는 표 `subject_plans`(트리거로 수정·삭제 금지) + 사용 중 버전 표.
- 문서: `{schemaVersion: 1, activities: [활동 ID…], rule: "none" | "difficulty"}` (서버가 `planVersion`·`savedAt`을 더함). 난이도 규칙은 같은 주 요소 묶음의 모든 활동에 난이도(`activityDifficulty`)가 있을 때만 적용된다.
- 경로(기본 거부; 허용 역할은 `tests/server/defaultDeny.test.js`):
  - `GET /subjects/:code/plan/versions`, `GET /subjects/:code/plan/versions/:v`, `GET /subjects/:code/plan` — 관리자·설계자(자기 참가자만).
  - `POST /subjects/:code/plan/versions`, `POST /subjects/:code/plan/versions/:v/activate` — **설계자만**(자기 참가자만). 관리자는 읽기만.
  - `GET /my/plan` — 참가자 본인. 선택이 없으면 `{version: null, document: null}`.
- 상담가는 읽을 수 없다. 감사 기록에는 계정 코드와 버전 번호만 남는다(`plan.create`, `plan.activate`). 선택 내용은 일일 기록의 `data.allocation.planUsed`(버전)로만 흔적이 남는다.
