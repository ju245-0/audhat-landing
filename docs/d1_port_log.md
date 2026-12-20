# D1 이식 작업 기록 (브랜치 `feature/d1-port`)

비밀 값(비밀번호, 페퍼, .env, Cloudflare 토큰)은 이 파일에 쓰지 않아요. 모르는 것은 "모른다"고 적어요.

## 0. 보호 점검 기록 (한 줄씩)
- 시작: 폴더 `AUDHAT_web_d1`(워크트리), 브랜치 `feature/d1-port`, main = `de86d70`(시작 때 기록), 시연 폴더 `AUDHAT_web`는 읽기만.
- A단계 커밋 직전: pwd = `.../AUDHAT_web_d1`, branch = `feature/d1-port` → 통과. 3100 서버(PID 38124)는 그대로 살아 있음 확인.

## 1. 사용자 결정 (그대로 기록)
- 데이터 위치와 IRB 쟁점: **사용자 결정으로 보류**(이번 작업에서 더 다루지 않음).
- 방식 (a): 비동기 DB 어댑터(node:sqlite·D1 둘 다) + Workers용 새 진입점(Hono), 도메인 로직 공유.
- Workers 유료 플랜 전제. scrypt의 CPU 한도는 로컬에서 확인할 수 없으므로 해시 매개변수는 건드리지 않고 **"배포 후 확인 필요"**.
- 알려진 실패 테스트 1개(`tests/flow/readEntries.test.js`, 이어하기 관련)는 별개라 고치지 않음. 시작 때 기준: 2200개 통과 · 1개 실패(그 테스트).

## 2. A단계: 기반 (비동기 어댑터)
### 한 일
- `server/dbAdapter.js` 새로 만듦. 계약: `one / all / run / batch / tx`(+ `kind`). node:sqlite 구현 `createNodeAdapter`:
  - `batch([{sql, params}])`는 한 트랜잭션(BEGIN IMMEDIATE … COMMIT), SELECT·RETURNING 문은 `rows`를 돌려줌, `changes()`가 같은 batch의 앞 문장을 따라 동작.
  - `tx(fn)`은 비동기 함수 하나를 한 트랜잭션으로 직렬 실행(대기열 + AsyncLocalStorage). 열린 트랜잭션 밖의 읽기·쓰기는 트랜잭션이 끝나길 기다려서 반쯤 끝난 작업을 보지 못함. D1 어댑터에서는 `tx`를 지원하지 않음(던짐) → D1에서 쓸 코드는 batch로 바꿔야 함.
- `server/services.js` 전체를 `async/await`로 전환(함수 모양과 규칙·메시지는 그대로). `createServices({ db, now, crypto })`는 어댑터 또는 `openDb()`의 원본 연결을 받음(원본이면 안에서 감쌈 → 테스트의 `db.prepare` 직접 호출은 그대로 가능). `crypto`(= `tokenHash/newToken/hashPassword/verifyPassword/dummyHash`, 동기·비동기 모두 가능)를 주입할 수 있게 함. 기본값은 `security.js`의 `nodeCrypto`(node:crypto).
- `server/app.js`: 모든 `svc.*` 호출에 `await`, `/healthz`는 어댑터로 `SELECT 1`.
- `server/cli/createAdmin.js`, `tools/seedDev/*`: 비동기 서비스에 맞게 `await`.
- 테스트: 서비스를 직접 부르는 테스트에 `await` 추가(`tests/server/accountsExpert`, `auth`, `permissions`, `helpers`, `seedDev`, `tests/dev/seedNotToday`). 새 `tests/server/dbAdapter.test.js`(9개): 어댑터 계약, batch 원자성, tx 직렬화·롤백, 동시 기록 업로드(멱등), 동시 설정 버전 번호, 동시 메모 제외(한 건만 성공), 동시 활성화.

### 읽고-판단하고-쓰는 곳 (D1에서 batch로 바꿔야 하는 곳, tx() 20곳)
| # | 함수 | 읽는 것 → 판단 → 쓰는 것 | 원자성 필요 | B7 방식 |
|---|---|---|---|---|
| 1 | `createExpert` | 코드 카운터 +1 → 사용자·역할·초대·감사 | 예(코드·계정 한 묶음) | 카운터 `RETURNING`, 나머지는 batch(코드는 서브쿼리) |
| 2 | `issueClient` | 카운터 2번(내담자·보호자) → 계정 2개 + 연결 + 감사 4건 | 예 | 위와 같음 |
| 3 | `issueCaregiver` | 보호자 이미 있나(409) → 보호자 생성 | 예 | `INSERT … WHERE NOT EXISTS`(유일 인덱스가 최후 방어) |
| 4 | `disableUser` | (밖) 마지막 관리자 판단 → 비활성화 + 세션·초대 정리 + 감사(보호자 포함) | 예 | 조건부 UPDATE + 같은 batch의 감사 |
| 5 | `enableUser` | 상태 확인 → 활성화 + 감사(보호자 포함) | 예 | 조건부 UPDATE |
| 6 | `issueResetCode` | 상태 확인 → 이전 코드 폐기 + 새 코드 + 감사 | 예 | batch(UPDATE + INSERT + 감사) |
| 7 | `activate` | 초대 확인 → 아이디 중복 → 사용자 갱신·초대 사용·프로필·감사 | 예(초대 1회 사용) | 초대를 **조건부 UPDATE로 먼저 선점**, 변경 0이면 실패 |
| 8 | `resetPassword` | 초대 확인 → 비밀번호·초대·세션 폐기·감사 | 예 | 7과 같음 |
| 9 | `setProfile` | (없음) 프로필 upsert + 감사 | 예 | batch |
| 10 | `saveConsultation` | 직전 버전과 같나 → 같으면 저장 안 함, 아니면 INSERT + 감사 | 예 | 조건부 INSERT(같은 내용이면 0행) + 조건부 감사 |
| 11 | `createPlanVersion` | MAX(version)+1 → INSERT + 감사 | 예(번호 중복 없음) | `INSERT … SELECT MAX+1`, `json_set`으로 문서 안 번호 채움, 번호 충돌 재시도 |
| 12 | `activatePlanVersion` | 버전 존재 → upsert + 감사 | 예 | `INSERT … SELECT … WHERE EXISTS` |
| 13 | `link` | 이미 연결됐나 → INSERT + 감사 | 예 | `INSERT … WHERE NOT EXISTS` |
| 14 | `setDisclosure` | (없음) UPDATE + 감사 | 예 | batch |
| 15 | `setOwnerDesigner` | 연결 있나 → UPDATE + (INSERT) + 감사 | 예 | batch + 조건부 INSERT |
| 16 | `createVersion` | MAX(version)+1 → 문서 안 번호까지 저장 + 감사 | 예 | 11과 같음 |
| 17 | `activateVersion` | 버전 존재 → upsert + 감사 | 예 | 12와 같음 |
| 18 | `uploadRecord` | 같은 id가 있나 → 해시 같으면 200, 다르면 409, 없으면 INSERT | 예(멱등) | `ON CONFLICT DO NOTHING` → 변경 수로 201/200, 해시 비교 409 |
| 19 | `addNote` (메모) | (없음) INSERT + 감사 | 예 | batch |
| 19b | `addNote` (제외·제외 취소) | 기록 존재·세션인지 → **지금 제외 상태인지(전체 로그 판단)** → 409 또는 INSERT + 감사 | 예 | 가장 어려움: 판단을 INSERT 조건(SQL)으로, 감사는 `changes() > 0` 조건부 |
| 20 | `createAdmin`(CLI) | 아이디 있나 → 갱신 또는 생성 | 예 | `wrangler d1 execute` 스크립트 또는 별도 부트스트랩 |

### 테스트 결과 (A단계)
- 전체 `vitest run`: **2209개 통과 · 1개 실패**(알려진 `readEntries`, 시작 때와 같은 1개). 시작 때 2200 통과 → +9(새 `dbAdapter.test.js`). `tests/server`·`tests/dev`만 돌리면 198개 모두 통과.
- `npm run server:build` 성공. 임시 DB로 `dist-server`를 3111 포트에 띄워 `/healthz` 200, 관리자 로그인 200, `/me` 200 확인 후 그 서버만 종료(3100은 건드리지 않음).
- 사고 기록: 정리하려고 `pkill -f dist-server/index.js`를 한 번 쳤는데 이 환경에서는 MSYS 프로세스만 건드려서 아무것도 안 죽었고, 3100 서버(PID 38124)는 계속 `/healthz` 200이었음. 이후 포트 3111을 쓰던 PID만 종료함. 앞으로 `pkill` 대신 PID로만 정리함.

## B5/B6 완료 (D1 쪽 바닥)
- 가드 확인: pwd = AUDHAT_web_d1, 브랜치 = feature/d1-port (커밋 직전).
- `worker/migrations/0001_init.sql`: `server/db.js`의 SCHEMA + 계정 트리거에서 `npm run d1:migrations`로 생성(손으로 고치지 않음). `tests/d1/migrations.test.js`가 파일이 최신인지, node:sqlite `openDb`와 표·색인·트리거가 같은지, 로컬 D1에서 처음부터 끝까지 적용되는지(덧붙이기 전용 트리거 포함) 검사한다.
- `worker/d1Adapter.js`: D1을 같은 어댑터 약속(one/all/run/batch)으로 감싼다. `tests/d1/services.test.js`는 같은 서비스·라우트를 로컬 D1(Miniflare 4) 위에서 돌려 중복 업로드·동시 업로드·버전 번호·제외 경합·초대 코드 경합·마지막 관리자 보호를 확인한다. (tests/server/helpers.js의 makeServer에 `adapter` 옵션 추가)
- 전체: 2219 통과, 1 실패(알려진 readEntries). 

## C단계: Workers 진입점 (완료, 로컬 에뮬레이션까지)
- 가드 확인: pwd = AUDHAT_web_d1, 브랜치 = feature/d1-port (커밋 직전).
- 라우트 공유: 54개 라우트를 `server/routes.js`로 옮겨 Fastify(`server/app.js`)와 Hono(`worker/app.js`)가 같은 정의를 쓴다. 상수·HttpError는 `server/common.js`(가져오는 것 없음). 인증 훅(기본 거부)도 `createAuth`로 공유.
- `worker/app.js`: Hono 위에 Fastify가 해 주던 일(본문 읽기 2MB 제한, 요청 형식 검사, CSRF, 훅 순서, 쿠키, 오류 응답, 보안 헤더)을 같은 규칙으로 다시 구현. 쿠키 옵션은 `cookieOptions` 그대로(HttpOnly, SameSite=Strict, Secure, 12시간). 정적 파일 응답에도 같은 보안 헤더를 붙인다.
- 요청 형식 검사: `tools/d1/buildValidators.js`가 라우트 스키마에서 Ajv standalone 코드를 만든다(`worker/validators.generated.js`, 손으로 고치지 않음, `npm run d1:validators`). 실행 중 컴파일(eval)이 없다(번들에서 `new Function`/`eval(` 0개 확인).
- 암호: `worker/webCrypto.js` (HMAC은 WebCrypto, 난수는 getRandomValues, 비밀번호 scrypt는 nodejs_compat의 node:crypto). 같은 입력·같은 후추면 Node와 해시가 같고, 서로 만든 비밀번호 해시를 서로 검증한다(`tests/d1/crypto.test.js`). 해시 변수는 바꾸지 않았다. 
- 모듈 가져올 때 하던 일(`DUMMY_HASH` 계산)이 Workers의 "전역 범위 난수 금지"에 걸려 처음 쓸 때 만들도록 고쳤다(`server/security.js`; Node 쪽 동작은 같다).
- 속도 제한: 메모리 Map 대신 D1 표 `rate_limits`(`0002_rate_limits.sql`) 고정 창 카운터. Node의 "미끄러지는 창"과 정확히 같지는 않다(창 경계에서 최대 2배까지 허용될 수 있음). 클라이언트 주소는 `CF-Connecting-IP`.
- 번들: `npm run worker:build` -> `dist-worker/index.js`(약 355KB, `.gitignore`에 추가). `wrangler.toml`(자산 `dist`, `run_worker_first = true`, `nodejs_compat`, D1 바인딩, 비밀 없음).
- 정적 자산: dist는 616개 파일, 가장 큰 파일 1.2MB, 합계 약 61MB. Miniflare가 가진 Cloudflare 코드의 상수는 파일 수 100,000개·파일당 25MiB이다. 요금제별 공식 한도(무료 20,000개 등)는 문서로 확인하지 못했다: **확인 필요**.
- 주의(비용): `run_worker_first = true`이면 정적 파일 요청도 Worker 호출로 센다. 보안 헤더를 모든 응답에 붙이려는 선택이다. 호출 수가 부담이면 `public/_headers` 파일 방식으로 바꿀 수 있다(아직 안 함).

## D단계: 검증 결과
- 전체 vitest: 2227 통과, 1 실패(알려진 readEntries만). 시작 때는 2200 통과, 1 실패.
- Node 경로(Fastify): `tests/server` 192 통과.
- Hono 경로(`npm run test:worker-target`, 같은 서버 테스트를 Worker 앱으로): 191 통과, 1 건너뜀(Fastify 전용 TRUST_PROXY).
- D1 경로: `tests/d1` (마이그레이션 4, 서비스 6, 암호·검증기 4, 번들된 Worker를 workerd + 로컬 D1 + 정적 자산으로 실제 실행 4): 로그인(쿠키 속성), 활성화, 내담자 발급, 같은 기록 동시 업로드(201 + 200, 다른 본문 409), 연결된 상담자의 점수 읽기, 설계자의 이름·생년월일 읽기 거부, 제외 경합, 초대 코드 경합, 속도 제한 429.
- `npm run server:build`, `npm run build`, `check:dev-entry` 통과. `npm audit --omit=dev`: 0건. 전체 `npm audit`는 개발 전용 miniflare(sharp, undici)에서 high 4건이 나온다(운영 번들에 들어가지 않음). 판단은 사용자 몫.

## 한계 / 미완 / 가정
- **배포 후 확인 필요**: scrypt(N=16384)의 CPU 시간이 Workers 한도 안에 드는지(유료 플랜 가정). 로컬(workerd)에서는 통과하지만 운영 한도는 로컬에서 확인할 수 없다. 해시 변수는 그대로 두었다.
- 데이터 위치/IRB 문제: 사용자 결정으로 보류.
- 만료된 세션·사용된 초대 코드 정리 작업(예약 실행)은 아직 없다(Node 서버에도 없었는지 확인 필요).
- 백업(`server/backup.js`)은 node:sqlite 파일 복사 방식이라 D1에는 맞지 않는다. D1은 `wrangler d1 export`를 쓰면 된다(아직 안 해 봄).
- 첫 관리자 만들기(`npm run server:create-admin`)는 로컬 SQLite 파일용이다. D1에서는 `createAdmin`을 쓰는 일회용 방법이 필요하다(아래 3번).
- 한국어 입력 파일들은 UTF-8로 두었다.
- wrangler는 설치하지 않았다(Miniflare 5와 충돌). 필요할 때 `npx wrangler`로 쓴다.

## 3. 돌아와서 할 일 (최신: `docs/d1_deploy_checklist.md`가 정본)
1. `npx wrangler login`
2. `npx wrangler d1 create audhat` -> `database_id`를 `wrangler.toml`에
3. `npx wrangler secret put AUDHAT_TOKEN_PEPPER` (32자 이상, 바꾸지 않기)
4. `npx wrangler d1 migrations apply audhat --remote`
5. `npm run d1:create-admin` (SQL 파일에는 해시만, 실행 뒤 삭제)
6. `npm run build` + `npm run worker:build` + `npx wrangler deploy`
7. 배포 뒤 확인: 로그인(= scrypt CPU), 헤더, Cron, 정적 파일의 요청 수
8. `npm run d1:backup`을 정기적으로

## D1 배포 준비 단계 (브랜치 `feature/d1-deploy`)
가정(맨 위): ① main이 그 사이 움직여(`31ab6f7`, d1-port가 이미 합쳐져 있음) 새 브랜치를 현재 main에서 만들었다. ② 무료 플랜 한도는 사용자가 준 값 그대로(공식 문서로 재확인 못 함). ③ 로컬 에뮬레이터(workerd/Miniflare 4)와 로컬 wrangler(`--local`)만 썼다. 로그인·배포·결제 없음. ④ 해시 기본값(N=16384)은 바꾸지 않았다.
- 가드 확인: pwd = AUDHAT_web_d1, 브랜치 = feature/d1-deploy.
- 첫 관리자(`tools/d1/adminSql.js`, `createAdmin.mjs`, `npm run d1:create-admin`), 백업(`tools/d1/backup.mjs`), 세션 정리(Cron `scheduled()`, `purgeExpired`), 정적 파일(`public/_headers` + API 경로만 Worker), 해시 비용 환경 변수(`AUDHAT_SCRYPT_N/R/P`), 요청당 D1 행 수 측정, 한도 초과 시 로그인 화면 문구 수정(`MESSAGES.busy`).
- 자세한 숫자·선택지·한계: `docs/d1_free_plan.md`.
