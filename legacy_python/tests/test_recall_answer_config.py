from activities.recall_answer import config


def test_config_snapshot_id_is_deterministic_and_changes_with_config(monkeypatch):
    first = config.config_snapshot_id()
    assert first == config.config_snapshot_id()

    monkeypatch.setattr(config, "ANSWER_WINDOW_S", 11)
    assert config.config_snapshot_id() != first
