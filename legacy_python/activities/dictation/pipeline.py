import threading
import time
import winsound
from datetime import datetime
from typing import Callable, Optional

import sounddevice as sd

from activities.dictation.error_classification import classify_trial_errors
from activities.dictation.schema import CounselorReview, Sentence, TrialRecord
from activities.dictation.scoring import compute_order_accuracy_score, compute_sentence_meaning_score
from activities.dictation.semantic import NullSemanticSimilarityJudge, SemanticSimilarityJudge
from activities.dictation.timing import SessionTimer
from activities.dictation.vad import StreamingVAD
from speech.streaming_stt import StreamingSpeechToText
from speech.tts import TextToSpeech

SAMPLE_RATE = 16000
CHUNK_MS = 200  # 스펙 2-1: 100~300ms 단위로 스트리밍
MAX_LISTEN_SEC = 15.0  # VAD가 발화 종료(혹은 시작)를 끝내 감지하지 못할 때의 안전장치
ENTER_MAX_LISTEN_SEC = 60.0  # Enter로 끝내는 녹음의 안전장치(Enter가 끝내 오지 않을 때)
SIGNAL_BEEP_FREQUENCY_HZ = 1000
SIGNAL_BEEP_DURATION_MS = 300

# 문장 제시 직전 안내음. "지금부터 말하세요" 신호음(1000Hz/300ms)과 뚜렷이 구분되도록
# 더 낮고 짧은 톤을 쓴다 - 문장이 예고 없이 갑자기 나오는 느낌을 줄이기 위함.
LISTENING_CUE_FREQUENCY_HZ = 600
LISTENING_CUE_DURATION_MS = 120
LISTENING_CUE_GAP_SEC = 0.5  # 안내음과 문장 사이에 두는 여백


class TrialAborted(Exception):
    """문항 도중 중단(프로그램 stop) 또는 일시정지로 이 시도를 버려야 할 때. 저장하지 않는다."""


def run_trial(
    sentence: Sentence,
    tts: TextToSpeech,
    stt: StreamingSpeechToText,
    session_timer: SessionTimer,
    session_id: str,
    user_id: str,
    trial_index: int,
    block_index: int,
    semantic_judge: Optional[SemanticSimilarityJudge] = None,
    on_listening_start: Optional[Callable[[], None]] = None,
    on_speaking_start: Optional[Callable[[], None]] = None,
    abort_event: Optional[threading.Event] = None,
    enter_event: Optional[threading.Event] = None,
    on_recording_start: Optional[Callable[[], None]] = None,
) -> TrialRecord:
    """문항 1개를 처음부터 끝까지 수행한다.

    TTS 제시(LISTENING) -> 신호음 -> 실시간 마이크 캡처(SPEAKING, 청크 단위로 VAD + STT에
    동시에 흘려보냄) -> VAD가 발화 종료를 감지하면 캡처 종료 -> STT 최종 결과 -> 오류 분석
    (스펙 2, 6, 9). on_listening_start/on_speaking_start는 UI가 화면 상태를 전환할 시점을
    알 수 있도록 하는 훅이다(백그라운드 스레드에서 호출되므로 UI 쪽은 시그널만 emit해야 함).

    enter_event가 주어지면(하루 흐름) 녹음은 문장 음성이 끝난 뒤에 시작하고, 사용자가 Enter를 누르면 끝난다
    (음성이 재생되는 동안 누른 Enter는 무시: 녹음 시작 직전에 이벤트를 비운다). 발화 시작/종료 감지(VAD)는
    반응 시간 측정용으로만 쓰고 녹음을 끝내지 않는다. abort_event가 켜지면 TrialAborted로 이 시도를 버린다.
    """
    semantic_judge = semantic_judge or NullSemanticSimilarityJudge()

    session_elapsed_time_sec = session_timer.session_elapsed_sec()
    session_timer.start_trial()
    trial_start_ts = session_timer.trial_start

    if on_listening_start:
        on_listening_start()
    winsound.Beep(LISTENING_CUE_FREQUENCY_HZ, LISTENING_CUE_DURATION_MS)
    time.sleep(LISTENING_CUE_GAP_SEC)
    tts.speak(sentence.text)
    if abort_event is not None and abort_event.is_set():
        raise TrialAborted()

    winsound.Beep(SIGNAL_BEEP_FREQUENCY_HZ, SIGNAL_BEEP_DURATION_MS)
    if enter_event is not None:
        enter_event.clear()  # 문장이 재생되는 동안 눌린 Enter는 버린다
    if on_recording_start:
        on_recording_start()
    signal_ts = time.perf_counter()
    signal_timestamp = datetime.now().isoformat()
    print("[신호음] 지금 따라 말하세요")
    if on_speaking_start:
        on_speaking_start()

    enter_ts: Optional[float] = None
    speech_start_ts: list[Optional[float]] = [None]
    speech_start_timestamp: list[Optional[str]] = [None]
    speech_end_ts: list[Optional[float]] = [None]
    stopped = threading.Event()

    def on_speech_start(frame_time: float) -> None:
        speech_start_ts[0] = frame_time
        speech_start_timestamp[0] = datetime.now().isoformat()
        print("[VAD] 발화 시작 감지")

    def on_speech_end(frame_time: float) -> None:
        speech_end_ts[0] = frame_time
        if enter_event is None:  # 하루 흐름에서는 Enter가 녹음을 끝낸다
            stopped.set()
        print("[VAD] 발화 종료 감지")

    vad = StreamingVAD(sample_rate=SAMPLE_RATE, on_speech_start=on_speech_start, on_speech_end=on_speech_end)
    stt.start_stream()

    blocksize = int(SAMPLE_RATE * CHUNK_MS / 1000)

    def audio_callback(indata, _frames, _time_info, _status) -> None:
        chunk_time = time.perf_counter()
        chunk_bytes = bytes(indata)
        vad.feed(chunk_bytes, chunk_time)
        stt.feed_chunk(chunk_bytes)

    with sd.InputStream(
        samplerate=SAMPLE_RATE,
        channels=1,
        dtype="int16",
        blocksize=blocksize,
        callback=audio_callback,
    ):
        if abort_event is None and enter_event is None:
            stopped.wait(timeout=MAX_LISTEN_SEC)
        else:  # 통합 모드: stop()/일시정지가 오면 듣기를 바로 끝낸다, Enter가 오면 녹음을 끝낸다(마이크 스트림은 with 블록이 닫는다)
            deadline = time.perf_counter() + (ENTER_MAX_LISTEN_SEC if enter_event is not None else MAX_LISTEN_SEC)
            while not stopped.is_set() and time.perf_counter() < deadline:
                if abort_event is not None and abort_event.is_set():
                    break
                if enter_event is not None and enter_event.is_set():
                    enter_ts = time.perf_counter()
                    break
                stopped.wait(timeout=0.02)

    final_transcript = stt.end_stream()
    if abort_event is not None and abort_event.is_set():
        raise TrialAborted()

    response_delay_sec = (speech_start_ts[0] - signal_ts) if speech_start_ts[0] is not None else None
    if enter_ts is not None:
        trial_end_ts = enter_ts
    else:
        trial_end_ts = speech_end_ts[0] if speech_end_ts[0] is not None else time.perf_counter()
    trial_duration_sec = trial_end_ts - trial_start_ts

    word_level_errors = classify_trial_errors(
        sentence,
        final_transcript.text,
        semantic_judge,
        word_confidences=final_transcript.word_confidences,
    )
    sentence_meaning_score = compute_sentence_meaning_score(len(sentence.words), word_level_errors)
    order_accuracy_score = compute_order_accuracy_score(len(sentence.words), word_level_errors)

    return TrialRecord(
        session_id=session_id,
        user_id=user_id,
        sentence_id=sentence.sentence_id,
        trial_index=trial_index,
        sentence_word_count=sentence.word_count,
        sentence_difficulty_level=sentence.difficulty_level,
        block_index=block_index,
        session_elapsed_time_sec=session_elapsed_time_sec,
        trial_duration_sec=trial_duration_sec,
        signal_timestamp=signal_timestamp,
        speech_start_timestamp=speech_start_timestamp[0],
        response_delay_sec=response_delay_sec,
        original_text=sentence.text,
        stt_text=final_transcript.text,
        word_level_errors=word_level_errors,
        sentence_meaning_score=sentence_meaning_score,
        order_accuracy_score=order_accuracy_score,
        counselor_review=CounselorReview(),
    )
