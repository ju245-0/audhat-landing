# AUDHAT Cloudflare 배포 체크리스트 (한 장)

비밀 값 자리는 `<…>`로 비워 뒀어요. 값은 이 파일이나 저장소에 쓰지 마세요. 명령은 이 폴더(저장소 루트)에서 실행해요. Windows는 PowerShell/명령 프롬프트 모두 돼요.
배경과 숫자: `docs/d1_free_plan.md`. 만든 과정: `docs/d1_port_log.md`.

## 0. 먼저 (한 번)
- [ ] `npm test`, `npm run d1:check`, `npm run build`, `npm run worker:build`가 통과하는지 (알려진 실패 1건 `tests/flow/readEntries.test.js`는 무시)
- [ ] 비밀번호 비용 결정: 무료 플랜이면 기본값(N=16384)은 10ms를 넘길 가능성이 커요. `docs/d1_free_plan.md` 1번의 선택지를 읽고 정하세요. 정하기 전엔 기본값 그대로 배포해서 실측만 해도 돼요(3번 확인).

## 1. Cloudflare 준비 (내가 직접)
- [ ] `npx wrangler login` (브라우저에서 로그인)
- [x] D1 만들기: 끝남 (`audhat`, 지역 APAC, `database_id`는 `wrangler.toml`에 있어요)
- [ ] 후추(비밀 값) 넣기는 **첫 배포 다음에** 해요(3번 참고): `npx wrangler secret put AUDHAT_TOKEN_PEPPER` → 물어보면 **32자 이상 무작위 값**을 붙여 넣기. 한 번 정하면 바꾸지 마세요(바꾸면 모든 로그인·초대 코드가 무효). 안전한 곳에 따로 보관(저장소·채팅 금지)
- [ ] (선택) 사이트 주소가 정해지면 `wrangler.toml` `[vars]`에 `AUDHAT_ORIGIN = "https://<내 주소>"`, HTTPS가 확정이면 `AUDHAT_HSTS = "1"`
- [ ] (선택, 무료 플랜 비용 조정) `[vars]`에 `AUDHAT_SCRYPT_N = "<2의 거듭제곱>"` 등 — 새 비밀번호 해시에만 적용

## 2. 데이터베이스와 첫 관리자
- [x] 표 만들기: 끝남 (0001_init, 0002_rate_limits 둘 다 ✅)
- [ ] 첫 관리자: `npm run d1:create-admin` → 아이디와 비밀번호를 물어봐요(화면에 안 보이고 명령줄에 안 남아요). 만들어진 SQL 파일(비밀번호가 아니라 해시만 들어 있음)을 안내대로 `npx wrangler d1 execute audhat --remote --file=<파일>`로 한 번 실행하고 **파일을 지우세요**. (`-- --run`을 붙이면 실행과 삭제를 대신 해 줘요. 비밀번호를 바꾸려면 `-- --reset`)

## 3. 빌드와 배포 (내가 직접)
- [ ] `npm run build` (화면, `dist/`에 `_headers`가 같이 들어가요)
- [ ] `npm run worker:build` (`dist-worker/index.js`)
- [ ] `npx wrangler deploy` (후추가 없는 동안 Worker는 모든 요청에 503 "서버 설정이 맞지 않아요"만 답해요. 안전한 상태예요)
- [ ] 그 다음 `npx wrangler secret put AUDHAT_TOKEN_PEPPER` (이미 있는 Worker에 넣는 거라 바로 적용돼요)
- [ ] 출력된 `https://….workers.dev` 주소를 열어 로그인 화면이 보이는지

## 4. 배포 직후 확인 (이것만은 배포해야 알 수 있어요)
- [ ] `https://<주소>/healthz` → `{"ok":true}`
- [ ] 1번에서 만든 관리자로 로그인 → 성공? **"서버가 지금 바빠요"가 나오면** 비밀번호 해시가 CPU 한도(무료 10ms)를 넘긴 거예요 → `npx wrangler tail`로 오류 확인 → `d1_free_plan.md` 1번 선택지로
- [ ] 대시보드 Workers → audhat → Metrics에서 로그인 요청의 **CPU Time** 기록해 두기
- [ ] 브라우저 개발자 도구 → 첫 화면과 `/assets/…` 응답에 `content-security-policy`, `x-frame-options`가 있는지 (정적 파일 헤더)
- [ ] 전문가 계정 만들기 → 내담자 발급 → 내담자로 활동 하나 → 상담자 화면에서 기록이 보이는지
- [ ] Cron: 대시보드 Workers → audhat → Triggers에 `17 3 * * *`이 보이는지(무료 플랜 허용 여부 **미확인**)
- [ ] 정적 파일이 Worker 요청 수에 안 잡히는지(대시보드 Requests가 화면 열기만으로 크게 늘지 않는지)

## 5. 백업 (정기적으로)
- [ ] `npm run d1:backup` → `../audhat-backups/audhat-<날짜>-<시각>.sql` (개인정보 포함 → 비공개로 보관)
- [ ] 복원 연습(한 번): `npx wrangler d1 create audhat-restore` → `npx wrangler d1 execute audhat-restore --remote --file=<백업 파일>`

## 6. 막히면
- 로그 보기: `npx wrangler tail`
- 한도 초과 증상과 사용자에게 보이는 말: `docs/d1_free_plan.md` 3번
- 설정을 바꾼 뒤: `npm run d1:check`(생성 파일이 최신인지), 라우트·스키마를 바꿨다면 `npm run d1:validators`, `npm run d1:static`, `npm run d1:migrations`
