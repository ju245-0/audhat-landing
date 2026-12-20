# 목소리 반응하기 (`voice_reaction`) 문제 규정

폴더 `public/audio/voice_reaction/`. 대본: `src/stimuli/legacy/voice_scripts.regular.json`, `voice_scripts.demo.json`. 공통은 `00_common.md`.

## 1. 자극 하나의 구조
문제 하나 = **대본(script) 하나**(여러 발화의 대화) + 발화마다 목소리 3종의 음원.
- 대본 파일: `{provenance, scripts:{<script_id>:[[화자, 문장], …]}}`. 화자는 `A`/`B`/`C`.
- 음원: 발화 클립 id = `<script_id>_<index>_<voice>`, meta `{script_id, index, voice}`. 안내용 `cue_<voice>`, `guide_<voice>`(meta `{kind, voice}`)가 목소리마다 있음.
- 매니페스트 공통 필드 + 위 meta.

실제 항목(그대로):
- `proto_001` 첫 줄: `["A","이번 주말에 날씨가 좋다고 해서 근처 공원에 가보면 어떨까 싶어."]`
- `demo_001` 첫 줄: `["A","다음 주 금요일이 민지 생일이라서 깜짝 파티를 준비해 보면 어떨까 해."]`
- 클립: `proto_001_0_ko-KR-HyunsuMultilingualNeural` (meta `{"script_id":"proto_001","index":0,"voice":"ko-KR-HyunsuMultilingualNeural"}`, 4871 ms)
- 안내 클립: `cue_ko-KR-HyunsuMultilingualNeural` (meta `{"kind":"cue","voice":"…"}`, 2243 ms)

## 2. 정답
`problemBuilder.js`가 만든다: 화자→목소리를 시드로 섞어 배정하고 기준 화자(reference)를 무작위로 정한다. 정답 `correctAnswer`: `O` = 말하는 사람이 기준 목소리로 바뀜, `X` = 다른 목소리로 바뀜, `null` = 전환 아님. 전환 = 화자가 바뀐 발화. 첫 발화는 절대 전환이 아니다(테스트로 확인). 억제 표기는 없음(`O`/`X` 응답).

## 3. 규모
- 대본: 일반 2개(`proto_001` 12줄, `proto_002` 14줄), 데모 4개(`demo_001`~`004`: 12, 12, 14, 14줄). 전환 수 5, 6, 6, 7, 9, 8.
- 총 문제 수 = 블록 × 블록당 문항 ≤ 사용 가능한 대본 수(넘으면 `RangeError`). provider 기본이 일반+데모를 합쳐 6개.
- 시간: `maxBlocks` 3, `defaultItemSeconds` 45, 문항 고정 6초, 간격 5초, 안내 40초. 발화 사이 500 ms.
- 반응 창: HIT 끝 800 ms, 지연 끝 2500 ms, 마진 200 ms, 예기 150 ms, 중복 1 ms.
- 일반/데모: 대본 파일이 따로이며 풀은 합쳐서 같이 쓴다.

## 4. 음원
mp3. 목소리 3종: `ko-KR-SunHiNeural`, `ko-KR-InJoonNeural`, `ko-KR-HyunsuMultilingualNeural`. 화자가 3명이라 목소리 3종 필요(더 많으면 "not enough voices"). 발화 길이 실제 범위 1629–5480 ms. 매니페스트: 246개(84 일반 + 162 데모). 대본의 **모든 발화 index가 3 목소리 전부** 클립이 있어야 한다. 하나라도 빠지면 그 대본은 provider가 버린다(`usable` 검사). 소음 규칙 없음.

## 5. 균형·제약
화자 변경(전환)이 대본에 있어야 한다는 것 외에 비율 규칙은 코드에서 확인 못 함. 목소리 배정은 시드 셔플(파이썬 기준값과 48문제 일치).

## 6. 채점과의 관계
전환 발화와 정답 `O/X`, 전환 시각(음원 길이로 계산)이 HIT/OMI/WRG/LAT/ANT 태그를 만든다. 발화 길이가 어긋나면 반응 창이 틀어진다.

## 7. 검증 도구
`tests/activities/voiceProblemBuilder.test.js`(파이썬 기준 48문제, `tests/fixtures/python_voice_problem_baseline.json`), `voiceReactionActivity.test.js`, `voiceTagging.test.js`, `tests/stimuli/provider.test.js`(6개 대본 모두 사용 가능), `tests/audio/assets.test.js`. 새 대본 확인: provider 테스트에서 "usable" 대본 수가 늘었는지.

## 8. 요청서
- 만들 것: ① 대본 JSON 항목 `[[화자, 문장],…]`(화자 A/B/C) ② 모든 발화 × 3목소리 mp3 ③ 매니페스트 항목(id `<script_id>_<index>_<voice>`, meta `script_id`, `index`, `voice`).
- 개수: 목표 **미확인**(현재 일반 2 + 데모 4).
- 규칙: 첫 발화는 전환이 아니어야 함, 화자 전환이 있어야 함, 3목소리 클립 완비.
- 줄 수·전환 수 범위: 코드에 강제 없음(현재 12–14줄, 전환 5–9). 출력 예: 위 §1.

## 9. 미확인
권장 줄 수·전환 수 범위, 문장 길이 상한, 대본을 어느 파일(일반/데모)에 둘지의 정책, 새 음원을 매니페스트에 올리는 절차(생성기는 `legacy_python/` 읽기).
