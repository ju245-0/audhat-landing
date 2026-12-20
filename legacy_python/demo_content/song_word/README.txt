시연 모드 전용 노래 속 단어 찾기 팩

각 곡은 이 폴더 바로 아래 고유한 하위 폴더 하나에 둡니다. 예:

demo_content/song_word/my_song/
    meta.json
    song.mp3
    timing.json

meta.json 예시:
{
  "pack_id": "my_song",
  "version": "1",
  "title": "곡 제목",
  "audio_file": "song.mp3",
  "timing_file": "timing.json",
  "duration_ms": 41387,
  "target_word": "토끼",
  "actual_count": 5,
  "verified": false
}

timing.json 예시:
{
  "target_onsets_ms": [8491, 21741, 22964, 26115, 34849]
}

시각은 음원이 실제 시작한 시점(t0)부터 목표 단어가 들리기 시작하는 시점까지의 밀리초입니다.
정답 시각 파일은 JSON 객체에 target_onsets_ms 숫자 목록을 넣거나, 숫자 목록만 바로 저장해도 됩니다.
actual_count는 시각 목록의 개수와 같아야 합니다. audio_file과 timing_file은 이 곡 폴더 안의 파일을 가리켜야 합니다.
구간(시작–끝)으로 받은 경우 target_onsets_ms에는 각 구간의 시작 시각을 쓰고,
원래 전체 구간은 target_intervals_ms에 보관해도 됩니다(채점은 시작 시각 기준입니다).

시연 모드는 이 폴더의 팩만 사용합니다. 일반 모드와 테스트 모드(0000)는 audio_packs/song_word/를 그대로 사용합니다.
음원·정답 시각을 검수하기 전에는 verified를 false로 두세요. 완성된 한 곡 팩은 meta.json, 음원, 정답 시간 JSON을 함께 보관/복사하세요.
