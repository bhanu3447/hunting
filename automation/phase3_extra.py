"""Phase 3 extras run from postprocess: awaiting-approval notes, auto-generation for Excellent jobs, quota note.
Pure builders + small store calls; callers wrap each in a fail-soft step."""
from __future__ import annotations

from datetime import UTC, datetime

from automation.notify import EXCELLENT_MIN, note
from automation.report import ist_day

AUTO_GEN_PER_RUN = 5  # same as the worker's `--max 5` per run


def awaiting_notes(user_id: str, apps: list[dict]) -> list[dict]:
    rows = []
    for a in apps:
        what = f"{a.get('job_title') or 'job'} at {a.get('company_name') or 'company'}"
        rows.append(note(user_id, "awaiting_approval", f"Approve application: {what}",
                         "Package is ready and waits for your approval", "#/queue", f"awaiting_approval:{a['id']}"))
    return rows


def _utc_midnight(now: datetime) -> datetime:
    return now.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)


def _budget(store, user_id: str, settings: dict, now: datetime) -> int:
    """How many requests may still be queued today: AI daily limit minus usage and today's queued requests."""
    if not settings.get("ai_enabled", True):
        return AUTO_GEN_PER_RUN  # rules-only drafts cost no AI quota
    left = int(settings.get("ai_daily_request_limit") or 0) - store.ai_usage_on(user_id, now.astimezone(UTC).date())
    left -= store.count_generation_requests(user_id, _utc_midnight(now))
    return max(0, min(AUTO_GEN_PER_RUN, left))


def auto_generate(store, user_id: str, scored: list[dict], new_ids: set[str], now: datetime) -> int:
    """Queue generation_requests for new Excellent, eligible jobs when settings.auto_generate_for_excellent."""
    settings = store.get_ai_settings(user_id)
    if not settings.get("auto_generate_for_excellent"):
        return 0
    picks = sorted((j for j in scored if j["id"] in new_ids and not j["ineligible"] and j["score"] >= EXCELLENT_MIN),
                   key=lambda j: -j["score"])
    resume_id = store.master_resume_id(user_id) if picks else None
    if not picks or resume_id is None:
        return 0
    taken = store.requested_job_ids(user_id, [j["id"] for j in picks])
    todo = [j for j in picks if j["id"] not in taken][:_budget(store, user_id, settings, now)]
    store.insert_generation_requests([{"user_id": user_id, "job_id": j["id"], "base_resume_id": resume_id,
                                       "use_ai": bool(settings.get("ai_enabled", True)), "status": "pending",
                                       "requested_at": now.isoformat()}
                                      for j in todo])
    return len(todo)


def quota_notes(store, user_id: str, now: datetime) -> list[dict]:
    """quota_exhausted (one per IST day) once today's AI usage reached the daily limit or a draft was paused.
    The worker marks a paused request `done` and flags its draft (`resume_versions.jd_analysis.quota_paused`),
    so paused drafts count as well as requests in status `quota_paused` (a 429 can pause below the limit)."""
    settings = store.get_ai_settings(user_id)
    if not settings.get("ai_enabled", True):
        return []
    limit = int(settings.get("ai_daily_request_limit") or 0)
    used = store.ai_usage_on(user_id, now.astimezone(UTC).date())
    since = _utc_midnight(now)
    paused = (store.count_generation_requests(user_id, since, "quota_paused")
              + store.count_paused_drafts(user_id, since))
    over = limit > 0 and used >= limit
    if not over and not paused:
        return []
    body = (f"{used}/{limit} AI requests used" if over or limit <= 0 else
            f"AI provider quota hit ({paused} draft(s) paused, {used}/{limit} used)")
    day = ist_day(now).isoformat()
    return [note(user_id, "quota_exhausted", "AI quota exhausted for today",
                 f"{body}; drafts fall back to rules until the quota resets", "#/usage", f"quota_exhausted:{day}")]
