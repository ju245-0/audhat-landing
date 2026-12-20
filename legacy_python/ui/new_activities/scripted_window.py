"""시간표 기반 키 활동 창(청기백기, 모양 방향 바꾸기 공용).

활동 세션 객체(session)가 만든 Script를 재생한다: 예정 시각마다 음원을 틀고, 소리가 실제로 나오기 시작한 시각과 누른 키 시각을
같은 시계(time.perf_counter)로 모았다가 스크립트가 끝나면 session.score()에 넘겨 시행 단위 기록을 얻는다.
시작 화면·안내문·블록 종료 화면·보상 음성은 하루 흐름(FlowHost)이 맡고, 이 창은 flow_* 훅만 구현한다(다른 활동 창과 같다).

- 연습(session.practice_script): 본 블록 전에 한 번. 정답을 보여 주고 연습 표시로 기록하며 점수·블록 수에 넣지 않는다.
- 일시정지/재개: 지금 블록을 처음부터 다시 한다(그 블록의 기록은 아직 저장 전이다).
- Skip(테스트 모드): 지금 블록을 건너뛰고 블록 안 모든 문항을 value "skip"으로 기록한다.
"""
from __future__ import annotations

import logging
import threading
import time

from PyQt5.QtCore import QTimer, Qt, pyqtSignal
from PyQt5.QtWidgets import QGridLayout, QLabel, QVBoxLayout, QWidget

from core import keypad
from ui.flow.key_gate import MODIFIER_KEYS, KeyPressGate
from ui.typography import set_font

FEEDBACK_MS = 6000  # 연습 정답을 보여 주는 시간 [가정]
BLOCK_TAIL_MS = 300
PREPARE_FAIL_NOTICE_MS = 10000  # 음원 준비 실패 안내를 보여 주는 시간 [가정]
_CELL_STYLE = "border: 1px solid #B8B0A4; border-radius: 8px;"
_CELL_FLASH = "border: 2px solid #3D8B85; border-radius: 8px; background: #EAF3F1;"


class ScriptedWindow(QWidget):
    activity_completed = pyqtSignal(list)
    session_aborted = pyqtSignal(str)
    flow_block_completed = pyqtSignal(int, int)
    flow_item_recorded = pyqtSignal(dict)

    def __init__(self, session, store, player=None, title: str = "", parent=None, clock=time.perf_counter):
        super().__init__(parent)
        self.session = session
        self.store = store
        self.player = player
        self.clock = clock
        self.blocks = session.blocks
        self.planned_items = session.planned_items
        self.records: list[dict] = []
        self.practice_records: list[dict] = []
        self.numlock_events: list[dict] = []  # Num Lock이 꺼진 것으로 보이는 입력(기록용)
        self.gate = KeyPressGate()
        self._began = False
        self._paused = False
        self._finalized = False
        self._block = 0  # 다음에 할 본 블록 번호(0부터)
        self._script = None
        self._t0 = 0.0
        self._onsets: list[float | None] = []
        self._presses: list[tuple[str, float]] = []
        self._timers: list[QTimer] = []
        self._end_timer: QTimer | None = None
        self._epoch = 0  # 재시작/중단 때 이전 재생 콜백을 무시하려고 올린다
        self.setFocusPolicy(Qt.StrongFocus)
        self.setWindowTitle(f"AUDHAT - {title}")
        layout = QVBoxLayout(self)
        self.prompt = QLabel("")
        self.prompt.setAlignment(Qt.AlignCenter)
        self.prompt.setWordWrap(True)
        set_font(self.prompt, "title")
        layout.addWidget(self.prompt, 1)
        self.pad = QWidget()
        grid = QGridLayout(self.pad)
        self.pad_cells: dict[str, QLabel] = {}  # 논리 키 -> 칸(윗줄 4 5 6 / 아랫줄 1 2 3)
        labels = session.pad_labels()
        for logical, symbol in labels.items():
            cell = QLabel(f"{symbol}\n[{keypad.DIGIT_OF_LOGICAL[logical]}]")
            cell.setAlignment(Qt.AlignCenter)
            set_font(cell, "detail")
            cell.setMinimumHeight(54)
            cell.setStyleSheet(_CELL_STYLE)
            self.pad_cells[logical] = cell
            slot = keypad.SLOT_OF_LOGICAL[logical]
            grid.addWidget(cell, 0 if slot.endswith("top") else 1, ("left", "middle", "right").index(slot.split("_")[0]))
        layout.addWidget(self.pad)
        self.status = QLabel("")
        self.status.setAlignment(Qt.AlignCenter)
        layout.addWidget(self.status)

    # ------------------------------------------------------------ FlowHost 훅
    def flow_focus_widget(self):
        return self

    def flow_begin(self) -> None:
        if self._began:
            return
        self._began = True
        self.setFocus(Qt.OtherFocusReason)
        try:
            self.prompt.setText("소리를 준비하고 있어요…")
            self.session.prepare(self.store)
        except Exception as error:  # noqa: BLE001 - 음원 준비 실패(네트워크 등)는 중단으로 알린다
            self._finalized = True
            reason = f"음원을 준비하지 못했습니다: {error}"
            self.prompt.setText("음성을 만들지 못해서 이 활동을 할 수 없어요.\n인터넷 연결을 확인해 주세요.\n(처음 한 번은 인터넷이 필요해요)")
            self.status.setText(str(error)[:120])
            logging.getLogger("audhat.activity").error(reason)
            QTimer.singleShot(PREPARE_FAIL_NOTICE_MS, lambda: self.session_aborted.emit(reason))  # 이유를 읽을 시간을 준 뒤 중단 처리
            return
        self.prompt.setText("")
        practice = self.session.practice_script()
        if practice is not None:
            self._run(practice)
        else:
            self._next_block()

    def flow_continue_block(self) -> None:
        self._next_block()

    def flow_pause(self) -> None:
        self._paused = True
        self._cancel_run()

    def flow_resume(self) -> None:
        if not self._paused:
            return
        self._paused = False
        script, self._script = self._script, None
        if script is not None and not self._finalized:
            self._run(script)  # 지금 블록(또는 연습)을 처음부터

    def flow_skip_item(self) -> None:
        script = self._script
        if script is None or script.practice or self._finalized:
            return
        self._cancel_run()
        self._script = None
        n = script.meta.get("n_items", 0)
        for i in range(n):
            self.flow_item_recorded.emit({"block": script.block_index, "stimulus": f"문항 {i + 1}", "value": "skip", "tags": []})
            self.records.append({"block": script.block_index, "index": i + 1, "practice": False, "value": "skip", "outcome": "skip", "result": "skip", "tags": ["skip"]})
        self._block_done(script)

    def stop_session(self) -> None:
        self._finalized = True
        self._cancel_run()

    # ------------------------------------------------------------ 진행
    def _next_block(self) -> None:
        if self._finalized:
            return
        if self._block >= self.blocks:
            self._complete()
            return
        script = self.session.block_script(self._block)
        self._block += 1
        self._run(script)

    def _run(self, script) -> None:
        self._cancel_run()
        self._script = script
        self._epoch += 1
        epoch = self._epoch
        self._onsets = [None] * len(script.events)
        self._presses = []
        self.gate.reset()
        self.prompt.setText("")
        self.status.setText("연습" if script.practice else "")
        self._t0 = self.clock() * 1000
        for i, ev in enumerate(script.events):
            self._after(ev.t_ms, lambda i=i, ev=ev: self._fire(epoch, i, ev))
        self._end_timer = self._after(script.end_ms + BLOCK_TAIL_MS, lambda: self._script_done(epoch))

    def _after(self, delay_ms: float, fn) -> QTimer:
        timer = QTimer(self)
        timer.setSingleShot(True)
        timer.timeout.connect(fn)
        timer.start(max(0, int(delay_ms - (self.clock() * 1000 - self._t0))))
        self._timers.append(timer)
        return timer

    def _fire(self, epoch: int, index: int, ev) -> None:
        if epoch != self._epoch or self._paused:
            return
        if ev.label:
            self.prompt.setText(ev.label)
            QTimer.singleShot(900, lambda: self.prompt.setText("") if epoch == self._epoch else None)
        if ev.clip and self.player is not None:
            threading.Thread(target=self._play, args=(epoch, index, ev.clip), daemon=True).start()
        else:
            self._onsets[index] = self.clock() * 1000 - self._t0

    def _play(self, epoch: int, index: int, path: str) -> None:
        try:
            self.player.play(path, on_onset=lambda onset_s: self._set_onset(epoch, index, onset_s * 1000))
        except Exception:  # noqa: BLE001 - 재생 실패 시 예정 시각을 쓴다(기록의 onset 출처는 None)
            pass

    def _set_onset(self, epoch: int, index: int, abs_ms: float) -> None:
        if epoch == self._epoch:
            self._onsets[index] = abs_ms - self._t0

    def _cancel_run(self) -> None:
        self._epoch += 1
        for timer in self._timers:
            timer.stop()
        self._timers = []
        if self.player is not None:
            self.player.stop()
            threading.Timer(0.3, self._reset_player).start()

    def _reset_player(self) -> None:
        if self.player is not None:
            self.player.reset()

    def _script_done(self, epoch: int) -> None:
        if epoch != self._epoch or self._finalized:
            return
        script, self._script = self._script, None
        records = self.session.score(script, list(self._onsets), list(self._presses))
        if script.practice:
            for r in records:
                r["practice"] = True
            self.practice_records += records
            self._show_practice_feedback(records)
            return
        for r in records:
            self.records.append(r)
            self.flow_item_recorded.emit(self._flow_item(r))
        self._block_done(script)

    @staticmethod
    def _flow_item(r: dict) -> dict:
        return {"block": r["block"], "stimulus": r.get("stimulus"), "response": r.get("response"), "rt_ms": r.get("rt_ms"),
                "outcome": r.get("outcome"), "tags": []}

    def _block_done(self, script) -> None:
        self.status.setText("")
        self.flow_block_completed.emit(script.block_index, self.blocks)

    def _show_practice_feedback(self, records: list[dict]) -> None:
        if self.session_shows_answers():
            self.prompt.setText("연습 정답\n" + self.session.practice_feedback(records))
            set_font(self.prompt, "body")
            QTimer.singleShot(FEEDBACK_MS, self._after_practice_feedback)
        else:
            self._after_practice_feedback()

    def session_shows_answers(self) -> bool:
        return True

    def _after_practice_feedback(self) -> None:
        if self._finalized or self._paused:
            return
        self.prompt.setText("")
        set_font(self.prompt, "title")
        self._next_block()

    def _complete(self) -> None:
        self._finalized = True
        self.status.setText("")
        self.activity_completed.emit(self.records)

    # ------------------------------------------------------------ 키 입력 (이 창이 포커스를 가졌을 때만: 앱 전체 처리기가 아니다)
    def keyPressEvent(self, event) -> None:  # noqa: N802
        if event.key() in MODIFIER_KEYS or not self.gate.press(event.key(), event.isAutoRepeat()):
            return
        ts = self.clock() * 1000
        logical, numlock_suspect = keypad.classify_event(event)
        if numlock_suspect:  # Num Lock이 꺼진 숫자 키패드: 패드 입력으로 쓰지 않고 알린다
            self._numlock_notice(ts)
            return
        if logical is not None and self._script is not None and not self._paused and logical in self.session.key_map:
            self._presses.append((logical, ts - self._t0))
            if logical in self.pad_cells:
                self._flash(logical)

    def _numlock_notice(self, ts: float) -> None:
        import logging

        self.numlock_events.append({"t_ms": ts})
        logging.getLogger("audhat.pad").warning("Num Lock appears off: numeric keypad sent navigation keys")
        self.status.setText(keypad.NUMLOCK_MESSAGE)

    def keyReleaseEvent(self, event) -> None:  # noqa: N802
        self.gate.release(event.key(), event.isAutoRepeat())

    def _flash(self, logical: str) -> None:
        cell = self.pad_cells[logical]
        cell.setStyleSheet(_CELL_FLASH)
        QTimer.singleShot(150, lambda: cell.setStyleSheet(_CELL_STYLE))
