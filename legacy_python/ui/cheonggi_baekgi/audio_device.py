"""기본 출력장치 이름 조회와 블루투스 여부 추정(이름 기반)."""
from __future__ import annotations

# 이름으로만 추정한다(장치 드라이버가 연결 방식을 알려주지 않음). DECISIONS.md 28번 참고.
BLUETOOTH_NAME_KEYWORDS = (
    "bluetooth", "블루투스", "hands-free", "handsfree", "a2dp", "airpods", "galaxy buds", "buds", "wh-1000", "wf-1000",
)


def guess_bluetooth(name: str | None) -> bool | None:
    if not name:
        return None
    lowered = name.lower()
    return any(keyword in lowered for keyword in BLUETOOTH_NAME_KEYWORDS)


def default_output_device(query=None) -> dict:
    """sounddevice 기본 출력장치 정보. 조회 실패 시 name=None."""
    try:
        if query is None:
            import sounddevice

            query = sounddevice.query_devices
        device = query(kind="output")
        name = str(device["name"])
        return {"name": name, "default_samplerate": device.get("default_samplerate"), "bluetooth_guess": guess_bluetooth(name)}
    except Exception:
        return {"name": None, "default_samplerate": None, "bluetooth_guess": None}
