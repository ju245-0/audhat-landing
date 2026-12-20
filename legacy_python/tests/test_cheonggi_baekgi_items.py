import pytest

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import (
    assemble_session,
    block_composition,
    enumerate_pool,
    is_valid_item,
    parse_dsl,
    stratified_subset,
    tts_sentence,
    validate_item,
)


@pytest.mark.parametrize(
    "dsl, events, keys",
    [("F1,J2", "F␣JJ", "FJJ"), ("~F1,J2", "␣JJ", "JJ"), ("J2,~F1", "JJ␣", "JJ"), ("~F1,~J2,F2", "␣␣FF", "FF")],
)
def test_derived_fields_match_spec_examples(dsl, events, keys):
    item = parse_dsl(dsl)

    assert (item.target_events, item.target_keys) == (events, keys)
    assert item.num_keypresses == len(keys)
    assert item.sequence_length == len(events)


def test_derived_counts_and_condition():
    item = parse_dsl("~F1,~J2,F2")

    assert (item.num_actions, item.num_negations, item.num_positive_actions) == (3, 2, 1)
    assert item.condition == "negation" and item.num_unique_keys == 1
    assert parse_dsl("F1,J2").condition == "positive" and parse_dsl("F1,J2").num_unique_keys == 2


@pytest.mark.parametrize("dsl", ["F0,J1", "F4,J1", "K1,J1", "F1;J1", "F", "~~F1,J1", ""])
def test_malformed_dsl_is_rejected(dsl):
    with pytest.raises(ValueError):
        parse_dsl(dsl)


@pytest.mark.parametrize("dsl", ["~F1,~J2", "~F1,~J1,~F2", "F1", "F1,J1,F1,J1"])
def test_constraint_violations_are_rejected(dsl):
    item_ok = True
    try:
        item = parse_dsl(dsl)
        item_ok = is_valid_item(item)
    except ValueError:
        item_ok = False
    assert not item_ok
    with pytest.raises(ValueError):
        validate_item(dsl)


def test_negated_key_may_equal_a_positive_instruction_key():
    assert is_valid_item(parse_dsl("~F1,F2"))


def test_full_pool_has_1618_unique_valid_items_without_practice():
    pool = enumerate_pool()

    assert len(pool) == 1618
    assert len({item.dsl for item in pool}) == 1618
    assert all(is_valid_item(item) for item in pool)
    assert not {"F1,J2", "~F1,J2"} & {item.dsl for item in pool}
    assert len(enumerate_pool(include_practice=True)) == 1620


def test_tts_sentences_follow_spec_wording():
    assert tts_sentence(parse_dsl("F1,J2")) == "세모를 한 번 누르고, 네모를 두 번 누르세요."
    assert tts_sentence(parse_dsl("~F1,J2")) == "세모를 한 번 누르지 말고, 네모를 두 번 누르세요."
    assert tts_sentence(parse_dsl("F2,J1,~F3")) == "세모를 두 번 누르고, 네모를 한 번 누르고, 세모를 세 번 누르지 마세요."


def _check_plan(plan, pool_dsls, items_per_block=None, blocks_count=None):
    items_per_block = config.TRIALS_PER_BLOCK if items_per_block is None else items_per_block
    blocks_count = config.BLOCKS if blocks_count is None else blocks_count
    composition = block_composition(items_per_block)
    practice = [t for t in plan if t.is_practice]
    main = [t for t in plan if not t.is_practice]
    assert [t.item.dsl for t in practice] == ["F1,J2", "~F1,J2"]
    assert all(t.blockindex == 0 for t in practice)
    blocks = [[t for t in main if t.blockindex == b] for b in range(1, blocks_count + 1)]
    assert [len(b) for b in blocks] == [items_per_block] * blocks_count  # 연습 trial은 문항 수에 들어가지 않는다
    dsls = [t.item.dsl for t in main]
    assert len(set(dsls)) == len(dsls)  # 세션 안 중복 없음
    assert set(dsls) <= set(pool_dsls)

    for block in blocks:
        items = [t.item for t in block]
        positive = [i for i in items if i.condition == "positive"]
        assert sorted((i.num_actions, i.num_negations) for i in items) == sorted(
            (a, n) for _c, a, n, count in composition for _ in range(count)
        )
        assert len(positive) == sum(c for cond, _a, _n, c in composition if cond == "positive")
        for item in items:  # 결정 시트 2-3 제약: 2-action 부정 <= 1, 3-action 부정 <= 2, 긍정 지시 >= 1
            assert item.num_actions in (2, 3) and item.num_positive_actions >= 1
            assert item.num_negations <= {2: 1, 3: 2}[item.num_actions]
    # 구조가 연속되지 않는다(연습 마지막 -> 본 첫 trial 포함)
    chain = [t.item.structure for t in plan]
    assert all(a != b for a, b in zip(chain, chain[1:]))

    # 부정 지시 위치 분포: 블록 간 차이 최대 1
    for position in range(3):
        counts = [
            sum(1 for t in block if t.item.structure.split("-")[position:position + 1] == ["N"]) for block in blocks
        ]
        assert max(counts) - min(counts) <= config.NEG_POSITION_MAX_DIFF
    # F/J, 횟수 분포: 블록 간 최대 차이 2
    diffs = [
        sum(1 if ins.key == "F" else -1 for t in block for ins in t.item.instructions) for block in blocks
    ]
    assert max(diffs) - min(diffs) <= config.BALANCE_MAX_DIFF
    for count in config.REPEAT_COUNTS:
        per_block = [sum(1 for t in block for ins in t.item.instructions if ins.count == count) for block in blocks]
        assert max(per_block) - min(per_block) <= config.BALANCE_MAX_DIFF


@pytest.mark.parametrize("seed", list(range(25)))
def test_assembled_sessions_satisfy_all_constraints_on_full_pool(seed):
    pool = enumerate_pool()
    plan = assemble_session(seed, pool)

    _check_plan(plan, [i.dsl for i in pool])


@pytest.mark.parametrize("seed", [1, 2, 3, 99])
def test_assembly_works_on_150_item_stratified_subset(seed):
    subset = stratified_subset(150, seed=5)
    assert len(subset) == 150
    plan = assemble_session(seed, subset)

    _check_plan(plan, [i.dsl for i in subset])


def test_same_seed_same_result_and_different_seed_differs():
    pool = enumerate_pool()

    assert [t.item.dsl for t in assemble_session(7, pool)] == [t.item.dsl for t in assemble_session(7, pool)]
    assert [t.item.dsl for t in assemble_session(7, pool)] != [t.item.dsl for t in assemble_session(8, pool)]


def test_stratified_subset_is_balanced_across_structures_and_deterministic():
    first = stratified_subset(150, seed=3)
    assert [i.dsl for i in first] == [i.dsl for i in stratified_subset(150, seed=3)]
    structures = {}
    for item in first:
        structures[item.structure] = structures.get(item.structure, 0) + 1
    assert len(structures) == 10 and set(structures.values()) == {15}


def test_assembly_fails_clearly_when_pool_is_too_small():
    with pytest.raises(ValueError):
        assemble_session(1, stratified_subset(10, seed=1))


def test_block_composition_for_ten_items_is_the_previous_fixed_composition():
    assert block_composition(10) == (
        ("positive", 2, 0, 3), ("positive", 3, 0, 2), ("negation", 2, 1, 2), ("negation", 3, 1, 2), ("negation", 3, 2, 1))


@pytest.mark.parametrize("n", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12])
def test_block_composition_sums_to_the_requested_size_and_splits_positive_negative_evenly(n):
    composition = block_composition(n)
    positive = sum(c for cond, _a, _n, c in composition if cond == "positive")
    negation = sum(c for cond, _a, _n, c in composition if cond == "negation")

    assert positive + negation == n and positive == n // 2
    assert 0 <= negation - positive <= 1
    assert all(count > 0 for *_rest, count in composition)


def test_block_composition_for_four_is_two_positive_and_two_negation():
    assert block_composition(4) == (
        ("positive", 2, 0, 1), ("positive", 3, 0, 1), ("negation", 2, 1, 1), ("negation", 3, 1, 1))
    with pytest.raises(ValueError):
        block_composition(0)


def _golden():
    import json
    from pathlib import Path

    return json.loads((Path(__file__).parent / "fixtures" / "cheonggi_plan_golden_10.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("seed", [0, 1, 2, 3, 4])
@pytest.mark.parametrize("pool_name", ["full", "subset150"])
def test_ten_items_per_block_reproduces_the_previous_plans_exactly(pool_name, seed):
    """회귀: 일반화 전(블록 3 x 10, 고정 구성)에 같은 seed/pool로 만든 계획과 완전히 같아야 한다."""
    pool = enumerate_pool() if pool_name == "full" else stratified_subset(150, seed=3)

    plan = assemble_session(seed, pool, items_per_block=10, blocks=3)

    assert [[t.blockindex, t.trialindex, t.is_practice, t.item.dsl] for t in plan] == _golden()[f"{pool_name}:{seed}"]


@pytest.mark.parametrize("seed", list(range(20)))
def test_four_items_per_block_satisfies_the_decision_sheet_constraints(seed):
    pool = stratified_subset(150, seed=3)
    plan = assemble_session(seed, pool, items_per_block=4, blocks=2)

    _check_plan(plan, [i.dsl for i in pool], items_per_block=4, blocks_count=2)
    main = [t for t in plan if not t.is_practice]
    assert len(main) == 8 and len([t for t in plan if t.is_practice]) == 2  # 본 8 + 연습 2(문항 수에 미포함)
    for block in (1, 2):
        items = [t.item for t in main if t.blockindex == block]
        assert sum(1 for i in items if i.condition == "positive") == 2  # 블록당 긍정 2 · 부정 2
        assert sorted(i.num_actions for i in items if i.condition == "positive") == [2, 3]
        assert sorted((i.num_actions, i.num_negations) for i in items if i.condition == "negation") == [(2, 1), (3, 1)]


def test_default_arguments_follow_the_activity_config():
    pool = stratified_subset(150, seed=3)

    plan = assemble_session(1, pool)

    assert len([t for t in plan if not t.is_practice]) == config.BLOCKS * config.TRIALS_PER_BLOCK == 8


# ------------------------------------------------------------------ 문장 생성 규칙: 긍정 1개 이상, 부정은 지시가 2개 이상인 문장에만
def _rule_violations(item) -> list[str]:
    problems = []
    if item.num_positive_actions < 1:
        problems.append("긍정 지시 없음")
    if item.num_negations and item.num_actions < 2:
        problems.append("부정 지시 하나뿐")
    return problems


def test_every_pooled_and_manifest_item_has_a_positive_instruction_and_negations_only_in_multi_instruction_items():
    import json
    from pathlib import Path

    from activities.cheonggi_baekgi import config as cb_config

    pool = enumerate_pool(include_practice=True)
    assert pool and not [i.dsl for i in pool if _rule_violations(i)]
    manifest = json.loads((Path(cb_config.MANIFEST_PATH)).read_text(encoding="utf-8"))
    from_manifest = [parse_dsl(e["dsl"] if isinstance(e, dict) else e) for e in manifest["items"]]
    assert from_manifest and not [i.dsl for i in from_manifest if _rule_violations(i)]


@pytest.mark.parametrize("dsl", ["~J2", "~F1", "~J3"])
def test_a_single_negation_only_item_is_never_valid(dsl):
    with pytest.raises(ValueError):
        validate_item(dsl)  # "J를 두 번 누르지 마세요."처럼 부정 지시 하나뿐인 문장은 만들 수 없다
    assert not is_valid_item(parse_dsl(dsl))


def test_single_negation_stays_invalid_even_if_the_config_allowed_single_instruction_items(monkeypatch):
    from activities.cheonggi_baekgi import config as cb_config

    monkeypatch.setattr(cb_config, "ACTION_COUNTS", (1, 2, 3))
    monkeypatch.setattr(cb_config, "MAX_NEGATIONS", {1: 0, 2: 1, 3: 2})
    assert not is_valid_item(parse_dsl("~J2"))
    assert is_valid_item(parse_dsl("J2"))  # 긍정 하나뿐인 문장은 괜찮다
    assert not [i.dsl for i in enumerate_pool() if _rule_violations(i)]


@pytest.mark.parametrize("per_block,blocks", [(4, 2), (10, 3), (6, 2), (3, 2), (2, 1), (1, 3)])
def test_randomly_assembled_sessions_never_contain_a_rule_violating_item(per_block, blocks):
    for seed in range(60):
        plan = assemble_session(seed, enumerate_pool(), per_block, blocks)
        assert plan and not [t.item.dsl for t in plan if _rule_violations(t.item)], seed
