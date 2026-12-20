"""지시키 누르기 M5b-0: 키 입력 진단 스크립트 (사람이 한글 모드/영문 모드에서 각각 실행).

실행: python scripts/cheonggi_baekgi_input_diag.py
- F, J, Space를 모드별로 각 3번씩 누르고, 한 키는 길게 눌러 auto-repeat도 확인한 뒤 [저장] 버튼을 누른다.
- 한글 모드/영문 모드는 키보드의 한/영 키로 바꾸고, 화면 위쪽 버튼으로 현재 모드를 직접 표시한다(자동 감지 값은 참고용).
- 저장 위치: data/cheonggi_baekgi/diag/diag_<시각>.json. F/J/Space/Shift/Ctrl/Alt 외 키는 횟수만 저장한다.
"""
import ctypes
import json
import sys
import time
from datetime import datetime
from pathlib import Path

from PyQt5.QtCore import QEvent, Qt
from PyQt5.QtWidgets import QApplication, QHBoxLayout, QLabel, QPlainTextEdit, QPushButton, QVBoxLayout, QWidget

REPO_ROOT = Path(__file__).resolve().parents[1]
DIAG_DIR = REPO_ROOT / "data" / "cheonggi_baekgi" / "diag"

# SPEC S2 가정값(Windows): scan code 우선, 가상 키 코드 보조
SCAN_MAP = {0x21: "F", 0x24: "J", 0x39: "SPACE"}
VK_MAP = {0x46: "F", 0x4A: "J", 0x20: "SPACE"}
MODIFIER_KEYS = {Qt.Key_Shift: "SHIFT", Qt.Key_Control: "CTRL", Qt.Key_Alt: "ALT"}


def classify(scan_code: int, virtual_key: int) -> tuple[str | None, str]:
    if scan_code in SCAN_MAP:
        return SCAN_MAP[scan_code], "scan"
    if virtual_key in VK_MAP:
        return VK_MAP[virtual_key], "vk"
    return None, "none"


def keyboard_layout_id() -> str | None:
    """포그라운드 창의 키보드 레이아웃(HKL) 하위 16비트(언어 ID). 한국어=0x0412, 영어(미국)=0x0409."""
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetForegroundWindow()
        thread_id = user32.GetWindowThreadProcessId(hwnd, None)
        hkl = user32.GetKeyboardLayout(thread_id)
        return f"0x{hkl & 0xFFFF:04X}"
    except Exception:
        return None


def ime_open_status() -> int | None:
    """포그라운드 창의 IME 열림 상태(0/1). Qt가 IME를 비활성화한 창이면 None일 수 있다(참고용)."""
    try:
        imm32 = ctypes.windll.imm32
        user32 = ctypes.windll.user32
        hwnd = imm32.ImmGetDefaultIMEWnd(user32.GetForegroundWindow())
        if not hwnd:
            return None
        IMC_GETOPENSTATUS, WM_IME_CONTROL = 0x0005, 0x0283
        return int(user32.SendMessageW(hwnd, WM_IME_CONTROL, IMC_GETOPENSTATUS, 0))
    except Exception:
        return None


class DiagWindow(QWidget):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("지시키 누르기 입력 진단")
        self.resize(640, 560)
        self.setAttribute(Qt.WA_InputMethodEnabled, False)  # SPEC S2: IME 비활성화
        self.setFocusPolicy(Qt.StrongFocus)

        self.mode_tag = "unset"
        self.events: list[dict] = []
        self.other_key_presses = 0
        self.autorepeat_ignored = 0
        self.focus_events: list[dict] = []

        layout = QVBoxLayout(self)
        self.help_label = QLabel(
            "1) 아래 버튼으로 현재 모드를 표시  2) 이 창을 클릭해 포커스를 준 뒤 F, J, Space를 각 3번\n"
            "3) F를 1초 이상 길게 눌렀다 떼기(auto-repeat)  4) Shift/Ctrl/Alt도 한 번씩\n"
            "5) 다른 창으로 Alt+Tab 했다가 돌아오기(포커스 이탈 기록)  6) 모드를 바꿔 같은 순서 반복 후 [저장]"
        )
        layout.addWidget(self.help_label)

        row = QHBoxLayout()
        self.korean_button = QPushButton("지금은 한글 모드")
        self.english_button = QPushButton("지금은 영문 모드")
        self.save_button = QPushButton("저장")
        for button in (self.korean_button, self.english_button, self.save_button):
            button.setFocusPolicy(Qt.NoFocus)  # 버튼이 키 입력(Space)을 가로채지 않게
            row.addWidget(button)
        layout.addLayout(row)
        self.korean_button.clicked.connect(lambda: self._set_mode("korean"))
        self.english_button.clicked.connect(lambda: self._set_mode("english"))
        self.save_button.clicked.connect(self.save)

        self.mode_label = QLabel("모드: 미표시")
        layout.addWidget(self.mode_label)
        self.log = QPlainTextEdit()
        self.log.setReadOnly(True)
        self.log.setFocusPolicy(Qt.NoFocus)
        layout.addWidget(self.log)

        app = QApplication.instance()
        app.applicationStateChanged.connect(self._on_app_state)

    def _set_mode(self, mode: str) -> None:
        self.mode_tag = mode
        self.mode_label.setText(f"모드: {'한글' if mode == 'korean' else '영문'}")
        self.setFocus()

    def _on_app_state(self, state) -> None:
        self.focus_events.append(
            {"t_ns": time.perf_counter_ns(), "app_state": int(state), "active": state == Qt.ApplicationActive}
        )
        self._append(f"[앱 상태] {'활성' if state == Qt.ApplicationActive else '비활성(포커스 이탈)'}")

    def _append(self, text: str) -> None:
        self.log.appendPlainText(text)

    def keyPressEvent(self, event) -> None:
        self._handle(event, "press")

    def keyReleaseEvent(self, event) -> None:
        self._handle(event, "release")

    def _handle(self, event, phase: str) -> None:
        t_ns = time.perf_counter_ns()  # 핸들러 진입 시점(SPEC S2)
        scan, vk = event.nativeScanCode(), event.nativeVirtualKey()
        key_name, via = classify(scan, vk)
        modifier = MODIFIER_KEYS.get(event.key())
        if key_name is None and modifier is None:
            if phase == "press" and not event.isAutoRepeat():
                self.other_key_presses += 1
            return  # 내용은 저장하지 않는다
        if event.isAutoRepeat():
            self.autorepeat_ignored += 1
        record = {
            "phase": phase,
            "mode_tag": self.mode_tag,
            "classified_as": key_name or modifier,
            "classified_via": via if key_name else "modifier",
            "qt_key": int(event.key()),
            "native_scan_code": int(scan),
            "native_virtual_key": f"0x{vk:X}",
            "is_autorepeat": event.isAutoRepeat(),
            "text": event.text(),
            "qt_event_ts": int(event.timestamp()),
            "t_ns": t_ns,
            "keyboard_layout": keyboard_layout_id(),
            "ime_open_status": ime_open_status(),
        }
        self.events.append(record)
        flag = " (auto-repeat 무시 대상)" if event.isAutoRepeat() else ""
        self._append(
            f"{phase:7s} {record['classified_as']:5s} via={record['classified_via']:8s} "
            f"scan={scan} vk={record['native_virtual_key']} layout={record['keyboard_layout']}{flag}"
        )

    def summary(self) -> dict:
        result: dict = {}
        for mode in ("korean", "english", "unset"):
            presses = [e for e in self.events if e["mode_tag"] == mode and e["phase"] == "press" and not e["is_autorepeat"]]
            if not presses:
                continue
            per_key: dict = {}
            for e in presses:
                entry = per_key.setdefault(e["classified_as"], {"n": 0, "via": set(), "vk": set(), "scan": set()})
                entry["n"] += 1
                entry["via"].add(e["classified_via"])
                entry["vk"].add(e["native_virtual_key"])
                entry["scan"].add(e["native_scan_code"])
            result[mode] = {
                key: {"n": v["n"], "via": sorted(v["via"]), "vk": sorted(v["vk"]), "scan": sorted(v["scan"])}
                for key, v in per_key.items()
            }
        return result

    def save(self) -> None:
        DIAG_DIR.mkdir(parents=True, exist_ok=True)
        path = DIAG_DIR / f"diag_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        payload = {
            "assumed_maps": {"scan": {hex(k): v for k, v in SCAN_MAP.items()}, "vk": {hex(k): v for k, v in VK_MAP.items()}},
            "summary": self.summary(),
            "other_key_presses": self.other_key_presses,
            "autorepeat_events": self.autorepeat_ignored,
            "focus_events": self.focus_events,
            "events": self.events,
        }
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        self._append(f"저장됨: {path}")
        print(f"[diag] saved {path}")
        print(json.dumps(payload["summary"], ensure_ascii=False, indent=2))


def main() -> None:
    app = QApplication(sys.argv)
    window = DiagWindow()
    window.show()
    window.setFocus()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
