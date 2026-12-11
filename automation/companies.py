"""Company rows per user (unique user_id,norm_name), re-verification of stale companies, jobs.company_id."""
from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any

from job_sources.normalize import norm_company
from verification import verify_company

STALE_AFTER = timedelta(days=14)
PLACEHOLDER = norm_company("Unknown company")


def _ts(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str) and value:
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def is_stale(company: dict, now: datetime) -> bool:
    ts = _ts(company.get("last_verified_at"))
    return ts is None or ts < now - STALE_AFTER


def group_jobs(jobs: list[dict]) -> dict[str, list[dict]]:
    groups: dict[str, list[dict]] = {}
    for job in jobs:
        name = norm_company(job.get("company_name"))
        if name and name != PLACEHOLDER:
            groups.setdefault(name, []).append(job)
    return groups


def ensure_companies(store, user_id: str, groups: dict[str, list[dict]]) -> tuple[dict[str, dict], set[str]]:
    """Return ({norm_name: company row}, norm names inserted now)."""
    known = store.get_companies(user_id, list(groups))
    missing = [{"user_id": user_id, "name": groups[n][0]["company_name"], "norm_name": n}
               for n in groups if n not in known]
    inserted = store.insert_companies(missing)
    known.update(inserted)
    lost = [n for n in groups if n not in known]  # inserted concurrently by someone else
    if lost:
        known.update(store.get_companies(user_id, lost))
    return known, set(inserted)


def verify_and_store(store, client, company_id: str, name: str, jobs: list[dict], now: datetime) -> dict:
    """Run the verification checks for one company and write the result onto its row."""
    res = verify_company(name, jobs, client, now)
    store.update_company(company_id, {
        "website": res["website"], "careers_url": res["careers_url"], "status": res["status"],
        "evidence": res["evidence"], "benefits": res["benefits"],
        "recruiter_questions": res["recruiter_questions"], "notes": res["notes"],
        "last_verified_at": now.isoformat()})
    return res


def sync_companies(store, client, user_id: str, jobs: list[dict], new_ids: set[str], now: datetime,
                   limit: int) -> dict:
    """`jobs` = scored job dicts with `id`. Verifies at most `limit` stale companies (oldest first) and links
    jobs: all jobs of companies created/verified now, otherwise only jobs inserted this run."""
    groups = group_jobs(jobs)
    if not groups:
        return {"seen": 0, "created": 0, "verified": 0, "statuses": {}}
    known, created = ensure_companies(store, user_id, groups)
    floor = datetime.min.replace(tzinfo=UTC)
    stale = sorted((n for n in groups if n in known and is_stale(known[n], now)),
                   key=lambda n: _ts(known[n].get("last_verified_at")) or floor)
    statuses: Counter[str] = Counter()
    verified: set[str] = set()
    for name in stale[:max(0, limit)]:
        res = verify_and_store(store, client, known[name]["id"], groups[name][0]["company_name"], groups[name], now)
        statuses[res["status"]] += 1
        verified.add(name)
    for name, group in groups.items():
        if name not in known:
            continue
        ids = [j["id"] for j in group if name in created or name in verified or j["id"] in new_ids]
        if ids:
            store.link_jobs(user_id, known[name]["id"], ids)
    return {"seen": len(groups), "created": len(created), "verified": len(verified), "statuses": dict(statuses)}
