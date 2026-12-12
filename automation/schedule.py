"""Per-user run hours (job_preferences.run_hours_ist) and request kinds. The workflow cron is hourly; this
decides whether a scheduled run is due for a user. Manual requests / manual dispatch always run.
Catch-up (2026-12-12): GitHub drops most scheduled runs (1 of ~21 fired on 2026-12-12), so a scheduled run is also
due when the user's last completed run (automation_runs status success/partial/skipped) started before their most
recent due run hour (today or yesterday, IST)."""
from __future__ import annotations

from datetime import datetime, timedelta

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


def last_due_time(prefs: dict, now: datetime) -> datetime | None:
    """Most recent run hour (HH:00 IST) at or before `now`, looking at today and yesterday. None when the column
    is absent or holds no valid hour."""
    hours = run_hours(prefs)
    local = now.astimezone(IST)
    for back in (0, 1):
        day = (local - timedelta(days=back)).date()
        for hour in sorted(hours or [], reverse=True):
            due = datetime(day.year, day.month, day.day, hour, tzinfo=IST)
            if due <= local:
                return due
    return None


def is_overdue(prefs: dict, now: datetime, last_run: datetime | None) -> bool:
    """A due run hour passed with no completed run since (missed cron). No run in the lookback window = overdue."""
    due = last_due_time(prefs, now)
    return due is not None and (last_run is None or last_run < due)


def should_run(prefs: dict, now: datetime, last_run: datetime | None, pending: bool) -> bool:
    """Scheduled-run gate: pending discover request, or the current IST hour is a run hour (absent column = always),
    or a missed run hour needs catching up."""
    return pending or is_due(prefs, now) or is_overdue(prefs, now, last_run)


def request_kind(req: dict) -> str:
    return req.get("kind") or "discover"
