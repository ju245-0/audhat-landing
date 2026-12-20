"""상담가 화면용 컨텍스트와 조회 서비스. Qt에 의존하지 않는다(어댑터는 ReportAdapter 인터페이스로만 접근)."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

from core.integration.contracts import ActivityManifest, ActivitySessionResult, canonical_activity_id
from core.integration.registry import ActivityRegistry
from core.integration.schema import CommonSessionSummary, CommonTrial
from core.integration.storage import ReportRepository, SessionRef


@dataclass
class MetricValue:
    """MetricSpec.compute가 돌려주는 값. 값이 없으면 만들지 말고 reason으로 이유를 남긴다("데이터 부족"/"해석 불가")."""

    value: float | None = None  # main 막대는 0~100
    text: str | None = None
    n: int | None = None  # 분모. 모든 퍼센트·평균 옆에 표시한다
    unavailable_reason: str | None = None

    @property
    def available(self) -> bool:
        return self.unavailable_reason is None and (self.value is not None or self.text is not None)


@dataclass
class SessionChoice:
    """세션 선택기 항목. legacy=True는 통합 이전에 활동이 자체 위치에만 저장한 세션."""

    activity_id: str
    session_id: str
    session_date: str | None
    status: str
    started_at: str
    legacy: bool = False
    test_mode: bool = False
    partial: bool = False


@dataclass
class TabInfo:
    activity_id: str
    display_name: str
    enabled: bool  # 탭은 어댑터가 있으면 기록이 없어도 항상 열린다(안에서 "기록 없음"을 보여 준다)
    has_data: bool
    coming_soon: bool  # 어댑터가 아직 없는 활동만 "준비 중"
    test_only: bool = False  # 일반 조회에는 기록이 없고 테스트 세션 기록만 있음


@dataclass
class ReportContext:
    user_id: str
    activity_id: str
    session_id: str
    manifest: ActivityManifest
    adapter: Any  # ReportAdapter
    trials: list[CommonTrial]
    summary: Optional[CommonSessionSummary]
    result: Optional[ActivitySessionResult]
    legacy: bool = False
    session_date: str | None = None
    cache: dict = field(default_factory=dict)

    # --- 분량: 지난 세션은 현재 config가 아니라 기록된 값으로 표시한다
    def planned_blocks(self) -> int | None:
        return self.result.planned_blocks if self.result else None

    def completed_blocks(self) -> int | None:
        return self.result.completed_blocks if self.result else None

    def settings(self) -> dict:
        return self.result.settings_snapshot if self.result else {}

    @property
    def valid_trials(self) -> list[CommonTrial]:
        return [t for t in self.trials if not t.invalid]

    @property
    def scoring_version(self) -> str | None:
        if self.result and self.result.scoring_version:
            return self.result.scoring_version
        return next((t.scoring_version for t in self.trials if t.scoring_version), None)

    def native(self):
        """활동 고유 원자료(어댑터가 로드, 캐시)."""
        if "native" not in self.cache:
            self.cache["native"] = self.adapter.native_trials(self)
        return self.cache["native"]


class ReportService:
    """레지스트리 + ReportRepository. 상담가 화면은 이 서비스만 쓰고 경로를 직접 다루지 않는다."""

    def __init__(self, registry: ActivityRegistry, repository: ReportRepository):
        self.registry = registry
        self.repository = repository

    def _adapter(self, activity_id: str):
        return self.registry.get(activity_id).report_adapter

    def tabs(self, user_id: str) -> list[TabInfo]:
        tabs = []
        for manifest in self.registry.list(include_disabled=True):
            has_data = test_only = False
            adapter = self._adapter(manifest.activity_id)
            openable = manifest.enabled or adapter is not None
            if openable:
                has_data = self.repository.has_data(user_id, manifest.activity_id)
                if not has_data and adapter is not None:
                    has_data = bool(adapter.legacy_sessions(user_id))
                test_only = not has_data and self.repository.has_hidden_test_data(user_id, manifest.activity_id)
            tabs.append(TabInfo(manifest.activity_id, manifest.display_name, enabled=openable, has_data=has_data,
                                coming_soon=not openable, test_only=test_only))
        return tabs

    def sessions(self, user_id: str, activity_id: str) -> list[SessionChoice]:
        activity_id = canonical_activity_id(activity_id)
        choices = [SessionChoice(ref.activity_id, ref.session_id, ref.session_date, ref.status, ref.started_at, False,
                                 ref.test_mode, ref.partial)
                   for ref in self.repository.list_sessions(user_id, activity_id)]
        known = {c.session_id for c in choices}
        adapter = self._adapter(activity_id)
        if adapter is not None:
            choices += [c for c in adapter.legacy_sessions(user_id) if c.session_id not in known]
        return sorted(choices, key=lambda c: c.started_at)

    def load(self, user_id: str, activity_id: str, session_id: str) -> ReportContext:
        activity_id = canonical_activity_id(activity_id)
        registered = self.registry.get(activity_id)
        adapter = registered.report_adapter
        if adapter is None:
            raise LookupError(f"no ReportAdapter registered for {activity_id}")
        try:
            loaded = self.repository.load(user_id, activity_id, session_id)
        except KeyError:
            context = adapter.legacy_context(user_id, session_id, registered.manifest)
            if context is None:
                raise
            return context
        rescore = getattr(adapter, "rescore", None)
        if rescore is not None:  # 채점 규칙이 바뀌었을 수 있는 활동은 저장된 결과가 아니라 원자료에서 다시 계산한 값을 보여 준다
            folder = self.repository.session_folder(user_id, activity_id, session_id)
            if folder is not None:
                loaded = rescore(loaded, folder)
        return ReportContext(user_id, activity_id, session_id, registered.manifest, adapter, loaded.trials,
                             loaded.summary, loaded.result, legacy=False, session_date=loaded.session_date)

    def comparable_contexts(self, user_id: str, activity_id: str, scoring_version: str | None,
                            limit: int | None = None) -> list[ReportContext]:
        """추이용: 같은 scoring_version의 세션만 모은다(다른 버전은 섞지 않는다, D14)."""
        contexts = []
        for choice in self.sessions(user_id, activity_id):
            context = self.load(user_id, activity_id, choice.session_id)
            if context.scoring_version == scoring_version:
                contexts.append(context)
        return contexts[-limit:] if limit else contexts
