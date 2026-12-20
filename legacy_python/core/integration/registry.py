from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Optional

from core.integration.contracts import ActivityManifest, ActivityPlan, canonical_activity_id
from core.integration.manifests import build_all_manifests
from core.integration.runner import ActivityRunner, ReportAdapter
from core.integration.services import ServiceContainer

RunnerFactory = Callable[[ActivityPlan, ServiceContainer], ActivityRunner]


@dataclass
class RegisteredActivity:
    manifest: ActivityManifest
    runner_factory: Optional[RunnerFactory]
    report_adapter: Optional[ReportAdapter]


class ActivityRegistry:
    """흐름과 상담가 화면은 활동 이름을 하드코딩하지 않고 이 레지스트리로만 접근한다."""

    def __init__(self):
        self._items: dict[str, RegisteredActivity] = {}

    def register(self, manifest: ActivityManifest, runner_factory: Optional[RunnerFactory] = None,
                 report_adapter: Optional[ReportAdapter] = None) -> None:
        if manifest.activity_id in self._items:
            raise ValueError(f"activity already registered: {manifest.activity_id}")
        if manifest.enabled and runner_factory is None:
            raise ValueError(f"enabled activity {manifest.activity_id!r} needs a runner_factory")
        self._items[manifest.activity_id] = RegisteredActivity(manifest, runner_factory, report_adapter)

    def get(self, activity_id: str) -> RegisteredActivity:
        key = canonical_activity_id(activity_id)
        if key not in self._items:
            raise KeyError(f"unknown activity_id: {activity_id}")
        return self._items[key]

    def has(self, activity_id: str) -> bool:
        return canonical_activity_id(activity_id) in self._items

    def list(self, include_disabled: bool = False) -> list[ActivityManifest]:
        """기본은 활성 활동만. include_disabled=True면 비활성(예: song_word "준비 중")도 포함한다."""
        return [item.manifest for item in self._items.values() if item.manifest.enabled or include_disabled]

    def create(self, plan: ActivityPlan, services: ServiceContainer) -> ActivityRunner:
        item = self.get(plan.activity_id)
        if not item.manifest.enabled or item.runner_factory is None:
            raise ValueError(f"activity {item.manifest.activity_id!r} is not enabled")
        return item.runner_factory(plan, services)

    def report_adapter(self, activity_id: str) -> Optional[ReportAdapter]:
        return self.get(activity_id).report_adapter


def build_default_registry(volume_table: dict | None = None) -> ActivityRegistry:
    """현재 단계: 활동 어댑터가 아직 없으므로 비활성 자리표시(song_word)만 등록한다.
    어댑터(3, 7, 8, 9단계)가 각자 register_*()로 자신을 추가한다."""
    registry = ActivityRegistry()
    registry.register(build_all_manifests(volume_table)["song_word"])
    return registry
