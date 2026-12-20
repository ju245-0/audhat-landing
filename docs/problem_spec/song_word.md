# 노래 속 단어 찾기 (`song_word`) 문제 규정

폴더 `public/audio/song_word/`(데모는 `public/audio/demo/song_word/<pack>/`). 공통은 `00_common.md`.

## 1. 자극 하나의 구조
문제 하나 = 노래 mp3 한 곡 + 목표 단어가 불리는 시각 목록.
매니페스트 `meta`: `{version, title, target_word, actual_count, verified, target_onsets_ms:[…]}`. provider는 `meta.target_onsets_ms`가 배열이고 bytes>0인 항목만 쓴다.

원본 형식(`legacy_python/demo_content/song_word/<pack>/`, 읽기 전용): `meta.json`(`pack_id, version, title, audio_file, timing_file, duration_ms, target_word, actual_count, verified`) + `timing.json`(`{target_onsets_ms:[…], target_intervals_ms:[[시작,끝],…]}`). README: `actual_count` = onset 개수와 같아야 하고, 시간은 음원 시작(t0)부터의 ms. 옛 파이썬은 `target_words`, `similar_words`, `bpm`, `lyrics`, `suno_prompt`도 받는다(웹 사용 여부 **미확인**).

실제 항목(매니페스트): `apple_like` — 제목 "사과처럼", 목표 "사과", onset 6개, 53960 ms / `blue_whale` — "파란 바다의 고래", "고래", 4개, 43280 ms / `duck_family` — "오리 가족", "오리", 5개, 45960 ms. 모두 `demo_content`. `dev_rabbit_play`는 `excludedStimuli.json`으로 제외.

## 2. 정답
목표 단어가 불리는 시각(`target_onsets_ms`)에 키를 누르는 것이 정답(HIT). 그 밖의 때 누르면 오류. 억제 지시·방해 단어 표기는 웹 매니페스트에 **없음**.

## 3. 규모
- 곡 수: 현재 3곡(전부 데모 묶음). 세션 분량 3블록 × 1곡(`defaultVolumes.json`), 풀 부족 시 `RangeError`. 곡은 풀의 앞에서부터 순서대로(섞지 않음).
- 곡당 약 43–54초. 시간 예산: `defaultItemSeconds` 60, `maxBlocks` 2. 곡 사이 3초, 시작 대기 800 ms.
- 반응 창: HIT 끝 1600 ms, 지연 허용 1400 ms, 다음 목표 마진 200 ms(`songWindowOverrides.json`).
- 일반/데모 차이: 일반(`data`) 곡은 0개 — 풀이 같아 일반 모드도 이 3곡을 쓴다(테스트: 같은 풀).

## 4. 음원
mp3. 노래 길이 상한 **미확인**. 목소리 규칙 없음(곡 자체). 안내 클립 `song_cue_<songId>` "제시어는 {단어}입니다."(SunHi)는 `build_tts_texts.mjs`가 만들어 `flow`에 저장. 소음 규칙 없음.

## 5. 균형·제약
`actual_count`와 onset 개수 일치(원본 README 규정, 웹 코드 검사 여부 **미확인**). 목표 단어 횟수 범위(현재 4–6)·비율 규칙: 코드에 **없음**.

## 6. 채점과의 관계
onset 시각이 HIT 창의 기준이다 → 시간값이 틀리면 정답 채점이 통째로 틀어진다. 키 누름이 창 안이면 HIT, 밖이면 오류/예기.

## 7. 검증 도구
`tests/activities/songWordActivity.test.js`, `tests/stimuli/provider.test.js`, `tests/audio/assets.test.js`.

## 8. 요청서
- 만들 것: 노래 mp3 + `meta.json` + `timing.json`(위 형식), 목표 단어 onset(ms) 정확히.
- 개수: 현재 3곡. 목표 개수 **미확인**.
- 규칙: onset 개수 = `actual_count`, `verified`(사람이 확인했는지), 시간은 음원 처음부터의 ms.
- 출력 예: 위 `apple_like`(목표 "사과", 6회).
- **결정 필요**: 매니페스트 생성기가 `legacy_python/demo_content/`만 읽으므로 새 곡을 어디에 놓을지 정해야 함.

## 9. 미확인
새 곡의 위치와 올리는 절차, 곡 길이·목표 횟수 범위, `verified` 의미의 확인 방법, 일반용 곡 필요 여부.
