# 배포 안내 (운영 서버)

이 문서는 운영 서버에 올릴 때 필요한 것만 짧게 적었어요. 개발용 실행은 `docs/run-locally.md`를 보세요.

## 1. 환경변수

| 변수 | 기본값 | 운영에서 | 설명 |
|---|---|---|---|
| `NODE_ENV` | 없음 | `production` 권장 | 쿠키 `Secure`는 이 값과 상관없이 **개발 모드(`AUDHAT_DEV=1`)가 아니면 항상 켜져요.** `production`이면 `AUDHAT_DEV`는 무시돼요. |
| `AUDHAT_TOKEN_PEPPER` | 없음 | **필수, 32자 이상** | 세션·초대 코드·기록 해시에 쓰는 비밀 값. 비어 있거나 32자보다 짧으면 서버가 시작을 거부해요. |
| `AUDHAT_DB_PATH` | `server/data/audhat.sqlite` | 저장소 밖 경로 권장 | SQLite 파일 위치. 예: `/var/lib/audhat/audhat.sqlite` |
| `TRUST_PROXY` | 꺼짐 | 프록시 뒤면 필수 | `1`(프록시 한 단) 또는 단 수. 안 켜면 모든 접속자가 프록시 주소 하나로 보여서 IP별 로그인 제한을 함께 쓰게 돼요. 프록시는 `X-Forwarded-For`를 덮어써야 해요. |
| `PORT` | `3000` | 선택 | |
| `HOST` | `127.0.0.1` | 프록시 뒤면 그대로 | 프록시가 같은 컴퓨터에 있으면 기본값을 쓰세요. |
| `AUDHAT_ORIGIN` | 없음 | 선택 | 같은 출처 말고 추가로 허용할 Origin(쉼표). 보통 비워 두세요. |
| `AUDHAT_HSTS` | 꺼짐 | HTTPS면 `1` 권장 | `1`이면 `Strict-Transport-Security: max-age=31536000`을 보내요. HTTPS가 확실할 때만 켜세요(한 번 받은 브라우저는 1년간 HTTPS만 써요). |
| `AUDHAT_STATIC_DIR` | `dist` | 필요 시 | 서버가 보여 주는 프런트 빌드 폴더 |
| `LOG_LEVEL` | `info` | 선택 | |
| `AUDHAT_BACKUP_DIR` | 없음 | 백업 시 | `npm run server:backup`이 백업을 둘 폴더 |
| `AUDHAT_DEV` | 없음 | **설정하지 마세요** | 개발 전용. `1`이면 쿠키 `Secure` 끔·pepper 검사 생략. `npm run server:start-dev`가 스스로 켜요. |

## 2. 빌드와 시작

Node는 24(LTS)를 권장해요(최소 22.13). 서버에서 개발용 DB(`server/data/dev.sqlite`)나 `dist-seed`를 복사하지 말고, git에서 새로 받아 빌드하세요.

```
npm ci
npm run build            # 프런트 -> dist/
npm run server:build     # 서버 -> dist-server/

# 첫 관리자(최초 한 번, 비밀번호는 입력창에 직접 치세요)
NODE_ENV=production AUDHAT_DB_PATH=/var/lib/audhat/audhat.sqlite npm run server:create-admin

# 시작
NODE_ENV=production AUDHAT_TOKEN_PEPPER=<32자 이상 무작위 값> AUDHAT_DB_PATH=/var/lib/audhat/audhat.sqlite \
  AUDHAT_STATIC_DIR=$PWD/dist TRUST_PROXY=1 AUDHAT_HSTS=1 npm run server:start
```

상태 확인: `GET /healthz`가 `200 {"ok":true}`이면 서버와 DB가 살아 있어요(로그인 필요 없음, 아무것도 쓰지 않아요).

## 3. 꼭 알아 둘 것: `AUDHAT_TOKEN_PEPPER`를 바꾸면

- **모든 로그인 세션과 아직 안 쓴 초대·재설정 코드가 무효가 돼요**(모두 다시 로그인·재발급).
- 이미 올라간 기록을 기기가 다시 올릴 때 기록 해시가 달라져 **409 충돌**이 나요.
- 그러니 처음에 한 번 정하고 **바꾸지 마세요.** DB 백업과 함께 안전한 곳(비밀번호 관리자 등)에 보관하세요. 복원할 때 같은 값을 써야 해요.

## 4. 백업과 복원

백업(서버가 켜져 있어도 돼요):

```
AUDHAT_DB_PATH=/var/lib/audhat/audhat.sqlite npm run server:backup -- /var/backups/audhat
# 또는 AUDHAT_BACKUP_DIR=/var/backups/audhat npm run server:backup
```

- SQLite의 백업 기능(없는 Node 버전에서는 `VACUUM INTO`)으로 **한 시점의 일관된 복사본**을 만들어요. 파일 이름은 `audhat-20261208-093015-123Z.sqlite`(UTC 시각)이고, 이미 있는 백업은 **절대 덮어쓰지 않아요**(이름이 겹치면 `-1`, `-2`를 붙여요).
- 마지막 줄에 만들어진 파일 경로가 출력돼요. 복사본은 `-wal`·`-shm` 없이 파일 하나예요.
- 정기 실행 예(cron): `0 3 * * * cd /경로/AUDHAT_web && AUDHAT_DB_PATH=... npm run server:backup -- /var/backups/audhat`. 오래된 백업 정리는 직접 하세요.
- 백업 파일에는 참가자 기록이 들어 있어요. 접근 권한을 제한하고(파일은 소유자만 읽도록 만들어져요) 안전한 곳에 보관하세요.

복원:

1. 서버를 멈춰요.
2. 지금 DB를 따로 보관해요: `AUDHAT_DB_PATH` 파일과 같은 폴더의 `-wal`, `-shm` 파일을 옮겨 둬요.
3. 백업 파일을 `AUDHAT_DB_PATH` 자리로 복사해요. 이때 옛 `-wal`·`-shm` 파일이 남아 있으면 지워요(백업은 파일 하나예요).
4. **백업할 때와 같은 `AUDHAT_TOKEN_PEPPER`**로 서버를 시작해요. 시작할 때 필요한 마이그레이션은 자동으로 돌아요.
5. `GET /healthz`와 로그인을 확인해요.

새 버전을 기존 DB로 시작하는 것은 안전해요(마이그레이션은 추가만 해요). 이전 버전으로 되돌리는 것은 지원하지 않으니, 배포 전에 백업을 만드세요.

## 5. 한 출처(origin)에서 서빙해야 해요

프런트(`dist/`)와 API는 **같은 도메인·같은 출처**에서 나가야 해요. 쿠키가 `SameSite=Strict`이고, CORS를 일부러 열지 않았고, CSRF 검사가 Origin과 Host가 같은지 보기 때문에, 프런트를 다른 도메인의 정적 호스팅에 따로 두면 로그인·업로드가 동작하지 않아요.

- 권장: Node 서버가 `dist/`를 함께 서빙(기본 동작), 앞단에 HTTPS를 끝내는 프록시(nginx 등)를 두고 모든 요청을 그대로 넘겨요.
- 프록시에서 경로를 나눠야 한다면 API 경로에 `/api` 접두사가 없다는 점에 주의하세요(`/auth`, `/me`, `/users`, `/subjects`, `/records`, `/settings`, `/notes`, `/links`, `/my`, `/healthz`). 나누지 않고 전부 Node로 넘기는 것이 가장 단순해요.
- HTTPS 종단과 인증서는 프록시에서 맡아요. 마이크(음성 인식)도 HTTPS에서만 동작해요.
