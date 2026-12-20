# 청기백기 (`cheongbaek_flags`) 문제 규정

폴더 `public/audio/cheongbaek_flags/`. "지시키 누르기"와 식별자를 섞지 말 것(`cheonggi_baekgi` 금지). 공통은 `00_common.md`.

## 1. 자극 하나의 구조
문제 = mp3 한 개 + 매니페스트 항목. 문법은 닫혀 있다(`src/activities/cheongbaekFlags/items.js`): 행동 4개 `bu`(청기 올려) `bd`(청기 내려) `wu`(백기 올려) `wd`(백기 내려).

- 항목 ID(`itemId`): 예 `!bu;wd`. 클립 id = `cbf_` + id에서 `!`→`n_`, `;`→`__`.
- 종류: single / compound(둘) / neg_action(부정+행동) / pure_neg.
- 가능한 문제는 총 24개(`allItems()`): 단일 4, 부정 4, 복합 8, 부정+행동 8. 매니페스트도 24개(`source: data`, `duration_ms` null, 목소리 InJoon).

필드: `id`, `path`, `sha256`, `bytes`, `duration_ms`, `source`, `meta.text`, `meta.voice`.
실제 항목:
- `{"id":"cbf_bd","path":"cheongbaek_flags/cbf_bd.mp3","meta":{"text":"청기 내려","voice":"ko-KR-InJoonNeural"}}`
- `cbf_bd__wd` — text "청기 내리고 백기 내려"
- `cbf_n_bd` — text "청기 내리지 마"

## 2. 정답·채점
- 정답: 행동 순서대로 패드 키 `bu/bd/wu/wd`(패드 6키: bu bd t s wu wd).
- 억제 표기: 항목 id의 `!`(= 클립 `n_`). 예 `!bu`는 "청기 올리지 마" → 그 키를 누르지 않기.
- 복합: `;`로 이은 두 행동. 두 번째 부분은 다른 깃발 색을 쓴다(생성 규칙).

## 3. 규모
- 고정 볼륨 4블록 × 15문항(`defaultVolumes.json`), 풀 크기로 상한. 연습은 2지시짜리 2문제(설정에는 `practice 4`로 남아 있음 — 실제 연습 개수의 최신 값은 코드 `settings` 확인 필요: **미확인**).
- 부정 비율 `negationRatio` 0.15, 복합 비율 `compoundRatio` 0.0(`kindCounts`).
- 시간: `defaultItemSeconds` 4, 연습 25초, 안내 45초; 문항 간격 2.4초, 문장 끝 뒤 응답 창 ≥1.5초(`paceOverrides.json`), 시작 대기 1500 ms.
- 풀: 최소·최대 24개(문법이 닫혀 있음). 일반/데모 차이 없음.
- 근거: `defaultVolumes.json`, `paceOverrides.json`, `tests/activities/streamParity.test.js`("all 24 possible instructions exist and have distinct clip ids").

## 4. 음원
mp3, 목소리 `ko-KR-InJoonNeural`, 파일 `cbf_<…>.mp3`(§1 규칙). 길이 제한 코드 **미확인**. 매니페스트 필수: `id`, `path`, `meta.text`, `meta.voice`. 소음 규칙 없음.

## 5. 균형·제약
- 네 키가 같은 횟수로 쓰이도록 생성, 같은 문장이 연속으로 나오면 다시 뽑음, 복합의 두 번째는 다른 깃발 색.
- 생성기는 파이썬과 같은 난수열을 쓴다(`PyRandom`). 기준 28개 사례로 일치 검사(`streamParity.test.js`).
- 난이도 구분: 없음(코드에 연결 안 됨).

## 6. 채점과의 관계
행동 종류(올려/내려, 청/백), 부정 여부, 복합 여부가 정답 키열과 태그(COR, WRG, OMI, CRJ 등)를 정한다. 활동 점수 공식과 가중치는 공통(설계자 설정). 지속 반응 창 값: 활동 설정 안(`paceOverrides`) — 반응 창 수치 **미확인**(설계자 값).

## 7. 검증 도구
`tests/activities/streamParity.test.js`, `cheongbaekActivity.test.js`, `cheongbaekTagging.test.js`, `tests/audio/assets.test.js`. 새 문제 확인: 24개 문법 밖의 문장은 코드가 받지 않는다 → 문장을 새로 늘리려면 문법(`items.js`) 변경이 필요(코드 변경이라 이번 범위 밖).

## 8. 요청서
- 만들 것: 24개 문장의 mp3(이미 있음). 새 문제를 만들 필요가 있는지는 결정 필요.
- 형식: mp3 24 kHz 모노, 목소리 InJoon, id `cbf_…`, `meta.text`, `meta.voice`.
- 규칙: 위 행동 4개 문법만. 새 문장 종류(예: 3개짜리)는 코드에 없음.
- 예: `cbf_bd`, `cbf_bd__wd`, `cbf_n_bd`.

## 9. 미확인
연습 문제 정확한 개수(코드 설정 값과 변경 이력), 음원 길이 상한, 반응 창 값, 새 문장 종류 추가 시 변경 범위.
