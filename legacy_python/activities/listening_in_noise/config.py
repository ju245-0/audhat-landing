"""소음 속 듣기(선택적 주의력) 설정. 값이 [TBD]/[가정]이면 확정 전이다. 소음 수준(화자 수, SNR)은 config/difficulty.json 레벨표가 정한다."""
ACTIVITY_ID = "listening_in_noise"
DISPLAY_NAME = "소음 속 듣기"
RECORD_TYPE = "listening_in_noise_trial"
SCORING_VERSION = "lin-0.1"

PASSAGE_VOICE = "ko-KR-InJoonNeural"

# 소음(babble). 여러 TTS 문장을 겹쳐서 만든다. 소음 내용은 지문과 무관한 일상 문장뿐이다("비슷한 정보" 선택지 없음).
BABBLE = {
    "talkers": 2,  # 동시에 말하는 소음 화자 수 (레벨이 덮어쓴다)
    "snr_db": 10,  # 지문 음량 - 소음 음량(dB). 클수록 쉽다 (레벨이 덮어쓴다)
    "voices": ["ko-KR-SunHiNeural", "ko-KR-HyunsuMultilingualNeural"],  # 지문 목소리(PASSAGE_VOICE)를 넣으면 안 된다
    "seed": None,  # 재현이 필요할 때만 고정한다. None이면 재생할 때마다 새 소음
}
BABBLE_LEAD_IN_MS = 1500  # 지문 시작 전에 소음만 먼저 들려 주는 시간 [가정]
BABBLE_TAIL_MS = 800  # 지문이 끝난 뒤 소음이 이어지는 시간 [가정]
BABBLE_GAP_MS = (150, 600)  # 한 화자의 문장 사이 쉼 범위 [가정]
LOUDNESS_METHOD = "rms"  # 합치기 전에 지문과 소음을 RMS로 맞춘다(ITU-R BS.1770 같은 가중 측정은 쓰지 않음) [가정]
TARGET_RMS_DBFS = -23.0  # 정규화 목표 [가정]
PEAK_LIMIT = 0.98  # 합친 뒤 클리핑 방지 상한(전체를 같은 비율로 줄여 SNR을 보존한다)

# 지문 난이도는 고정(기억하고 답변하기 L3 구조). 레벨표의 fixed_params 참조.
SAMPLE_RATE = 24000
ANSWER_WINDOW_S = 10  # 질문 답변 제한 시간(기억하고 답변하기와 같다)
SAMPLE_PASSAGES_FILE = "passages.sample.json"
# 지문 출처: "sample"(검토 전 샘플 3개) 또는 "content_v2"(content/listening_in_noise_v2/passages.json, 사용자 검토 뒤에 바꾼다)
PASSAGE_SOURCE = "sample"
CONTENT_V2_FILE = "content/listening_in_noise_v2/passages.json"
BABBLE_SENTENCES_FILE = "babble_sentences.json"
