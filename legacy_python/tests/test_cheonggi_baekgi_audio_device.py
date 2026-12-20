import pytest

from ui.cheonggi_baekgi.audio_device import default_output_device, guess_bluetooth


@pytest.mark.parametrize(
    "name, expected",
    [("Headset (WH-1000XM4 Hands-Free AG Audio)", True), ("AirPods Pro", True), ("Bluetooth Audio", True),
     ("블루투스 헤드폰", True), ("Galaxy Buds2", True), ("스피커(Realtek High Definition Audio)", False),
     ("Speakers (USB Audio Device)", False), ("", None), (None, None)],
)
def test_bluetooth_is_guessed_from_the_device_name_only(name, expected):
    assert guess_bluetooth(name) is expected


def test_default_output_device_reads_name_from_the_query_function():
    info = default_output_device(lambda kind: {"name": "AirPods Max", "default_samplerate": 48000.0})

    assert info == {"name": "AirPods Max", "default_samplerate": 48000.0, "bluetooth_guess": True}


def test_default_output_device_survives_query_failure():
    def broken(kind):
        raise RuntimeError("no device")

    assert default_output_device(broken) == {"name": None, "default_samplerate": None, "bluetooth_guess": None}
