"""Discovery pipeline (KB §5): fetch -> normalize -> prefilter -> dedup -> enrich -> upsert jobs ->
score -> upsert job_matches -> Phase 3 post-processing (automation/phase3.py: expiry, companies + verification,
notifications, daily report) -> record automation_runs. Store = PostgrestStore or MemoryStore."""
from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Any

from automation.log import JsonLogger
from automation.phase3 import RunContext, audit, postprocess, verify_limit
from automation.schedule import is_due, request_kind, should_run
from automation.verify_requests import process_verify_requests
from job_sources import BOARD_SOURCES, SOURCES
from job_sources.http import HttpClient, SourceError
from job_sources.models import Job
from job_sources.normalize import SourceConfig
from matching.engine import any_hit, load_rules, match, title_text

PREFILTER_WORDS = ["java", "spring"]


@dataclass
class Options:
    trigger: str = "schedule"
    requests_only: bool = False
    max_jobs_per_source: int = 200
    now: datetime = field(default_factory=lambda: datetime.now(UTC))
    verify_limit: int = field(default_factory=verify_limit)
    respect_hours: bool = False  # scheduled runs only: skip users whose run_hours_ist excludes the IST hour
    clock: Callable[[], float] = field(default=time.monotonic)  # elapsed time for automation_runs.finished_at


def prefilter(job: Job, prefs: dict) -> bool:
    """Keep a job when its title contains a target role (substring, case-insensitive) or the
    title/tags mention java/spring (keyword hit). Title/tags NFKC-normalised like the match text."""
    title = title_text({"title": job.title})
    if any(r.strip() and r.strip().lower() in title for r in prefs.get("target_roles") or []):
        return True
    return any_hit(title_text({"title": f"{title} {' '.join(job.tags)}"}), PREFILTER_WORDS)


def collect(http: HttpClient, prefs: dict, max_jobs: int, log: JsonLogger) -> tuple[list[Job], dict, int]:
    """Fetch every enabled source; one failing source never stops the others. The prefilter runs inside the
    adapters BEFORE the per-source cap (`SourceConfig.keep`, `normalize.cap`), so `max_jobs` only limits relevant
    jobs; irrelevant listed jobs come back too (they re-verify stored rows). Per-source stats: fetched, relevant,
    truncated (listing not fully read -> phase3 skips expiry for it), new, errors.
    Returns (jobs, per-source stats, number of sources that failed completely)."""
    jobs: list[Job] = []
    stats: dict[str, dict[str, Any]] = {}
    failed = 0
    for name in prefs.get("enabled_sources") or []:
        module = SOURCES.get(name)
        if module is None:
            continue
        boards = list(prefs.get(BOARD_SOURCES[name]) or []) if name in BOARD_SOURCES else []
        if name in BOARD_SOURCES and not boards:
            continue  # nothing configured for this ATS
        config = SourceConfig(boards=boards, max_jobs=max_jobs, keep=lambda j: prefilter(j, prefs))
        try:
            found = module.fetch(http, config)
            stats[name] = {"fetched": len(found), "relevant": sum(1 for j in found if config.relevant(j)),
                           "truncated": config.truncated, "new": 0, "errors": config.errors}
            jobs.extend(found)
            if config.truncated:
                log.info("source_truncated", source=name, max_jobs=max_jobs)
        except (SourceError, ValueError) as exc:
            failed += 1
            stats[name] = {"fetched": 0, "new": 0, "errors": [*config.errors, str(exc)]}
            log.warning("source_failed", source=name, error=str(exc))
    return jobs, stats, failed


def dedup(jobs: list[Job]) -> list[Job]:
    seen: dict[str, Job] = {}
    for job in jobs:
        seen.setdefault(job.dedup_key, job)
    return list(seen.values())


def _today_start(now: datetime) -> datetime:
    return now.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)


def run_user(store, http: HttpClient, prefs: dict, opts: Options, log: JsonLogger) -> dict:
    """One user's run. An unexpected error closes the automation_runs row as failed (never left 'running')
    and re-raises with `run_id` attached."""
    run_id = store.start_run(prefs["user_id"], opts.trigger, opts.now)
    t0 = opts.clock()
    try:
        return _run_user(store, http, prefs, opts, log, run_id, t0)
    except Exception as exc:
        try:
            store.finish_run(run_id, "failed", {}, f"{type(exc).__name__}: {exc}"[:300], _finished(opts, t0))
        except Exception as inner:  # the DB may be the thing that failed
            log.warning("finish_run_failed", run_id=run_id, error=f"{type(inner).__name__}: {inner}")
        exc.run_id = run_id  # type: ignore[attr-defined]
        raise


def _finished(opts: Options, t0: float) -> datetime:
    """Run end time = run start (opts.now) + elapsed; opts.now alone made finished_at equal started_at."""
    return opts.now + timedelta(seconds=max(0.0, opts.clock() - t0))


def _run_user(store, http: HttpClient, prefs: dict, opts: Options, log: JsonLogger, run_id: str,
              t0: float) -> dict:
    user_id, now = prefs["user_id"], opts.now
    audit(store, user_id, "automation.run_started", run_id, {"trigger": opts.trigger}, log)
    limit = int(prefs.get("daily_discover_limit") if prefs.get("daily_discover_limit") is not None else 100)
    remaining = max(0, limit - store.count_new_jobs(user_id, _today_start(now)))
    if remaining == 0:
        stats = {"totals": {"new": 0, "cap_reached": True}}
        phase3 = postprocess(store, http, RunContext(user_id, run_id, now, verify_limit=opts.verify_limit), log)
        audit(store, user_id, "automation.run_finished", run_id, {"status": "skipped"}, log)
        store.finish_run(run_id, "skipped", stats, "daily discover limit reached", _finished(opts, t0))
        return {"user_id": user_id, "run_id": run_id, "status": "skipped", "stats": stats, "phase3": phase3}

    jobs, per_source, failed = collect(http, prefs, opts.max_jobs_per_source, log)
    kept = dedup([j for j in jobs if not j.is_expired and prefilter(j, prefs)])
    existing = store.existing_jobs(user_id, [j.dedup_key for j in kept])
    fresh = [j for j in kept if j.dedup_key not in existing]
    allowed = fresh[:remaining]

    profile = store.get_profile(user_id) or {}
    rules = load_rules()
    results = {j.dedup_key: match(j.as_dict(), profile, prefs, rules) for j in kept}
    stamp = now.isoformat()
    rows = [{**results[j.dedup_key]["enriched"], "user_id": user_id, "discovered_at": stamp,
             "last_verified_at": stamp} for j in allowed]
    inserted = store.insert_jobs(rows)
    # every job still listed in a feed is re-verified (expiry counts on this), not only prefiltered ones
    store.touch_jobs(user_id, sorted({j.dedup_key for j in jobs if not j.is_expired} - set(inserted)), now)

    ids = {**existing, **inserted}
    store.upsert_matches([
        {"job_id": ids[k], "user_id": user_id, "score": r["score"], "category": r["category"],
         "ineligible": r["ineligible"], "breakdown": r["breakdown"], "computed_at": stamp}
        for k, r in results.items() if k in ids
    ])
    for j in allowed:
        if j.dedup_key in inserted:
            per_source[j.source]["new"] += 1

    enabled = len(per_source)
    status = "failed" if enabled and failed == enabled else ("partial" if failed else "success")
    totals = {"fetched": len(jobs), "prefiltered": len(kept), "new": len(inserted), "existing": len(existing),
              "capped": len(fresh) - len(allowed), "scored": sum(1 for k in results if k in ids),
              "sources_failed": failed}
    scored = [{**results[k]["enriched"], "id": ids[k], "score": r["score"], "category": r["category"],
               "ineligible": r["ineligible"]} for k, r in results.items() if k in ids]
    ctx = RunContext(user_id, run_id, now, scored, set(inserted.values()), per_source, opts.verify_limit)
    phase3 = postprocess(store, http, ctx, log)
    stats = {**per_source, "totals": totals}
    audit(store, user_id, "automation.run_finished", run_id, {"status": status, "totals": totals}, log)
    store.finish_run(run_id, status, stats, f"{failed} source(s) failed" if failed else None,
                     _finished(opts, t0))
    return {"user_id": user_id, "run_id": run_id, "status": status, "stats": stats, "phase3": phase3}


CATCH_UP_LOOKBACK = timedelta(hours=48)  # covers "yesterday's last run hour" from any time today


def _last_runs(store, users: list[dict], pending: dict, now: datetime, log: JsonLogger) -> dict[str, datetime]:
    """One automation_runs query, only when some user is not already due by request/hour. A failing query only
    disables catch-up for this run (the hour gate still works)."""
    if all(u["user_id"] in pending or is_due(u, now) for u in users):
        return {}
    try:
        return store.last_runs(now - CATCH_UP_LOOKBACK)
    except Exception as exc:
        log.warning("last_runs_failed", error=f"{type(exc).__name__}: {exc}")
        return {u["user_id"]: now for u in users}  # treat as "ran just now" -> no catch-up


def _scheduled_users(store, users: list[dict], pending: dict, now: datetime, log: JsonLogger) -> list[dict]:
    last = _last_runs(store, users, pending, now, log)
    due = [u for u in users if should_run(u, now, last.get(u["user_id"]), u["user_id"] in pending)]
    caught_up = [u["user_id"] for u in due if u["user_id"] not in pending and not is_due(u, now)]
    log.info("schedule_filter", users=len(users), due=len(due), catch_up=len(caught_up))
    return due


def run(store, http: HttpClient, opts: Options, log: JsonLogger) -> dict:
    pending: dict[str, list[str]] = {}
    verify_reqs: list[dict] = []
    for req in store.pending_requests():
        if request_kind(req) == "verify":
            verify_reqs.append(req)
        else:
            pending.setdefault(req["user_id"], []).append(req["id"])
    verified = process_verify_requests(store, http, verify_reqs, opts.now, log)
    users = store.list_users()
    if opts.requests_only:
        users = [u for u in users if u["user_id"] in pending]
    elif opts.respect_hours and opts.trigger == "schedule":
        users = _scheduled_users(store, users, pending, opts.now, log)
    results = []
    for prefs in users:
        trigger = "request" if opts.requests_only else opts.trigger
        try:
            res = run_user(store, http, prefs, replace(opts, trigger=trigger), log)
        except Exception as exc:  # isolate users: one bad profile/DB error must not stop the rest
            log.error("user_failed", user_id=prefs.get("user_id"), error=f"{type(exc).__name__}: {exc}")
            res = {"user_id": prefs.get("user_id"), "run_id": getattr(exc, "run_id", None), "status": "failed",
                   "error": str(exc)}
        for req_id in pending.get(prefs["user_id"], []):
            store.mark_request(req_id, res.get("run_id"), opts.now)
        log.info("user_done", user_id=res["user_id"], status=res["status"],
                 totals=res.get("stats", {}).get("totals"), phase3=res.get("phase3"))
        results.append(res)
    statuses = [r["status"] for r in results]
    overall = "failed" if statuses and all(s == "failed" for s in statuses) else (
        "partial" if any(s in ("failed", "partial") for s in statuses) else "success")
    return {"status": overall, "users": len(results), "results": results, "verify_requests": verified}
