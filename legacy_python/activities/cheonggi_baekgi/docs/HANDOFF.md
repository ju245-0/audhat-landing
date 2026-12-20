# HANDOFF (사람이 해야 할 일)
- [수동 검수] 구간 시각(clauses)은 timing_quality="unverified"다. build_pool 의 --review-sample 출력 목록(문항의 10%)을 Audacity 등으로 열어 onset/offset/predicate_onset이 ±50ms 이내인지 확인하고 결과를 알려줄 것.
- [발음 청취] 생성된 샘플 5개를 들어보고 발음(에프/제이, 한/두/세 번, 누르지 말고/마세요)이 자연스러운지 알려줄 것 (저장소 루트 기준 경로):
  1. data/cheonggi_baekgi/audio/cb_F1_F1.wav  (F1,F1 긍정 2-action)
  2. data/cheonggi_baekgi/audio/cb_F1_nF2.wav  (F1,~F2 마지막 부정)
  3. data/cheonggi_baekgi/audio/cb_F1_nF3_J1.wav  (F1,~F3,J1 3-action 가운데 부정)
  4. data/cheonggi_baekgi/audio/cb_nF1_F1.wav  (~F1,F1 첫 부정)
  5. data/cheonggi_baekgi/audio/cb_nF1_F1_nJ1.wav  (~F1,F1,~J1 부정 2개)
- [검수 도구] python scripts/cheonggi_baekgi_review_tool.py 를 실행하면 표본 15개의 파형 PNG(지시별 onset 초록/predicate 파랑/offset 빨강 세로선)와 시점마다 클릭음을 얹은 wav(onset 1200Hz, predicate 800Hz, offset 400Hz)가 data/cheonggi_baekgi/probe/review/ 에 만들어져 있다(30개 파일). 클릭이 소리 경계와 ±50ms 안에서 맞는지 듣고 알려줄 것.
- [수동 검수 목록] 문항의 10%(150개 중 15개) 구간 시각 표본: data/cheonggi_baekgi/probe/review_sample.json (item, audio_file, 지시별 onset/offset/predicate_onset ms). 오디오 편집기에서 ±50ms 이내인지 확인.
- [생성물] 층화 부분집합 150개 음원은 data/cheonggi_baekgi/audio/, manifest는 data/cheonggi_baekgi/manifest.json (timing_ok 150/150, sha256 검증 통과, manifest 해시는 manifest.json 의 manifest_hash 참고(연습 문항 2개 추가 후 152개)). data/ 는 커밋하지 않았다(재생성: python -m activities.cheonggi_baekgi.build_pool --n 150 --seed 20261008).
- [시연 예제 생성물] `demo_content/cheonggi_baekgi/`에 예제 전용 음원·manifest를 둔다. 기존 문제 풀에 같은 DSL이 없을 때 `activities.cheonggi_baekgi.tts_build.build_pool` 방식으로 만들며, 예제 음성도 InJoon이다. 기존 `data/cheonggi_baekgi/` 음원과 manifest는 수정하지 않는다.

## 실기기 체크리스트 (사람이 실행)
준비: 인터넷 연결, 스피커/헤드폰, 물리 키보드. `python instruction_key_main.py` (남성 목소리 InJoon, 안내 음성은 Edge TTS라 인터넷 필요. 문항 음원은 사전 생성 wav라 세션 중 TTS 요청 없음).
1. [ ] 시작하기 버튼 -> 안내 3문장이 음성으로만 나온다(화면에는 글자 없이 아이콘만) -> 연습 안내 음성 후 연습이 시작된다.
2. [ ] ITI(1초) 동안 빈 화면, 음성이 시작되면 마이크 아이콘만 보인다(글자·진행·정오·입력 표시 없음, 움직임 없음).
3. [ ] 연습 2개: 각 trial 직후 "내 입력 / 정답"이 3초 보이고 사라진다.
4. [ ] 한글 모드와 영문 모드에서 각각 F/J/Space로 같은 결과(판정이 같다)가 나온다. 한글 모드에서 마지막 글자 조합 문제나 무반응이 없다.
5. [ ] F를 길게 눌러도 1번만 입력으로 센다(JSONL의 autorepeat_ignored 증가, key_events press 1회).
6. [ ] 소리가 시작되기 전(ITI 중) 누른 키는 응답에 들어가지 않는다(pre_onset_key_presses).
7. [ ] trial 중 Alt+Tab으로 다른 창으로 전환 -> 그 trial은 invalid(focus_lost)로 저장, 창 복귀 후 다음 trial 진행.
8. [ ] 블록 종료마다 칭찬 음성과 "계속하기"가 나오고, 연습 뒤에는 나오지 않는다. 블록은 2개(config BLOCKS), 블록당 문제 3개(TRIALS_PER_BLOCK).
9. [ ] 끝나면 완료 음성 -> 기분 묻기 -> 결과 표(번호/입력/정답/○×)와 "정답 N / 6"이 나온다. 연습·invalid trial은 표에 없다.
10. [ ] 세션 도중 창을 닫으면 data/cheonggi_baekgi/sessions/<session_id>.jsonl 에 직전 trial까지 남고 현재 trial은 interrupted invalid로 저장된다.
11. [ ] 저장 파일 3개(<session_id>.json/.jsonl/.csv)가 생기고 CSV가 엑셀에서 열린다.
12. [ ] 음원 길이/체감 타이밍: 소리가 끝난 뒤 최소 5초는 입력을 받는다(마지막 입력 후 0.5초 무입력이면 종료, 최대 8초).
   종료 규칙 예시(음성이 끝난 시각 = 0초): 종료 시각 = min(8초, max(5초, 마지막 입력 + 0.5초)).
   - 입력 없음 -> 음성 종료 + 5초에 끝난다(최소 응답 시간).
   - 5.5초에 마지막 입력 -> 5.5 + 0.5 = 6.0이므로 음성 종료 + 6.0초에 끝난다.
   - 7.5초에 마지막 입력 -> 7.5 + 0.5 = 8.0, 상한 8초와 같아 음성 종료 + 8초에 끝난다(end_reason=max).
   - 7.8초에 마지막 입력 -> 8.3이지만 상한에 걸려 + 8초에 끝난다.
   - 참고: 4.5초 이전에 입력하면 4.5 + 0.5 = 5.0 이하라 최소 시간 때문에 항상 + 5초에 끝난다. 입력이 이어지면 그때마다 종료가 0.5초씩 미뤄지되 8초를 넘지 않는다.

## 시연 모드 지시키 누르기 예제 체크리스트
- [ ] 시연 모드(0001)는 기존 연습 문항 뒤, 첫 본 문항 전에 예제 1개를 보여 주고, 예제를 마치면 정답 화면에서 "계속하기"를 눌러 첫 본 문항으로 간다.
- [ ] 정답·사용자 입력 순서가 F, F, Space, 빈칸, Space, J, Enter 키 모양으로 표시되고, 빈칸은 점선 상자다. 예제 문항과 정답 화면에만 작은 "예제" 표시가 보인다.
- [ ] Enter/자동 종료와 회색 입력 점은 본 문항과 같은 방식으로 동작한다. 예제는 맞고 틀림과 무관하게 한 번만 나온다.
- [ ] 예제 기록은 원자료와 상담가 문항 목록에 "예제"로 남지만, 점수·블록 수·청각 요소 점수·추이에는 포함되지 않는다.
- [ ] 일반 모드와 테스트 모드(0000)에서는 예제가 나오지 않는다.

## 그 밖에 사람이 확인할 일
- [텍스트 검토] activities/cheonggi_baekgi/texts.json 의 연습 안내("먼저 연습을 두 번 해볼게요."), 대기 문구, 완료 음성은 SPEC에 없어 임의로 둔 가정값이다. main_notice는 만들어 두었지만 재생하지 않는다.
- [연구·윤리 조건 확인] 현재 저장되는 키 정보: F/J/Space의 press/release 시각과 Qt timestamp, 그 외 키는 횟수만. 키보드 레이아웃 언어 ID(keyboard_info)와 OS/Python/PyQt 버전을 세션에 기록하고 output_device는 아직 수집하지 않는다(null). 이 범위와 데이터 보관 방식이 연구 조건에 맞는지 확인.
- [파라미터 확정] SPEC의 [가정] 값(iti_ms 1000, min/max 응답 5/8초, marker_window 200, rtv_min_n 10, 연습 피드백 3초, 블록당 3문제의 구성 긍정 2-action 1 + 부정 2-action 1 + 부정 3-action 1). end_idle_ms는 사용자 지정 500(SPEC 가정 2000), 블록 2개, 블록당 문제 3개은 activities/cheonggi_baekgi/config.py 에 있다.
- [브랜치] 로컬 브랜치 cheonggi-baekgi 에 모듈별 커밋이 있다(push 안 함). 병합·push는 직접.
- [하루 흐름 연동] 활동 registry에는 등록하지 않았다(PROPOSALS.md 참고).
- [입력 진단] 한글·영문 모드 진단은 완료(scan code 일치). 위 실기기 체크리스트 4번에서 실제 세션으로 한 번 더 확인.
