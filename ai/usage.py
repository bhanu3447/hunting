"""Daily/monthly AI request budgets backed by public.usage_metrics (store interface)."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Protocol


class UsageStore(Protocol):
    def get_usage(self, user_id: str, day_from: date, day_to: date, provider: str) -> int:
        """Total requests in [day_from, day_to]."""
        ...

    def add_usage(
        self, user_id: str, day: date, provider: str, requests: int, tokens_in: int, tokens_out: int
    ) -> None: ...


class MemoryUsageStore:
    def __init__(self) -> None:
        self.rows: dict[tuple[str, date, str], dict[str, int]] = {}

    def get_usage(self, user_id: str, day_from: date, day_to: date, provider: str) -> int:
        return sum(
            r["requests"]
            for (u, d, p), r in self.rows.items()
            if u == user_id and p == provider and day_from <= d <= day_to
        )

    def add_usage(
        self, user_id: str, day: date, provider: str, requests: int, tokens_in: int, tokens_out: int
    ) -> None:
        r = self.rows.setdefault((user_id, day, provider), {"requests": 0, "tokens_in": 0, "tokens_out": 0})
        r["requests"] += requests
        r["tokens_in"] += tokens_in
        r["tokens_out"] += tokens_out


def _utc_today() -> date:
    return datetime.now(UTC).date()


class UsageGuard:
    """check() before each AI call; record(usage) after each call that reached the provider."""

    def __init__(
        self,
        store: UsageStore,
        user_id: str,
        provider: str,
        daily_limit: int,
        monthly_limit: int,
        today: Callable[[], date] = _utc_today,
    ) -> None:
        self.store = store
        self.user_id = user_id
        self.provider = provider
        self.daily_limit = daily_limit
        self.monthly_limit = monthly_limit
        self._today = today

    def check(self) -> bool:
        d = self._today()
        if self.store.get_usage(self.user_id, d, d, self.provider) >= self.daily_limit:
            return False
        return self.store.get_usage(self.user_id, d.replace(day=1), d, self.provider) < self.monthly_limit

    def record(self, usage: dict) -> None:
        usage = usage or {}
        self.store.add_usage(
            self.user_id,
            self._today(),
            self.provider,
            1,
            int(usage.get("tokens_in") or 0),
            int(usage.get("tokens_out") or 0),
        )
