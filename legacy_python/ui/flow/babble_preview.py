"""테스트 모드 소음 미리듣기: 소음 화자 수와 SNR(dB)을 바꿔 가며 샘플 지문을 들어 보고 귀로 정한다.

값은 config(BABBLE, 난이도 레벨표)를 바꾸지 않는다. 마음에 드는 값을 알아 두었다가 config/difficulty.json 의 listening_in_noise 레벨표에 적는다.
소리를 만드는 함수(render)와 내보내는 함수(play)는 주입할 수 있다(테스트는 가짜를 쓴다).
"""
from __future__ import annotations

import threading

from PyQt5.QtCore import pyqtSignal
from PyQt5.QtWidgets import QComboBox, QDialog, QDoubleSpinBox, QFormLayout, QLabel, QPushButton, QSpinBox, QVBoxLayout

from ui.typography import set_font

MIN_TALKERS, MAX_TALKERS = 1, 8
MIN_SNR, MAX_SNR = -15.0, 30.0


class BabblePreviewDialog(QDialog):
    finished_playing = pyqtSignal(str)  # 재생이 끝나면(또는 오류가 나면) 상태 문구

    def __init__(self, parent=None, render=None, out=None, passages=None):
        super().__init__(parent)
        from activities.clip_store import ClipStore
        from activities.listening_in_noise import audio, config, scoring

        self.setWindowTitle("소음 미리듣기")
        self._render = render or (lambda text, talkers, snr: audio.render_passage(text, ClipStore(audio.AUDIO_DIR), talkers, snr))
        self._out = out or audio.SoundOut()
        stories, _ = scoring.load_samples()
        self.passages = passages or {s.story_id: s.text for s in stories}
        layout = QVBoxLayout(self)
        note = QLabel("지문 목소리와 다른 목소리의 일상 대화 소리를 섞어 들려 줍니다. 값은 설정을 바꾸지 않습니다.")
        note.setWordWrap(True)
        layout.addWidget(note)
        form = QFormLayout()
        self.passage_box = QComboBox()
        for story_id in self.passages:
            self.passage_box.addItem(story_id)
        self.talkers = QSpinBox()
        self.talkers.setRange(MIN_TALKERS, MAX_TALKERS)
        self.talkers.setValue(config.BABBLE["talkers"])
        self.snr = QDoubleSpinBox()
        self.snr.setRange(MIN_SNR, MAX_SNR)
        self.snr.setSingleStep(1.0)
        self.snr.setSuffix(" dB")
        self.snr.setValue(config.BABBLE["snr_db"])
        form.addRow("샘플 지문", self.passage_box)
        form.addRow("소음 화자 수", self.talkers)
        form.addRow("지문 대 소음 음량 차 (SNR)", self.snr)
        layout.addLayout(form)
        self.play_button = QPushButton("재생")
        self.stop_button = QPushButton("멈춤")
        self.status = QLabel("")
        for widget in (self.play_button, self.stop_button, self.status):
            layout.addWidget(widget)
        for widget in (note, self.play_button, self.stop_button, self.status):
            set_font(widget, "detail")
        self.play_button.clicked.connect(self.play)
        self.stop_button.clicked.connect(self._out.stop)
        self.finished_playing.connect(self.status.setText)
        self.last_meta: dict | None = None

    def play(self) -> None:
        text = self.passages[self.passage_box.currentText()]
        talkers, snr = self.talkers.value(), float(self.snr.value())
        self.status.setText("소리를 만드는 중…")
        threading.Thread(target=self._work, args=(text, talkers, snr), daemon=True).start()

    def _work(self, text: str, talkers: int, snr: float) -> None:
        try:
            samples, meta = self._render(text, talkers, snr)
            self.last_meta = meta
            self.finished_playing.emit(f"재생 중 (화자 {talkers}명, SNR {snr:+.0f} dB)")
            self._out.play(samples)
            self.finished_playing.emit(f"끝났습니다 (측정 SNR {meta.get('snr_db_measured', snr):+.1f} dB)")
        except Exception as error:  # noqa: BLE001 - 네트워크 TTS 실패 등
            self.finished_playing.emit(f"재생하지 못했습니다: {error}")
