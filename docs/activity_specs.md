# 활동 8개 사실 정리 (코드·config·주석에서 읽은 사실만)

작성 기준: 2026-12-02 시점의 `src/` 코드와 `src/config/`. 코드에 없는 것은 "unknown"으로 적었다. 값이 `[가정]`/`PROVISIONAL`인 것은 그대로 표시했다. 숫자 가중치는 어디에도 정해지지 않았다.

## 모든 활동 공통

- **자극은 한 번에 소리 한 줄기**다. 동시에 여러 소리를 들려주는 활동은 "소음 속 듣기"(이야기 + 웅성거림)뿐이다. 나머지 7개는 한 번에 하나의 소리만 난다(신호음·확인음은 말 사이에 따로 난다).
- 배경 소음·배경 음악은 "소음 속 듣기"에만 있다(CLAUDE.md도 "기존 활동 배경 소음 금지"). 노래 속 단어 찾기는 노래 자체가 자극이며 따로 깔리는 배경은 없다.
- 화면: 안내문(글 + 키 그림), 상태 문구, 입력 점, 연습 피드백 화면. 어느 활동에도 시각 자극(그림·도형)이 정답 정보로 쓰이지는 않는다 — 코드에서 확인된 시각 요소는 안내·상태 문구와 키 그림이다 (세모/네모 도형이 화면에 나오는지는 unknown: 이 조사에서 화면 코드는 읽지 않았다).
- 입력은 6키 패드(숫자 4 1 5 2 6 3 = bu bd t s wu wd). 말하기·입력형 활동은 음성 인식(기기 내) 또는 키보드.
- 시행 단위 원자료(raw: 키 시각, 소리 시각, 전사 글)만 저장하고 태그는 다시 만든다(재태깅). 보조 태그(MUL, ADI, INP, CRY)는 활동 점수에 영향이 없다.
- 레벨 1~5는 기록·config에만 있고 문항 생성에는 아직 연결되지 않았다(CLAUDE.md §8).
- **② 계산값과 지표는 코드에 미리 정의된 것이 없다.** 설계자가 `calcValueMaps` / `indicatorMaps` 표에 행을 직접 추가한다. 코드가 기본으로 제공하는 것: 내장 값 `trial_count`(유효 시행 수), 값 종류(count / rate / time_ms / other), 그리고 코드로 정의되는 `aggregate`(평균·중앙값·표준편차 of 측정값, 예: `rt_ms`)·`difference`·`stub`(d′, β, PCoT, 전환비용(정확도) = 항상 "미정"). 반응시간 평균·중앙값·SD는 모든 활동의 원자료 지표다(`measures.rt_ms`). 옛 파이썬 지표 목록은 `src/config/activity_indicators.json`(옛 ID 사용; 아래 각 활동 끝에 요약)에 있으나 웹 점수 계산은 이를 읽지 않는다.
- 활동 점수 공식(코드): 100 × (최대 − 총 감점) ÷ 최대, 0~100으로 자름. 최대 = 유효 시행 수 × 맞음 가중치. 감점 = 시행의 각 오류 태그마다 (맞음 가중치 − 그 태그 가중치)의 합[잠정, 겹침 규칙 `sum`]. 미정 태그가 나오면 점수를 계산하지 않음.
- 현재 `activityScoreFlags.json`의 `useProvisionalActivityScoreWeights`는 **true**(화면 확인용 임시 가중치 `activityScoreWeights.demo.json`을 설계자 설정이 없을 때 쓴다; 결정 아님).

## 태그 사전 (활동 공통 정의, `src/scoring_v3/constants.js`, `src/designer/dictionary.js`)

| 태그 | 종류 | 의미(코드 주석 기준) |
|---|---|---|
| COR | 맞음 | 맞게 반응 |
| HIT | 맞음 | 목표(전환·목표 단어)에 시간 안에 맞게 반응 |
| CRJ | 맞음 | 눌러선 안 되는 곳에서 누르지 않음(올바른 기각) |
| OMI | 오류 | 해야 할 반응이 없음(누락) |
| WRG | 오류 | 틀린 반응(틀린 키·틀린 답) |
| COM | 오류 | 하지 말아야 할 반응을 함(금지·무변화 시행에서 반응, 받아 말하기에서는 문장에 없던 단어 추가) |
| LAT | 오류 | 맞았지만 늦음(창 밖) |
| ANT | 오류 | 너무 일찍 누름(예기). 하위: ANT:PREP(자극 시작 전 · 단서/준비 중), ANT:POST(자극 시작 후 150ms 이전) |
| NRS | 오류 | 응답 자체가 없음(시간 초과·"모르겠어요"·빈 입력) |
| SWF | 오류 | 규칙 전환 실패(전환 단서 직후 시행에서 이전 규칙의 키) |
| RMF | 오류 | 규칙 유지 실패(전환 단서가 없었는데 다른 규칙의 키) |
| FLG / DIR / FLD | 오류 | 깃발 색 틀림 / 방향 틀림 / 둘 다 틀림 |
| ORD | 오류 | 순서 틀림(청기백기: 두 키를 거꾸로, 받아 말하기: 단어를 다른 자리에서 말함) |
| SHT | 오류 | 지시한 횟수/키보다 적게 누름 (청기백기: 필요한 키 일부만) |
| INS | 오류 | 지시한 횟수보다 많이 누름 (지시키 누르기) |
| NEG | 오류 | 코드에 이름만 있고 어떤 활동도 쓰지 않음(COM이 대신 쓰임) |
| MUL | 보조 | 같은 판정 대상에서 두 번째 이후 입력 |
| ADI | 보조 | 어느 판정 창에도 속하지 않는 입력(추가 입력) |
| INP | 보조 | 입력 오타일 가능성이 있는 오답(질문 활동) |
| CRY | 보조 | 앞 지시의 반응이 다음 지시 창으로 넘어온 입력(청기백기) |

`CRJ, CRY, MUL, ADI`는 코드에는 이름만 있고 설계자가 정의를 따로 줄 예정이라고 `undecided.js`가 적고 있다 — 위 의미는 각 활동 `tagging.js` 주석에서 읽은 내용이다.

---

## 1. instruction_key — 지시키 누르기 (내부 ID `instruction_key`, 음원 폴더 `cheonggi_baekgi`)

- **제시**: 소리 한 줄기. 한 시행 = 지시 문장 하나("세모를 두 번 누르고, 네모를 누르지 말고 …"). 시행 사이 ITI 1000ms(`instruction_key.settings.json`). 시각: 안내문·상태("문장을 듣고 키를 누르세요"). 배경 소리 없음.
- **할 일/반응**: 문장을 듣고 세모(패드 5=`t`)·네모(패드 2=`s`)를 말한 횟수만큼 누르고, 지시 하나가 끝날 때마다 Space, 문장이 끝나고 다 눌렀으면 Enter. (Space·Enter는 키보드 키이며 6키 패드가 아니다 — [가정].)
- **규칙**: 부정 지시("~를 누르지 마") — 그 키는 누르지 않고 Space만. 횟수 세기(1~3회). 규칙 전환 없음. 지시 개수 2~3개, 부정 최대 2개(3개 지시) 또는 1개(2개 지시), 긍정 최소 1개(`items.js`).
- **구조**: 연습 2문장(`F1,J2`, `~F1,J2`), 연습 뒤 정답 피드백(키 그림 + 표시). 본 시행은 블록 × 블록당 문항(기본값은 `defaultVolumes*.json`에 없음 → 시간 예산 맞춤으로 정함: unknown 구체 수). 시행 끝: `min(소리 끝 + 8s, max(소리 끝 + 5s, 마지막 키 + 500ms))`, Enter는 소리의 마지막 단어 이후·응답키 1회 이상 뒤에만 유효.
- **판정 단위**: 지시 1개. 태그: 맞음 `COR, CRJ` / 오류 `WRG, COM, LAT, SHT, INS` / 보조 `ADI`.
  - 긍정 지시: 맞은 키 수 = 필요 횟수 → COR, 적음 → SHT, 많음 → INS. 다른 키가 섞이면 COR이었을 때 WRG로 바뀌고, SHT/INS면 WRG가 추가된다.
  - 부정 지시: 눌림 없음 → CRJ, 눌림 있음 → COM.
  - COR인데 첫 누름이 COR 창 밖이고 LAT 창 안이면 LAT. 지시 수와 Space 구간 수가 다르면 `alignmentFailed`, 남는 누름은 마지막 지시에 ADI.
  - 측정값: `rt_ms` = 첫 누름 − 그 지시 소리 끝(clause 끝).
- **기준값(현재)**: COR 창 시작·끝, LAT 창 시작·끝 = **null(미정, 시간 기준 적용 안 함)**; 같은 키 중복 입력 무시 30ms(판정 기준).
- **② 계산값/지표**: 코드 정의 없음(설계자가 정의). 옛 지표 ID `flag_game`: activity_score, self_correction_count, first_correct_rate, delimiter_error_count, alignment_failure_rate (설계자 표에는 연결 안 됨).

## 2. cheongbaek_flags — 청기백기

- **제시**: 소리 한 줄기. 시행 = 지시 문장 하나("청기 올려", "백기 올리지 말고 청기 내려" …), 일정 간격으로 이어서 말함(기본 지시 간격 2.4초, 각 지시 창은 문장이 끝난 뒤 최소 1.5초 유지, `paceOverrides.json`). 시작 전 lead-in 1500ms. 종류: 단일 / 복합(두 부분) / 부정+행동 / 순수 부정. 부정 비율 0.15, 복합 비율 0.0(레벨 1 값). 배경 소리 없음. 사용자의 목소리는 녹음하지 않는다.
- **반응**: 4개 깃발 키 — 청 위(bu) 청 아래(bd) 백 위(wu) 백 아래(wd). 다른 패드 키는 답이 아님.
- **규칙**: 부정 지시("올리지 마")는 누르지 않음. 두 가지를 말하면 말한 순서대로. 단순 기억 부담은 짧음(한 지시 안). 규칙 전환 없음.
- **구조**: 연습 4개(정답을 보여줌, 채점 안 함), 기본 4블록 × 15개(`defaultVolumes.json`). 블록 끝 보상 화면.
- **판정 단위**: 지시 1개, 지시 i의 창 = [시작 i, 시작 i+1), 마지막 = 시작 + 창 길이.
  - 키가 순서대로 정확 → COR(여분 입력 = MUL). 누르지 않음 → OMI. 맞는 키 일부만 → SHT[가정]. 순서 뒤바뀜 → ORD. 틀린 깃발/방향/둘 다 → FLG / DIR / FLD. 금지 키를 누름 → COM[가정]. 순수 부정에 누름 → COM, 안 누름 → CRJ. 앞 지시의 빠진 키가 다음 창 시작에서 눌림 → 앞 지시 LAT(맞음·늦음), 뒤 지시에 CRY. 창 밖 입력 → 가장 가까운 지시에 ADI.
  - 맞음 `COR, CRJ` / 오류 `OMI, COM, LAT, FLG, DIR, FLD, ORD, SHT` / 보조 `MUL, ADI, CRY`.
  - 측정값 `rt_ms` = 첫 누름 − 추정 결정 시점("올려/올리지 마"를 가르는 음절 위치로 추정).
- **기준값**: 같은 키 중복 입력 무시 30ms(판정 기준). 반응 창 길이는 지시 간격(진행 설정, 설계자 기준값 표에는 없음).
- **② / 지표**: 코드 정의 없음. 옛 지표: accuracy, accuracy_single/compound/neg_action/pure_neg, negation_violation_rate, early_rate_among_correct, flag_error_rate, direction_error_rate, omission_rate, extra_input_count.

## 3. shape_direction_switch — 모양 방향 바꾸기

- **제시**: 소리 한 줄기. 시행 = [규칙 단서 "모양"/"방향"(선택 시행에서만)] → 준비 시간 0.9초 → 자극 음성("세모 위", "네모 아래" …) → 반응 창 → 간격 0.3초. 배경 없음. 자극 음원이 없는 조합(네모-위 등)은 효과음으로 대체되고 그 시행은 무효 처리.
- **반응**: 모양 규칙이면 세모(t)/네모(s), 방향 규칙이면 위(wu)/아래(wd). 같은 규칙을 새 단서가 나올 때까지 유지.
- **규칙**: **규칙 전환**(핵심). 단서가 같은 규칙을 반복하는 비율 0.3. 블록마다 최소 전환 이벤트 1회(`shapeBlockRules.json`). 단서 사이 시행 수: 고정 4(`cueInterval: fixed4`) 또는 2~5.
- **구조**: 연습 12(모양만 4, 방향만 4, 섞음 4), 정답 표시. 본 시행 기본 3블록 × 12(`defaultVolumes.json`). 
- **판정 단위**: 시행 1개, 창의 첫 키가 결정.
  - 창 시작(150ms)보다 빠름 → `ANT:PREP`(자극 전) / `ANT:POST`(자극 후 150ms 전). 창 끝 뒤 → LAT. 창 안·맞는 키 → COR. 같은 규칙의 틀린 키 → WRG. 다른 규칙의 키: 전환 단서 직후 첫 시행 → SWF, 그 밖 → RMF. 누르지 않음 → OMI. 두 번째 이후 누름 → MUL.
  - 맞음 `COR` / 오류 `OMI, WRG, LAT, ANT:PREP, ANT:POST, SWF, RMF` / 보조 `MUL`.
  - 측정값 `rt_ms` = 첫 누름 − 현재 규칙이 필요로 하는 단어(모양어 또는 방향어)의 시작(음절 분할로 추정[잠정]), `rt_stim_ms` = 자극 시작부터.
- **기준값(현재 유효값)**: 반응 창 시작 150ms(판정 기준), 창 끝 3500ms(진행 설정; 기본 2000을 paceOverrides가 3500으로 늘림).
- **② / 지표**: 코드 정의 없음. 옛 지표: accuracy, accuracy_shape_rule/direction_rule/switch_cue_trials/repeat_cue_trials, switch_cost_rt_ms, switch_cost_accuracy, switch_failure_rate, rule_maintenance_failure_rate, omission_rate, early_count.

## 4. voice_reaction — 목소리 반응하기

- **제시**: 소리 한 줄기(한 번에 한 목소리). 문제 1개 = 대본 1개: 목표(기준) 목소리 들려주기(한 번 다시 듣기 가능) → 신호음(200ms) → 발화들이 500ms 간격으로 이어짐(목소리 풀 3개: SunHi / InJoon / HyunsuMultilingual) → 마지막 발화 뒤 대기 → 문제 사이 5초. 배경 없음.
- **반응**: O(패드 5=`t`) = 목표 목소리로 바뀜, X(패드 2=`s`) = 다른 목소리로 바뀜, 바뀌지 않으면 누르지 않음. 녹음 없음.
- **규칙**: 목소리 정체를 기억(기준 목소리와 비교), "바뀌지 않으면 누르지 마" 규칙(무변화 발화에서 누르면 COM). 규칙 전환 없음.
- **구조**: 연습 unknown(안내 후 바로 문제; 연습 코드는 읽지 않음), 블록 수·문항 수는 시간 예산에서 맞춤(`maxBlocks 3`).
- **판정 단위**: 발화 1개. 전환 발화(목소리가 바뀜)에서: 창 안 누름 없음 → OMI, 맞는 답이 HIT 창 안 → HIT, LAT 창 안 → LAT, 틀린 답 → WRG(+늦었으면 LAT). 비전환 발화(첫 발화 포함)에서: 창 안 누름 → COM, 없음 → CRJ. 창 끝은 `다음 발화 시작 − 200ms`를 넘지 않음.
  - 맞음 `HIT, CRJ` / 오류 `OMI, WRG, COM, LAT` / 보조 `MUL, ADI`.
  - 측정값 `rt_ms`(발화 시작 기준 첫 누름).
- **기준값(현재 유효값)**: HIT 창 끝 800ms(판정), LAT 창 끝 2500ms(진행; 기본 1300을 paceOverrides가 늘림), 다음 발화 앞 여유 200ms(판정), 예기 의심 150ms(판정), 중복 입력 간격 1ms(판정).
- **② / 지표**: 코드 정의 없음. 옛 지표: hit_rate, late_rate, omission_rate, wrong_key_rate, false_alarm_rate.

## 5. song_word — 노래 속 단어 찾기

- **제시**: 소리 한 줄기(노래). 곡마다 화면에 찾을 단어를 알려 줌. 노래 자체가 자극이며 다른 배경은 없음. 곡 사이 3초, 시작 전 800ms. 곡 목록은 provider에서 오고 `dev_rabbit_play`는 제외(`excludedStimuli.json`).
- **반응**: 목표 단어가 들릴 때마다 Space.
- **규칙**: 한 노래에서 같은 단어를 여러 번 찾아 누름(지속 주의). 부정·전환 없음.
- **구조**: 연습 없음, 기본 3블록 × 1곡(`defaultVolumes.json`). 곡 뒤 개수 보고(typed 숫자)는 이 판정에 포함되지 않음.
- **판정 단위**: 목표 단어 등장 1회. 시작~HIT 끝 안 첫 누름 → HIT, 그 뒤 ~LAT 허용 안 → LAT, 창 안 없음 → OMI, 같은 창 두 번째 이후 → MUL, 어느 창에도 안 속함 → 가장 가까운 앞 목표에 ADI. 각 창 끝은 `다음 목표 시작 − 200ms`를 넘지 않음.
  - 맞음 `HIT` / 오류 `OMI, LAT` / 보조 `MUL, ADI`. 측정값 `rt_ms`.
- **기준값(현재 유효값)**: HIT 창 끝 1600ms(판정), LAT 허용 +1400ms(진행; 기본 700), 다음 목표 앞 여유 200ms(판정).
- **② / 지표**: 코드 정의 없음. 옛 지표: hit_rate, late_rate, omission_rate, extra_input_count, report_accuracy, rt_hit_median, rt_late_median.

## 6. recall_answer — 기억하고 답변하기

- **제시**: 소리 한 줄기. 이야기 1개: 신호음 880Hz → 이야기 → 1초 → 질문 2개(두 번째 앞에 "다음 질문입니다.", 신호음 1320Hz 160ms). 배경 없음.
- **반응**: 말(기기 내 음성 인식) 또는 키보드 입력 후 Enter(또는 화면 버튼). 질문 끝부터 10초 안에 답, 시간이 지나면 자동 제출.
- **규칙**: 들은 내용을 기억해 질문에 답함(작업기억 부담 큼). 답이 여러 개면 쉼표로. 부정·전환 없음.
- **구조**: 연습 없음, 기본 5블록 × 1이야기(`defaultVolumesStep7.json`) = 질문 10개.
- **판정 단위**: 질문의 답 단위 1개. 맞음 → COR. 틀림 → WRG(`attrs.errorType`: pending_synonym / pre_change / cross_info / mentioned_other / input_error_candidate / spelling_similar_unclassified / not_mentioned; `input_error_candidate`는 INP 보조 태그 추가). 응답 없음("모르겠어요"·시간 초과) → 모든 단위 OMI + NRS. 인식 엔진 오류로 아무것도 못 들었으면 무효.
  - 맞음 `COR` / 오류 `WRG, OMI, NRS` / 보조 `INP`. 측정값 `rt_ms`(키보드 지연 또는 말 시작 근사).
- **기준값**: 답변 제한 시간 10초(진행 설정). 철자 거리 등 매칭 상수는 코드 안 상수(설계자 표에 없음).
- **② / 지표**: 코드 정의 없음. 옛 지표(`memory_answer`): accuracy_fact, accuracy_inference, no_response_rate.

## 7. listening_in_noise — 소음 속 듣기

- **제시**: **동시에 여러 소리**: 이야기(InJoon 목소리) 아래에 웅성거림(babble: 2명, SunHi + HyunsuMultilingual, 신호 대 소음 10 dB, 이야기 앞 1500ms·뒤 800ms 소음, 말 사이 150~600ms 쉼, 매 재생마다 새로 섞음). 질문은 소음 없이. 나머지 흐름은 기억하고 답변하기와 동일(신호음 880/1320Hz, 질문 2개).
- **반응·규칙·구조**: 기억하고 답변하기와 같음(말/입력, 10초, Enter). 연습 없음. 기본 5블록 × 1이야기(현재 지문 3개 한정이라 실제 풀이 더 작을 수 있음; `defaultVolumesStep7.json` 설명).
- **판정 단위**: 기억하고 답변하기와 같은 규칙(다른 채점기 `listeningInNoise.js`; 오류 유형은 전체 하나 `error_type`만 제공). 옛 지표 `listening_in_noise`: accuracy, accuracy_changed_info, no_response_rate, pre_change_rate, cross_info_rate.
  - 맞음 `COR` / 오류 `WRG, OMI, NRS` / 보조 `INP`.
- **기준값**: 답변 제한 10초(진행 설정). 소음 수준(SNR 10 dB)은 config(`listening_in_noise.settings.json`)이며 설계자 표에는 없음.

## 8. dictation — 받아 말하기

- **제시**: 소리 한 줄기. 문장당: 신호음 600Hz(120ms) → 0.5초 → 문장(한 번만) → 신호음 1000Hz(300ms) → 따라 말하기. 문장 사이 1000ms. 배경 없음.
- **반응**: 신호음 뒤 들은 문장을 그대로 말함(기기 내 음성 인식, 인식기는 신호음 뒤에 시작) 또는 키보드 입력 → Enter. 최대 대기 `maxListenS`(기본 20초, `inputMethod.json`).
- **규칙**: 들은 문장을 기억해 그대로 반복(작업기억 부담). 부정·전환 없음.
- **구조**: 연습 없음, 기본 4블록 × 5문장 = 20문장(`defaultVolumesStep7.json`), 옛 균형 순서(난이도 섞임).
- **판정 단위**: 원문 단어 1개 + 끼어든 단어 1개당 1단위. 맞게 말함 또는 발음이 비슷/표준발음 같음 → COR(`attrs.matchKind`), 빠짐 → OMI, 무관한 단어로 대체 → WRG(`subType: unrelated`), 다른 자리에서 말함 → ORD, 원문에 없는 단어 → COM(추가 단위), 응답 전혀 없음 → 모든 단어 OMI + NRS. 엔진 오류면 무효.
  - 맞음 `COR` / 오류 `OMI, WRG, COM, ORD, NRS` / 보조 없음.
  - 측정값 `rt_ms`(근사).
- **기준값**: 설계자 표에 등록된 기준값 없음. 음운 유사도 비율 0.4 등은 코드 상수.
- **② / 지표**: 코드 정의 없음. 옛 지표(`repeat_say`): word_accuracy, sentence_exact, wer_pooled, wer_sentence_mean, stt_hold_rate.

---

## 요약: 태그 수

| 활동 | 맞음 | 오류 | 보조 | 태그 합 | 점수표 행(맞음 1 + 오류) |
|---|---|---|---|---|---|
| instruction_key | 2 | 5 | 1 | 8 | 6 |
| cheongbaek_flags | 2 | 8 | 3 | 13 | 9 |
| shape_direction_switch | 1 | 7 | 1 | 9 | 8 |
| voice_reaction | 2 | 4 | 2 | 8 | 5 |
| song_word | 1 | 2 | 2 | 5 | 3 |
| recall_answer | 1 | 3 | 1 | 5 | 4 |
| listening_in_noise | 1 | 3 | 1 | 5 | 4 |
| dictation | 1 | 5 | 0 | 6 | 6 |
| 합계 | | | | 59 | 45 |

## 모르는 것(unknown)

- 화면에 도형·그림이 실제로 나오는지, 연습 화면 구성(화면 코드는 읽지 않음).
- 지시키 누르기·목소리 반응하기의 정확한 블록 수/문항 수(config에 기본 볼륨 없음 → 시간 예산 맞춤으로 정해짐).
- 목소리 반응하기의 연습 유무.
- 레벨 1~5 표(문항 생성에 연결되지 않음).
