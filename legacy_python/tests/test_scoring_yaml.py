"""YAML 읽기: PyYAML이 없는 환경의 대체 파서가 config를 올바르게 읽는지(PyYAML이 있으면 두 결과가 같은지)."""
import pytest

from core.scoring import yaml_compat
from core.scoring.engine import SCORING_DIR, load_config

TEXT = (SCORING_DIR / "audhat_config.yaml").read_text(encoding="utf-8")


def test_fallback_parser_reads_the_real_config_structure():
    cfg = yaml_compat.mini_load(TEXT)
    assert cfg["version"] == "0.1.0" and "elements" not in cfg  # v2: 요소·가중치는 yaml이 아니라 config/constructs.json, construct_weights.json에서 채운다
    assert "weights" not in cfg["activities"]["memory_answer"]
    assert cfg["activities"]["flag_game"]["rt"]["min_rt_ms"] == 10
    song = cfg["activities"]["song_word"]
    assert song["audio_pack"] is None and song["response_window_ms"] == 800 and song["response_window_temporary"] is True  # 임시값
    assert song["late_hit"]["tolerance_ms"] == 700 and song["late_hit"]["next_target_margin_ms"] == 200 and song["late_hit"]["temporary"] is True
    assert cfg["activities"]["voice_react"]["problem"]["speakers"] == [2, 3]
    assert cfg["report"]["disclaimer"].endswith("점수에서 제외했습니다.\n")  # 접힌 블록 스칼라


def test_loaded_config_passes_the_reference_validation():
    cfg = load_config()
    from core.scoring.engine import validate

    assert validate(cfg)[0] == []


def _real_yaml():
    try:
        import yaml
    except ImportError:
        return None
    return None if getattr(yaml, "__shim__", False) else yaml


@pytest.mark.skipif(_real_yaml() is None, reason="PyYAML이 없는 환경(대체 파서만 사용)")
def test_fallback_parser_equals_pyyaml_when_available():
    yaml = _real_yaml()

    assert yaml_compat.mini_load(TEXT) == yaml.safe_load(TEXT)
