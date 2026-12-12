"""Phase 3 post-processing after scoring: expiry, companies + verification, notifications, daily report.
Every step is fail-soft (a missing 0003 migration or a DB error never fails discovery); step errors go
into stats["phase3"]["errors"]."""
from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from automation import mailer, notify, phase3_extra
from automation.companies import sync_companies
from automation.report import ist_day, write_daily_report
from job_sources.http import HttpClient

EXPIRE_AFTER = timedelta(days=3)  # ~3 runs-days without the job in a successful feed of its source


def verify_limit() -> int:
    try:
        return int(os.environ.get("HUNT_VERIFY_PER_RUN") or 25)
    except ValueError:
        return 25


@dataclass
class RunContext:
    user_id: str
    run_id: str
    now: datetime
    scored: list[dict] = field(default_factory=list)  # job dict + id, score, category, ineligible
    new_ids: set[str] = field(default_factory=set)
    per_source: dict = field(default_factory=dict)
    verify_limit: int = 25


def ok_sources(per_source: dict) -> list[str]:
    """Sources fetched completely, with jobs and without any error this run (only these can prove a job
    disappeared). A truncated fetch (relevant cap hit / pages left unread) never proves anything."""
    return sorted(n for n, s in per_source.items()
                  if not s.get("errors") and s.get("fetched") and not s.get("truncated"))


def expiry_skipped(per_source: dict) -> list[str]:
    """Sources whose fetch was truncated: expiry skipped for them this run (reported in the run summary)."""
    return sorted(n for n, s in per_source.items() if s.get("truncated"))


def audit(store, user_id: str, action: str, run_id: str | None, details: dict, log) -> None:
    try:
        store.add_audit({"user_id": user_id, "action": action, "entity": "automation_run", "entity_id": run_id,
                         "details": details})
    except Exception as exc:  # audit must never break a run
        log.warning("audit_failed", user_id=user_id, action=action, error=f"{type(exc).__name__}: {exc}")


def _step(name: str, fn: Callable[[], Any], errors: list[str], log, default: Any = None) -> Any:
    try:
        return fn()
    except Exception as exc:
        errors.append(f"{name}: {type(exc).__name__}: {exc}"[:300])
        log.warning("phase3_step_failed", step=name, error=f"{type(exc).__name__}: {exc}")
        return default


def _expire(store, ctx: RunContext) -> list[dict]:
    return store.expire_jobs(ctx.user_id, ok_sources(ctx.per_source), ctx.now - EXPIRE_AFTER)


def _expiry_notes(store, ctx: RunContext, expired: list[dict]) -> list[dict]:
    if not expired:
        return []
    saved = store.saved_job_ids(ctx.user_id, [j["id"] for j in expired])
    return notify.expiry_notes(ctx.user_id, expired, saved)


def postprocess(store, http: HttpClient, ctx: RunContext, log) -> dict:
    errors: list[str] = []
    uid, now = ctx.user_id, ctx.now
    expired = _step("expire", lambda: _expire(store, ctx), errors, log, [])
    skipped = expiry_skipped(ctx.per_source)
    if skipped:
        log.info("expiry_skipped", sources=skipped, reason="truncated fetch")
    client = HttpClient(client=http.client, retries=0)  # verification: one attempt per URL, shared transport
    companies = _step("companies", lambda: sync_companies(store, client, uid, ctx.scored, ctx.new_ids, now,
                                                          ctx.verify_limit), errors, log, {})
    follow_ups = _step("follow_ups", lambda: store.due_follow_ups(uid, ist_day(now)), errors, log, [])
    interviews = _step("interviews", lambda: store.upcoming_interviews(uid, now, now + timedelta(hours=24)),
                       errors, log, [])
    rows = notify.run_notes(uid, ctx.run_id, ctx.scored, ctx.new_ids, ctx.per_source)
    rows += _step("expiry_notes", lambda: _expiry_notes(store, ctx, expired), errors, log, [])
    rows += notify.reminder_notes(uid, follow_ups, interviews)
    awaiting = _step("awaiting", lambda: store.awaiting_applications(uid), errors, log, [])
    rows += phase3_extra.awaiting_notes(uid, awaiting)
    queued = _step("auto_generate", lambda: phase3_extra.auto_generate(store, uid, ctx.scored, ctx.new_ids, now),
                   errors, log, 0)
    rows += _step("quota", lambda: phase3_extra.quota_notes(store, uid, now), errors, log, [])
    run_errors = [f"{n}: {e}" for n, s in ctx.per_source.items() for e in s.get("errors") or []]
    report = _step("daily_report", lambda: write_daily_report(store, uid, now, ctx.per_source,
                                                              [*run_errors, *errors], len(follow_ups)), errors, log)
    first_today = bool(report) and report[1]["dedup_key"] not in _step(
        "mail_check", lambda: store.notification_keys(uid, [report[1]["dedup_key"]]), errors, log, set())
    if report:
        rows.append(report[1])
    sent = _step("notifications", lambda: notify.emit(store, uid, rows), errors, log, 0)
    if first_today and mailer.configured():  # once per IST day (same dedup key as the notification)
        _step("email_report", lambda: mailer.send_report(report[0], ist_day(now).isoformat()), errors, log)
    return {"expired": len(expired), "expiry_skipped": skipped, "companies": companies,
            "notifications": sent, "auto_generated": queued, "errors": errors}
