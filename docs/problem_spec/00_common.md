# 활동별 문제 규정 — 공통 규칙

작성 근거: `src/`, `public/audio/*/manifest.web.json`, `tools/audio/`, `tests/`를 읽어서 적었다(코드는 바꾸지 않음). 코드·매니페스트·테스트에 없는 것은 "미확인"으로 적었다. 예시 값은 지어내지 않고 실제 항목만 인용한다.

## 1. 파일·폴더 위치
| 종류 | 위치 |
|---|---|
| 음원 + 매니페스트 | `public/audio/<폴더>/` 와 `public/audio/<폴더>/manifest.web.json` |
| 데모용 음원 | `public/audio/demo/<폴더>/…` (매니페스트의 `source: "demo_content"`) |
| 문제 은행(글) | `src/stimuli/legacy/*.json` (받아 말하기·기억하고 답변하기·소음 속 듣기·목소리 반응하기 대본) |
| 자극을 읽는 유일한 입구 | `src/stimuli/provider.js` |
| 매니페스트 생성기 | `tools/audio/build_manifests.mjs` (옛 `legacy_python/` 폴더를 읽기 전용으로 읽음) |
| 음성 합성 텍스트 목록 / 생성 | `tools/audio/build_tts_texts.mjs` → `ttsTexts.json` → `generate_tts.py`(edge-tts) → `ttsGenerated.json` |

활동 ID → 음원 폴더: 폴더 이름은 활동 ID와 같다. **예외 하나**: `instruction_key`(지시키 누르기)의 폴더는 `cheonggi_baekgi`. 이 문자열을 `cheongbaek_flags`(청기백기)에 쓰면 안 된다(CLAUDE.md §3). 안내·보상 음원은 `flow` 폴더.

## 2. 매니페스트 공통 형식 (`tests/audio/assets.test.js`가 검사)
`{manifestVersion, stimulusSetVersion:"legacy-v0", provisional:true, activityId, clips:[…], collisions, unlisted_duplicates}`
- clip 항목: `id`, `path`(상대경로, `..` 금지), `sha256`, `bytes`(0보다 커야 함), `duration_ms`(숫자 또는 null), `source`(`data` | `demo_content`), `meta`(활동마다 다름).
- 한 활동 안에서 `id` 중복 금지, 두 항목이 같은 파일을 가리키면 안 됨.
- `demo_content`는 `demo/` 아래, `data`는 그 밖에 있어야 한다.
- 일반/데모가 같은 id인데 내용이 다르면 데모 쪽 id에 `demo_` 접두사(`collisions`에 기록, 내용이 정말 달라야 함).
- 0바이트 음원은 `public/` 어디에도 있으면 안 된다.
- 한 활동의 매니페스트는 모두 같은 `stimulusSetVersion`을 쓴다.

## 3. 음원 형식 (실제 파일에서 확인)
- 지시키 누르기: `.wav`, PCM 16bit, 모노, 24000 Hz (파일 머리 확인).
- 그 밖의 활동: `.mp3`. `generate_tts.py` 머리말에 "mp3 24 kHz mono"라고 적혀 있음.
- 음성 합성: edge-tts, 기본 rate/pitch(항목에 `rate`·`volume`이 있으면 그 값, 기본 `+0%`). 생성 뒤 크기>0, ffprobe 읽힘, ffmpeg 디코딩, 길이>0을 검사한다. 이미 있는 비어 있지 않은 파일은 덮어쓰지 않는다(텍스트가 바뀌었거나 `--force-ids`일 때만).
- 목소리: 안내·시스템 `ko-KR-SunHiNeural`, 자극 `ko-KR-InJoonNeural`, 목소리 반응하기·소음 속 듣기 웅성거림은 SunHi / InJoon / HyunsuMultilingual(`ko-KR-HyunsuMultilingualNeural`).
- 길이 제한 규칙(코드로 강제하는 것): **미확인**. 길이는 `duration_ms`(없으면 `bytes/6`으로 추정, `clipMs`)로 시간 예산에만 쓰인다.
- 파일 이름 글자: 영문·숫자·밑줄·하이픈만 실제 항목에 있음(한글 파일 이름 없음). 이를 강제하는 검사는 **미확인**.

## 4. 글자 인코딩 / 파일 형식
- JSON·마크다운은 UTF-8(코드가 한글을 그대로 담음). BOM 유무 규칙: **미확인**.
- 한글 텍스트에 줄바꿈·특수 제어문자를 넣는 규칙: **미확인**.

## 5. 일반 모드와 데모 모드
- 매니페스트의 `demoOnly` 표시는 `isEntryAvailable`이 존중하지만 지금 `demoOnly`인 항목은 0개 → 일반·데모가 같은 음원 풀을 본다(`tests/stimuli/provider.test.js` "today regular and demo see the same pool").
- 받아 말하기·기억하고 답변하기는 은행이 `regular` / `demo` 두 묶음으로 분리된다. 목소리 반응하기 대본도 regular/demo 파일이 따로 있고 provider 기본값이 합친다.
- 테스트·시연 모드 설정 화면: 블록 1–20, 블록당 문항 1–60(`modeBehaviors.json`).

## 6. 시간 목표(약 5분)
`src/activities/timeBudget.js`의 `fitVolume`이 `src/config/activityTimeBudget.json`(목표 300초)과 활동별 `maxBlocks`·`defaultItemSeconds`로 블록 수×문항 수를 정한다. 일부 활동은 `defaultVolumes.json`/`defaultVolumesStep7.json`의 고정 값(블록×문항)이 있고 풀 크기로 상한이 걸린다. 활동별 수치는 각 파일 §3에 있다.

## 7. 공통 점검 방법 (새 문제를 넣은 뒤)
1. 매니페스트 다시 만들기: `node tools/audio/build_manifests.mjs` (※ 이 도구는 `legacy_python/` 읽기 전용 원본에서 가져오는 방식 — 새 문제를 어디에 둘지는 활동별 §7 참고).
2. `npm.cmd test -- tests/audio tests/stimuli` 및 활동별 테스트.
3. 금지어·개인정보 검사: `node tools/checkForbiddenWords.mjs`, `node tools/checkPrivacy.mjs`.
(새 자극을 위한 전용 검증 스크립트는 코드에 **없다** — 아래 "미확인 모음" 참고.)

## 8. 미확인 모음 (활동별)
공통
- 음원 길이 상한을 강제하는 코드 없음.
- 한국어 문장 어휘·난이도 기준(음절 수 등)을 강제하는 코드는 없음(받아 말하기 단어 수는 은행에 값이 있을 뿐).
- 새 문제를 넣는 공식 절차(매니페스트 생성기가 `legacy_python/` 폴더만 읽음)의 승인 방식 — 결정 필요.

각 활동의 미확인 항목은 각 파일 마지막 절에 있다.
