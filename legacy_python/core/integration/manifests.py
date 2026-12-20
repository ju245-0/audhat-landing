"""활동 manifest 생성. 분량(block_spec)은 항상 core.integration.config.ACTIVITY_VOLUME에서 파생한다."""
from __future__ import annotations

from core.integration import config as integration_config
from core.integration.contracts import ActivityManifest, BlockSpec
from core.integration.volume import volume_for

# 활동 선언부(분량 제외). main_domain은 null 허용(D3).
_STATIC = {
    "dictation": dict(
        display_name="받아 말하기", main_domain="청각 기억", secondary_domains=("청각 지속적 주의력",),
        input_modes=("speech",), uses_stt=True, uses_mic=True, messages_key="dictation",
        allocation_score_spec={"basis": "word_match_rate", "scale": "0-100",
                               "formula": "유효 trial의 (정반응 단어 수 / 원문 단어 수) 평균 x 100"},
    ),
    "recall_answer": dict(
        display_name="기억하고 답변하기", main_domain="청각-언어 기억·재현", secondary_domains=(),
        input_modes=("key",), uses_stt=False, uses_mic=False, messages_key="recall_answer",
        allocation_score_spec={"basis": "score_rate", "scale": "0-100",
                               "formula": "유효 trial 점수(1.0/0.5/0) 합 / 유효 문항 수 x 100"},
    ),
    "cheonggi_baekgi": dict(
        display_name="지시키 누르기", main_domain=None, secondary_domains=(),
        input_modes=("key",), uses_stt=False, uses_mic=False, messages_key="cheonggi_baekgi",
        allocation_score_spec={"basis": "item_accuracy", "scale": "0-100",
                               "formula": "100 x 정답 문항 수 / 전체 문항 수 (문항은 누른 키 순서가 정답 키 순서와 정확히 같을 때만 정답)"},
    ),
    "voice_response": dict(
        display_name="목소리 반응하기", main_domain=None, secondary_domains=(),
        input_modes=("key",), uses_stt=False, uses_mic=False, messages_key="voice_response",
        allocation_score_spec={"basis": "provisional", "scale": "0-100",
                               "formula": "정반응 / (전환 사건 + 오경보) x 100 (공식 보류)"},
    ),
}

SONG_WORD_DISPLAY_NAME = "노래 속 단어 찾기"

_NEW = {  # [v2] 새 활동 3개(테스트·시연 모드 전용, 일반 모드 배분에는 넣지 않는다)
    "cheongbaek_flags": dict(
        display_name="청기백기", main_domain=None, secondary_domains=(),
        input_modes=("key",), uses_stt=False, uses_mic=False, messages_key="cheongbaek_flags",
        allocation_score_spec={"basis": "item_accuracy", "scale": "0-100", "formula": "100 x 정답 지시 수 / 전체 지시 수 (연습 제외)"},
    ),
    "shape_direction_switch": dict(
        display_name="모양 방향 바꾸기", main_domain=None, secondary_domains=(),
        input_modes=("key",), uses_stt=False, uses_mic=False, messages_key="shape_direction_switch",
        allocation_score_spec={"basis": "trial_accuracy", "scale": "0-100", "formula": "100 x 정반응 시행 수 / 전체 시행 수 (연습 제외)"},
    ),
    "listening_in_noise": dict(
        display_name="소음 속 듣기", main_domain=None, secondary_domains=(),
        input_modes=("key",), uses_stt=False, uses_mic=False, messages_key="listening_in_noise",
        allocation_score_spec={"basis": "score_rate", "scale": "0-100", "formula": "유효 질문 점수(1.0/0.5/0) 합 / 유효 질문 수 x 100"},
    ),
}


def build_manifest(activity_id: str, volume_table: dict | None = None, *, enabled: bool = False) -> ActivityManifest:
    if activity_id == "song_word":
        return song_word_manifest(enabled, volume_table)
    if activity_id in _NEW:
        volume = volume_for(activity_id, volume_table)
        return ActivityManifest(
            activity_id=activity_id,
            block_spec=BlockSpec(blocks_range=(volume.blocks_min, volume.blocks_max), trials_per_block=volume.items_per_block,
                                 block_weight=volume.block_weight, est_block_seconds=volume.est_block_seconds,
                                 est_session_seconds=volume.est_session_seconds), **_NEW[activity_id])
    if activity_id not in _STATIC:
        raise KeyError(f"unknown activity_id: {activity_id}")
    volume = volume_for(activity_id, volume_table)
    block_spec = BlockSpec(
        blocks_range=(volume.blocks_min, volume.blocks_max),
        trials_per_block=volume.items_per_block,
        block_weight=volume.block_weight,
        est_block_seconds=volume.est_block_seconds,
        est_session_seconds=volume.est_session_seconds,
    )
    return ActivityManifest(activity_id=activity_id, block_spec=block_spec, **_STATIC[activity_id])


def song_word_manifest(enabled: bool = False, volume_table: dict | None = None) -> ActivityManifest:
    """기본은 비활성(오늘의 활동 선정 제외, 데이터가 없으면 상담가 탭 "준비 중"). enabled=True이면 일일 계획에 들어간다."""
    if enabled:
        volume = volume_for("song_word", volume_table)
        return ActivityManifest(
            activity_id="song_word", display_name=SONG_WORD_DISPLAY_NAME, main_domain=None, secondary_domains=(), input_modes=("key",),
            uses_stt=False, uses_mic=False, messages_key="song_word",
            allocation_score_spec={"basis": "activity_summary_score", "scale": "0-100", "formula": "audhat_config.yaml 활동 요약 점수(참고용 초안)"},
            block_spec=BlockSpec(blocks_range=(volume.blocks_min, volume.blocks_max), trials_per_block=volume.items_per_block,
                                 block_weight=volume.block_weight, est_block_seconds=volume.est_block_seconds,
                                 est_session_seconds=volume.est_session_seconds), enabled=True)
    return ActivityManifest(
        activity_id="song_word", display_name=SONG_WORD_DISPLAY_NAME, main_domain=None, secondary_domains=(),
        input_modes=(), uses_stt=False, uses_mic=False,
        block_spec=BlockSpec(blocks_range=(0, 0), trials_per_block=0, block_weight=0.0, est_block_seconds=None,
                             est_session_seconds=None),
        messages_key="song_word", allocation_score_spec={}, enabled=False,
    )


def build_all_manifests(volume_table: dict | None = None) -> dict[str, ActivityManifest]:
    ids = list(_STATIC) + ["song_word"]
    return {activity_id: build_manifest(activity_id, volume_table) for activity_id in ids}
