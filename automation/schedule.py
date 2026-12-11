"""Per-user run hours (job_preferences.run_hours_ist) and request kinds. The workflow cron is hourly; this
decides whether a scheduled run is due for a user. Manual requests / manual dispatch always run."""
from __future__ import annotations

from datetime import datetime

from automation.report import IST

DEFAULT_HOURS = (8, 13, 19)


def run_hours(prefs: dict) -> list[int] | None:
    """The user's hours, or None when the column is absent (migration 0005 not applied = always run)."""
    raw = prefs.get("run_hours_ist")
    if raw is None:
        return None
    return sorted({int(h) for h in raw if str(h).lstrip("-").isdigit() and 0 <= int(h) <= 23})


def is_due(prefs: dict, now: datetime) -> bool:
    hours = run_hours(prefs)
    return hours is None or now.astimezone(IST).hour in hours


def request_kind(req: dict) -> str:
    return req.get("kind") or "discover"
