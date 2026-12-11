"""Daily report (one row per user per IST day, re-upserted every run) + daily_summary notification."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from automation.notify import note

IST = timezone(timedelta(hours=5, minutes=30))
MAX_ERRORS = 20
TOP = 5


def ist_day(now: datetime) -> date:
    return now.astimezone(IST).date()


def ist_day_start(now: datetime) -> datetime:
    local = now.astimezone(IST)
    return local.replace(hour=0, minute=0, second=0, microsecond=0)


def merge_sources(prev: dict, per_source: dict) -> dict:
    out = {k: dict(v) for k, v in (prev or {}).items()}
    for name, s in per_source.items():
        cur = out.setdefault(name, {"runs": 0, "fetched": 0, "new": 0, "errors": 0})
        cur["runs"] += 1
        cur["fetched"] += int(s.get("fetched") or 0)
        cur["new"] += int(s.get("new") or 0)
        cur["errors"] += len(s.get("errors") or [])
    return out


def build_summary(store, user_id: str, now: datetime, per_source: dict, errors: list[str],
                  follow_ups_due: int) -> dict:
    day = ist_day(now)
    prev = store.get_daily_report(user_id, day) or {}
    jobs = store.jobs_since(user_id, ist_day_start(now))
    eligible = [j for j in jobs if j.get("score") is not None and not j.get("ineligible")]
    top = sorted(eligible, key=lambda j: -j["score"])[:TOP]
    return {
        "new_jobs": len(jobs),
        "excellent": sum(1 for j in eligible if j.get("category") == "excellent"),
        "good": sum(1 for j in eligible if j.get("category") == "good"),
        "verified_companies": store.count_rows("companies", user_id, {"status": "eq.verified"}),
        "awaiting_approval": store.count_rows("applications", user_id, {"approval_status": "eq.awaiting"}),
        "interviews_upcoming": len(store.upcoming_interviews(user_id, now, now + timedelta(days=7))),
        "follow_ups_due": follow_ups_due,
        "top_jobs": [{"id": j["id"], "title": j["title"], "company": j["company_name"], "score": j["score"]}
                     for j in top],
        "sources": merge_sources(prev.get("sources") or {}, per_source),
        "errors": ([*(prev.get("errors") or []), *errors])[-MAX_ERRORS:],
    }


def write_daily_report(store, user_id: str, now: datetime, per_source: dict, errors: list[str],
                       follow_ups_due: int) -> tuple[dict, dict]:
    """Upsert today's report; return (summary, daily_summary notification row, dedup one per IST day)."""
    day = ist_day(now)
    summary = build_summary(store, user_id, now, per_source, errors, follow_ups_due)
    store.upsert_daily_report(user_id, day, summary)
    body = (f"{summary['new_jobs']} new job(s), {summary['excellent']} excellent, {summary['good']} good; "
            f"{summary['follow_ups_due']} follow-up(s) due, {summary['interviews_upcoming']} interview(s) this week")
    return summary, note(user_id, "daily_summary", f"Daily summary {day.isoformat()}", body, "#/",
                         f"daily_summary:{day.isoformat()}")
