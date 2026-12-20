# 새 노래(Suno) 팩 넣는 방법

1. `audio_packs/song_word/<곡_id>/` 폴더를 만들고 음원(mp3)과 단어 시작 시각 파일(사용자 도구의 출력), `meta.json`을 넣는다.
2. `meta.json` 예:
```json
{
  "pack_id": "my_song_1", "version": "1", "title": "곡 이름", "audio_file": "song.mp3", "timing_file": "words.json",
  "target_word": "사과", "target_words": ["사과"], "similar_words": ["사자"], "bpm": 90,
  "lyrics": "가사 전체 문자열(선택)", "duration_ms": 53960, "verified": true
}
```
3. `words.json`은 가사 단어마다 시작 시각을 적은 목록이면 된다(도구 출력 그대로):
   `[{"word": "파란", "start": 1.0}, {"word": "사과가", "start": 3.58}, ...]` 또는 `{"duration_ms": 60000, "words": [...]}`
   시각 키는 `onset_ms`/`start_ms`(밀리초) 또는 `onset`/`start`/`time`(초). 단위를 못 박으려면 meta에 `"timing_unit": "ms"`(또는 `"s"`).
   `target_words`로 시작하는 단어가 정답 시각, `similar_words`로 시작하는 단어는 비슷한 소리(참고용)로 모인다. 제시어가 2개(레벨 4~5)이면 `target_words`에 둘을 넣는다.
4. 기존 형식(`target_onsets_ms` 숫자 목록)도 그대로 받는다.
5. 앱을 켜면 폴더가 자동으로 목록에 들어간다. 검증은 `activities/song_word/pack.py`(정답 간격 경고는 v2 안전 규칙 기준).
6. `verified: true`는 시작 시각을 사람이 귀로 확인한 뒤에만 적는다(기존 규칙).

곡 난이도 축(제시어 수, 비슷한 소리 단어 수, BPM)은 팩의 `target_words`, `similar_words`, `bpm`에 기록되고, 레벨별 곡 고르기는 개인화가 정해진 뒤에 연결한다.
