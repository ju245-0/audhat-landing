"""지시키 누르기 테스트 공용 도우미(테스트 파일 아님): 가짜 시간/재생/manifest와 세션 진행 도구."""
import heapq
import time

from PyQt5.QtCore import QCoreApplication, QObject, pyqtSignal

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import parse_dsl, stratified_subset

DURATION_MS = 4000


class FakeTime:
    def __init__(self):
        self.now = 0.0
        self._heap, self._seq, self._cancelled = [], 0, set()

    def now_ms(self):
        return self.now

    def call_later(self, delay_ms, fn):
        self._seq += 1
        token = self._seq
        heapq.heappush(self._heap, (self.now + delay_ms, token, fn))
        return token

    def cancel(self, token):
        if token is not None:
            self._cancelled.add(token)

    def advance_to(self, when):
        while self._heap and self._heap[0][0] <= when:
            at, token, fn = heapq.heappop(self._heap)
            if token in self._cancelled:
                continue
            self.now = at
            fn()
        self.now = max(self.now, when)


class FakePlayback(QObject):
    started = pyqtSignal(float)
    finished = pyqtSignal()
    error = pyqtSignal(str)

    def __init__(self):
        super().__init__()
        self.played = []
        self.fail_with = None

    def play(self, dsl):
        self.played.append(dsl)
        if self.fail_with:
            self.error.emit(self.fail_with)

    def preload(self, dsls):
        return []

    def stop(self):
        self.stopped = True

    def reset(self):
        self.stopped = False

    def wait(self, timeout=None):
        pass


class RecordingTTS:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


def _clauses_for(item):
    clauses, cursor = [], 400.0
    for ins in item.instructions:
        clauses.append({"key": ins.key, "count": ins.count, "neg": ins.neg, "onset_ms": cursor,
                        "offset_ms": cursor + 800.0, "predicate_onset_ms": cursor + 500.0})
        cursor += 1200.0
    return clauses


def make_manifest(n=150, seed=3):
    items = {}
    subset = list(stratified_subset(n, seed=seed)) + [parse_dsl(d) for d in config.PRACTICE_ITEMS]
    for item in subset:
        items[item.dsl] = {"item_id": item.item_id, "text": "", "audio_file": f"{item.item_id}.wav",
                           "duration_ms": float(DURATION_MS), "sha256": "x", "clauses": _clauses_for(item),
                           "timing_ok": True, "timing_method": "energy+prefix"}
    return {"manifest_version": 1, "timing_quality": "unverified", "manifest_hash": "testhash",
            "tts": {"voice": "v", "rate": "+0%", "pitch": "+0Hz", "edge_tts_version": "7.2.8"}, "items": items}


def make_window(tmp_path, **kwargs):
    from ui.cheonggi_baekgi.cheonggi_baekgi_window import CheonggiBaekgiWindow

    ft, pb, tts = FakeTime(), FakePlayback(), RecordingTTS()
    window = CheonggiBaekgiWindow(
        tts=tts, manifest=kwargs.pop("manifest", None) or make_manifest(), playback=pb, scheduler=ft, clock=ft,
        sessions_dir=tmp_path / "sessions", seed=kwargs.pop("seed", 7),
        session_id=kwargs.pop("session_id", "S_TEST"),
        output_device_info=kwargs.pop("output_device_info", {"name": "Test Speaker", "bluetooth_guess": False}), **kwargs,
    )
    return window, ft, pb, tts


def pump(window):
    QCoreApplication.processEvents()


def start_session(window):
    window.flow_begin()  # 안내문과 시작 화면은 FlowHost가 맡는다: 활동 본체를 바로 시작한다
    if window._example_speech is not None:
        window._example_speech.wait(5.0)
        deadline = time.monotonic() + 5.0
        while window.controller.state.value == "idle" and time.monotonic() < deadline:
            pump(window)
            time.sleep(0.001)
        assert window.controller.state.value != "idle", "example speech completion did not start the session"


def next_trial(window, ft, pb, presses=(), finish=True):
    """다음 재생 요청까지 진행 -> 소리 시작 -> presses[(key, onset 기준 상대 ms)] 입력 -> trial 종료까지 진행."""
    controller = window.controller
    before = len(pb.played)
    for _ in range(600):
        if len(pb.played) > before:
            break
        ft.advance_to(ft.now + 100)
    assert len(pb.played) == before + 1, "playback was not requested"
    if pb.fail_with:  # 재생 오류는 play() 안에서 error 시그널로 전달되어 trial이 이미 저장되었다
        return
    onset = ft.now + 10
    offset = onset + DURATION_MS
    ft.advance_to(onset)
    pb.started.emit(onset)
    finished = False
    for key, rel in presses:
        t = onset + rel
        if t > offset and not finished:
            ft.advance_to(offset)
            pb.finished.emit()
            finished = True
        ft.advance_to(t)
        window.trial_screen.key_event.emit(key, "press", t, 0)
    if not finished:
        ft.advance_to(max(ft.now, offset))
        pb.finished.emit()
    if finish:
        saved = len(controller.records)
        for _ in range(600):
            if len(controller.records) > saved:
                break
            ft.advance_to(ft.now + 100)


def finish_block(window):
    window.flow_continue_block()  # 블록 종료 화면과 보상 음성은 FlowHost가 맡는다


def correct_presses(item):
    """정답 입력(onset 기준 상대 ms): 200ms 간격."""
    presses, t = [], 600
    for ch in item.target_events:
        presses.append(("SPACE" if ch == "␣" else ch, t))
        t += 200
    return presses


def run_full_session(window, ft, pb, presses_for=None):
    """연습 2 + 본 30 trial 전체를 진행하고 마지막 블록 종료와 완료 음성까지 돌린다."""
    start_session(window)
    plan = window.plan
    for index, planned in enumerate(plan):
        presses = presses_for(planned) if presses_for else correct_presses(planned.item)
        next_trial(window, ft, pb, presses)
        if planned.is_example:
            window.example_screen.continue_button.click()
        last_in_block = index + 1 == len(plan) or plan[index + 1].blockindex != planned.blockindex
        if last_in_block and not planned.is_practice:
            finish_block(window)
    pump(window)
