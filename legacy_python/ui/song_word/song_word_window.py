"""노래 속 단어 찾기 사용자 화면.

문제 1개 = 노래 1곡을 들으며 목표 단어에 Space로 반응 + 사후 보고("목표 단어가 몇 번 나왔나요?").
블록 수와 블록당 문제 수만큼 곡을 이어서 진행한다(곡은 audio_packs/song_word/ 의 음원 팩에서 가져오고, 모자라면 되풀이한다).
시작 화면·안내문·블록 종료 화면·보상 음성은 하루 흐름(FlowHost)이 맡고, 이 창은 flow_* 훅을 구현한다.

시간 기준 t0는 오디오가 실제로 시작된 시각(AudioPlayer의 onset, 재생 호출 시각이 아님)이다. 모든 키 입력은 t0 기준 ms로 저장한다.
Space가 아닌 키는 미배정 입력(UNA)으로 따로 보관한다. 키 입력은 공통 규칙(누르는 순간 1회, 자동 반복 무시)을 쓴다.
정답 횟수와 반응 결과는 보고 제출 전에 어디에도 나오지 않는다.
"""
from __future__ import annotations

import threading
import time
from typing import Optional

from PyQt5.QtCore import QRegExp, Qt, QThread, pyqtSignal
from PyQt5.QtGui import QRegExpValidator
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QLineEdit, QPushButton, QStackedWidget, QVBoxLayout, QWidget

from activities.song_word.pack import SongPack
from activities.song_word.report import ReportInput, parse_report
from core.flow.pause import PauseControl
from core.integration.config import SONG_CUE_TEXT
from ui.flow.key_gate import GlobalKeyFilter
from ui.typography import set_font
from ui.wrap_label import WrapLabel

ACTIVITY_DISPLAY_NAME = "노래 속 단어 찾기"
DEFAULT_GRACE_MS = 1200  # 반응 창 + 늦은 구간 폭(config 값이 있으면 그 합을 쓴다)
REPORT_QUESTION = "목표 단어가 몇 번 나왔나요?"
REPORT_HINT = "0 이상의 숫자를 입력해 주세요."
RESTART_TAG = "재시작"


def key_name(key: int, text: str = "") -> str:
    if key == Qt.Key_Space:
        return "SPACE"
    for name in dir(Qt):
        if name.startswith("Key_") and getattr(Qt, name) == key:
            return name[4:].upper()
    return text or str(key)


class SongPlaybackWorker(QThread):
    """음원 재생(블로킹)을 GUI 스레드 밖에서 돌린다. 재생 후 graceMs 더 기다린 뒤 done을 낸다."""

    onset = pyqtSignal(float)  # 오디오 실제 시작 시각(perf_counter 초)
    playback_finished = pyqtSignal()
    done = pyqtSignal()
    failed = pyqtSignal(str)

    def __init__(self, pack: SongPack, grace_ms: float, audio_player=None, parent=None, on_play_start=None,
                 cue_text: Optional[str] = None, cue_speaker=None):
        super().__init__(parent)
        self.cue_text, self.cue_speaker = cue_text, cue_speaker  # 노래가 시작되기 전에 읽어 주는 제시어 안내(시스템 음성)
        self.pack, self.grace_ms, self.audio_player = pack, grace_ms, audio_player
        self.on_play_start = on_play_start  # 재생을 부르기 직전에 입력 수집을 시작하는 콜백(이 스레드에서 바로 호출)
        self._stop = threading.Event()
        self._player = None
        self.t0: Optional[float] = None

    def stop(self) -> None:
        self._stop.set()
        player = self._player
        if player is not None and hasattr(player, "stop"):
            player.stop()  # 재생 중인 소리를 바로 끊는다

    def _on_onset(self, onset_ts: float) -> None:
        self.t0 = onset_ts
        self.onset.emit(onset_ts)

    def run(self) -> None:
        try:
            if self.cue_text and self.cue_speaker is not None:
                try:
                    self.cue_speaker(self.cue_text)  # 끝날 때까지 기다린다. 일시정지로 끊기면 stop()이 불려 아래에서 멈춘다
                except Exception:  # noqa: BLE001 - 제시어 음성이 안 나와도 활동은 계속한다
                    pass
                if self._stop.is_set():
                    return
            if self.on_play_start is not None:
                self.on_play_start()
            if self.pack.audio_path is not None:
                player = self.audio_player
                if player is None:
                    from activities.voice_reaction.audio_player import AudioPlayer  # 다른 버튼 활동이 쓰는 오디오 실제 시작 시각 측정 방식

                    player = AudioPlayer()
                self._player = player
                if hasattr(player, "reset"):
                    player.reset()
                player.preload(str(self.pack.audio_path))
                if not self._stop.is_set():
                    player.play(str(self.pack.audio_path), on_onset=self._on_onset)
            else:  # 음원이 없는 임시 팩: 시간만 흐른다
                self._on_onset(time.perf_counter())
                self._stop.wait(self.pack.duration_ms / 1000)
        except Exception as error:  # noqa: BLE001
            if not self._stop.is_set():
                self.failed.emit(f"{type(error).__name__}: {error}")
            return
        if self._stop.is_set():
            return
        self.playback_finished.emit()
        self._stop.wait(self.grace_ms / 1000)
        if not self._stop.is_set():
            self.done.emit()


class SongWordWindow(QWidget):
    activity_completed = pyqtSignal(list)  # [{"pack", "presses", "report", "t0", "tags"} ...] 문제 순서대로
    aborted = pyqtSignal(str)
    flow_block_completed = pyqtSignal(int, int)
    flow_item_recorded = pyqtSignal(dict)

    def __init__(self, packs, grace_ms: Optional[float] = None, audio_player=None, parent=None, *, blocks: int = 1,
                 problems_per_block: int = 1, cue_speaker=None):
        super().__init__(parent)
        self.cue_speaker = cue_speaker  # 곡이 시작되기 전에 "제시어는 {목표 단어}입니다."를 읽는 함수(없으면 읽지 않는다)
        self.packs: list[SongPack] = list(packs) if isinstance(packs, (list, tuple)) else [packs]
        if not self.packs:
            raise ValueError("at least one song pack is required")
        self.problems_per_block = problems_per_block
        # 요청한 문제 수가 곡 수보다 많으면 가능한 만큼만 출제한다(되풀이하지 않는다)
        requested = blocks * problems_per_block
        self.planned_problems = min(requested, len(self.packs))
        self.blocks = -(-self.planned_problems // problems_per_block)
        self.shortfall_warning = (f"음원 팩이 {len(self.packs)}개라 요청한 {requested}문제 중 {self.planned_problems}문제만 출제합니다."
                                  if requested > len(self.packs) else None)
        self.grace_ms = DEFAULT_GRACE_MS if grace_ms is None else grace_ms
        self.audio_player = audio_player
        self.worker: Optional[SongPlaybackWorker] = None
        self.pause_control = PauseControl()
        self._problem_index = -1
        self._pack: SongPack = self.packs[0]
        self._presses: list[tuple[str, float]] = []  # (키 이름, perf_counter 시각)
        self._t0: Optional[float] = None
        self._listening = False
        self._began = False
        self._done = False
        self._aborted = False
        self._restarted = False
        self._in_report = False
        self._skip_next = False
        self._results: list[dict] = []
        self.report_text: Optional[str] = None
        self.setWindowTitle(f"AUDHAT - {ACTIVITY_DISPLAY_NAME}")
        self.resize(480, 640)
        self.setFocusPolicy(Qt.StrongFocus)
        layout = QVBoxLayout(self)
        self.stack = QStackedWidget()
        layout.addWidget(self.stack)
        self.play_screen = self._build_play()
        self.report_screen = self._build_report()
        self.wait_screen = QWidget()  # 블록 종료 화면은 FlowHost가 덮어 보여 준다(글자 없음)
        for screen in (self.play_screen, self.report_screen, self.wait_screen):
            self.stack.addWidget(screen)
        self.stack.setCurrentWidget(self.play_screen)
        self._key_filter = GlobalKeyFilter(self._on_key, receiver=self, parent=self, ignore_modifiers=True)
        self._key_filter.install()

    @property
    def pack(self) -> SongPack:
        return self._pack

    def pack_for(self, problem_index: int) -> SongPack:
        return self.packs[problem_index % len(self.packs)]

    # ------------------------------------------------------------ 화면
    @staticmethod
    def _label(text: str, role: str = "body", bold: bool = False) -> QLabel:
        label = WrapLabel(text)
        label.setAlignment(Qt.AlignCenter)
        set_font(label, role, bold)
        return label

    def _build_play(self) -> QWidget:
        page = QWidget()
        box = QVBoxLayout(page)
        box.addStretch(1)
        box.addWidget(self._label("노래를 듣고 있어요", "heading", True))
        self.target_label = self._label("", "title", True)
        box.addWidget(self.target_label)
        box.addWidget(self._label("목표 단어가 들리면 Space를 눌러요.", "body"))  # 중간에 정답·피드백은 보여주지 않는다
        box.addStretch(1)
        return page

    def _build_report(self) -> QWidget:
        page = QWidget()
        box = QVBoxLayout(page)
        box.addStretch(1)
        box.addWidget(self._label(REPORT_QUESTION, "title", True))
        self.report_input = QLineEdit()
        self.report_input.setAlignment(Qt.AlignCenter)
        self.report_input.setValidator(QRegExpValidator(QRegExp(r"\d{0,3}")))  # 0 이상의 정수만 입력되게 한다
        self.report_input.setPlaceholderText("숫자")
        box.addWidget(self.report_input)
        box.addWidget(self._label(REPORT_HINT, "small"))
        row = QHBoxLayout()
        self.submit_button = QPushButton("제출")
        self.skip_button = QPushButton("모르겠어요 / 건너뛰기")
        self.submit_button.clicked.connect(self._on_submit)
        self.skip_button.clicked.connect(self._on_skip)
        self.report_input.returnPressed.connect(self._on_submit)
        row.addWidget(self.submit_button)
        row.addWidget(self.skip_button)
        box.addLayout(row)
        box.addStretch(1)
        return page

    # ------------------------------------------------------------ FlowHost 훅
    def flow_begin(self) -> None:
        if self._began:
            return
        self._began = True
        self._start_problem(0)

    def flow_continue_block(self) -> None:
        if self._problem_index + 1 >= self.planned_problems:
            self._finish_all()
        else:
            self._start_problem(self._problem_index + 1)

    def flow_pause(self) -> None:
        self.pause_control.pause()
        self._listening = False
        if self.worker is not None:
            self.worker.stop()

    def flow_resume(self) -> None:
        self.pause_control.resume()
        if self._began and not self._done and not self._aborted and not self._in_report and self.stack.currentWidget() is self.play_screen:
            self._restarted = True  # 재생 중이던 문제는 처음부터 다시 재생한다
            self._begin_playback()
        self.setFocus()

    def flow_skip_item(self) -> None:
        if not self._began or self._done or self._aborted or self.stack.currentWidget() is self.wait_screen:
            return
        self._listening = False
        if self.worker is not None:
            self.worker.stop()
        self._record_problem(None, skipped=True)

    # ------------------------------------------------------------ 진행
    def _start_problem(self, index: int) -> None:
        self._problem_index = index
        self._pack = self.pack_for(index)
        self.target_label.setText(f"목표 단어: {self._pack.target_word}")
        self._restarted = False
        self._in_report = False
        self._begin_playback()

    def _begin_playback(self) -> None:
        self.stack.setCurrentWidget(self.play_screen)
        self.setFocus()
        self._presses.clear()
        self._t0 = None
        cue = SONG_CUE_TEXT.format(word=self._pack.target_word) if self.cue_speaker is not None and self._pack.target_word else None
        self.worker = SongPlaybackWorker(self._pack, self.grace_ms, self.audio_player, on_play_start=self._begin_listening,
                                         cue_text=cue, cue_speaker=self.cue_speaker)
        self.worker.onset.connect(self._on_onset)
        self.worker.done.connect(self._on_playback_done)
        self.worker.failed.connect(self._on_failed)
        self.worker.start()

    def _begin_listening(self) -> None:
        self._presses.clear()
        self._listening = True

    def _on_onset(self, onset_ts: float) -> None:
        self._t0 = onset_ts

    def _on_playback_done(self) -> None:
        self._listening = False
        if self._aborted or self.pause_control.paused:
            return
        self._in_report = True
        self.report_input.clear()
        self.stack.setCurrentWidget(self.report_screen)  # 사후 보고는 반응 결과·정답 횟수를 보여 주기 전에 묻는다
        self.report_input.setFocus()

    def _on_failed(self, reason: str) -> None:
        self._listening = False
        if self.pause_control.paused:
            return
        self._abort(f"playback failed: {reason}")

    def record_key(self, name: str, ts: float) -> None:
        """키 입력 기록(오디오 실제 시작 시각 기준 변환은 마지막에). 테스트와 키 필터가 함께 쓴다."""
        if self._listening:
            self._presses.append((name, ts))

    def _on_key(self, key: int, text: str, press_ts: float) -> bool:
        if self._listening:
            self.record_key(key_name(key, text), press_ts)
        return False

    def _on_submit(self) -> None:
        text = self.report_input.text()
        if not text.strip():
            return  # 비어 있으면 건너뛰기 버튼을 쓰게 한다
        self._complete(parse_report(text))

    def _on_skip(self) -> None:
        self._complete(parse_report(None, skipped=True))

    def submit_report(self, text: Optional[str], skipped: bool = False) -> None:
        """화면 없이 보고를 제출한다(테스트·자동화용)."""
        self._complete(parse_report(text, skipped=skipped))

    def _complete(self, report: ReportInput) -> None:
        if self._done or self._aborted or not self._in_report:
            return
        self._record_problem(report)

    def _record_problem(self, report: Optional[ReportInput], skipped: bool = False) -> None:
        self._in_report = False
        t0 = self._t0 if self._t0 is not None else (self.worker.t0 if self.worker else None)
        presses = [] if (t0 is None or skipped) else [{"t_ms": (ts - t0) * 1000.0, "key": name} for name, ts in self._presses]
        tags = [RESTART_TAG] if self._restarted else []
        entry = {"pack": self._pack, "presses": presses, "report": None if skipped else report.to_dict(), "t0": t0,
                 "tags": tags, "skipped": skipped}
        self._results.append(entry)
        block = self._problem_index // self.problems_per_block + 1
        item = {"block": block, "stimulus": self._pack.pack_id, "tags": tags}
        if skipped:
            item["value"] = "skip"
        else:
            reported = entry["report"].get("reported") if entry["report"] else None
            item.update({"response": "" if reported is None else str(reported), "rt_ms": presses[0]["t_ms"] if presses else None,
                         "outcome": "recorded"})
        if not self._pack.verified:
            item["note"] = "검증 전"  # 사람이 목표 시각을 확인하기 전의 곡: 일반 기록으로 집계하고 표시만 한다
        self.flow_item_recorded.emit(item)
        self.stack.setCurrentWidget(self.wait_screen)
        # 블록의 마지막 문제이면(또는 마지막 문제이면) 블록 종료를 알린다
        last_in_block = (self._problem_index + 1) % self.problems_per_block == 0 or self._problem_index + 1 >= self.planned_problems
        if last_in_block:
            self.flow_block_completed.emit(block, self.blocks)
        else:
            self._start_problem(self._problem_index + 1)

    def _finish_all(self) -> None:
        if self._done or self._aborted:
            return
        self._done = True
        self._key_filter.remove()
        self.activity_completed.emit(list(self._results))

    # ------------------------------------------------------------ 중단 · 정리
    def _abort(self, reason: str) -> None:
        if self._aborted or self._done:
            return
        self._aborted = True
        self._listening = False
        self._key_filter.remove()
        if self.worker is not None:
            self.worker.stop()
        self.aborted.emit(reason)

    def partial_results(self) -> list[dict]:
        return list(self._results)

    def stop_session(self, wait_ms: int = 3000) -> None:
        """통합 모드의 중단. 앱 전역 키 필터를 제거하고 재생을 멈춘다. 여러 번 불러도 안전하다."""
        self._key_filter.remove()
        worker = self.worker
        if worker is not None:
            worker.stop()
            if worker.isRunning() and QThread.currentThread() is not worker:
                worker.wait(wait_ms)
        self._listening = False
        if not self._done:
            self._abort("stopped before completion")

    def closeEvent(self, event) -> None:  # noqa: N802
        self._key_filter.remove()
        if not self._done and not self._aborted:
            self._abort("window closed before completion")
        super().closeEvent(event)
