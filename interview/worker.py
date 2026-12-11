"""Interview prep worker: ``python -m interview.worker [--dry-run] [--max N] [--no-ai]``.

Creates one ``interview_prep`` row for every application in a shortlisted-or-later status that has none
(unique (user_id, application_id); existing rows and their progress are never touched). AI enrichment
only when the user's settings allow it, GEMINI_API_KEY is set and the UsageGuard quota has room.
"""
from __future__ import annotations

import argparse
import json
import sys
from typing import Any

import httpx

from ai.provider import get_provider
from ai.usage import UsageGuard
from interview.prep import build_prep, progress
from resume.store import MemoryStore, StoreError, SupabaseStore

PREP_STATUSES = ("shortlisted", "resume_generated", "awaiting_approval", "ready_to_apply", "application_submitted",
                 "recruiter_contacted", "screening_scheduled", "technical_interview", "managerial_interview",
                 "hr_interview", "on_hold", "offer_received")
_APP_FIELDS = "id,user_id,job_id,company_name,job_title,status"


class PrepStore(SupabaseStore):
    def applications_needing_prep(self, limit: int) -> list[dict]:
        apps = self._rows("applications", {"status": f"in.({','.join(PREP_STATUSES)})", "select": _APP_FIELDS,
                                           "order": "updated_at.desc", "limit": 1000})
        have: set[str] = set()
        ids = [a["id"] for a in apps]
        for i in range(0, len(ids), 50):
            rows = self._rows("interview_prep", {"application_id": f"in.({','.join(ids[i:i + 50])})",
                                                 "select": "application_id"})
            have |= {r["application_id"] for r in rows}
        return [a for a in apps if a["id"] not in have][: max(0, limit)]

    def get_breakdown(self, user_id: str, job_id: str) -> dict | None:
        row = self._one("job_matches", {"job_id": f"eq.{job_id}", "user_id": f"eq.{user_id}", "select": "breakdown"})
        return row["breakdown"] if row else None

    def insert_prep(self, row: dict) -> None:
        self._write("POST", "interview_prep", row, {"on_conflict": "user_id,application_id"},
                    prefer="resolution=ignore-duplicates")


class MemoryPrepStore(MemoryStore):
    def __init__(self, applications=None, breakdowns=None, preps=None, **kw) -> None:
        super().__init__(**kw)
        self.applications = list(applications or [])
        self.breakdowns = dict(breakdowns or {})   # job_id -> breakdown
        self.preps = list(preps or [])

    def applications_needing_prep(self, limit: int) -> list[dict]:
        have = {p["application_id"] for p in self.preps}
        return [a for a in self.applications if a["status"] in PREP_STATUSES and a["id"] not in have][:limit]

    def get_breakdown(self, user_id, job_id):
        return self.breakdowns.get(job_id)

    def insert_prep(self, row: dict) -> None:
        if not any(p["user_id"] == row["user_id"] and p["application_id"] == row["application_id"] for p in self.preps):
            self.preps.append(dict(row))


def _job_for(store: Any, app: dict) -> dict:
    job = store.get_job(app["user_id"], app["job_id"]) if app.get("job_id") else None
    return job or {"title": app.get("job_title"), "company_name": app.get("company_name"), "description": ""}


def _ai(store: Any, user_id: str, use_ai: bool) -> tuple[Any, Any]:
    if not use_ai:
        return None, None
    settings = store.get_settings(user_id)
    provider = get_provider(settings)
    if provider is None:
        return None, None
    guard = UsageGuard(store, user_id, provider.name, int(settings.get("ai_daily_request_limit") or 0),
                       int(settings.get("ai_monthly_request_limit") or 0))
    return provider, guard


def prep_row(store: Any, app: dict, use_ai: bool = True) -> dict:
    job = _job_for(store, app)
    breakdown = store.get_breakdown(app["user_id"], app["job_id"]) if app.get("job_id") else None
    provider, guard = _ai(store, app["user_id"], use_ai)
    prep = build_prep(job, store.get_profile(app["user_id"]) or {}, breakdown, provider=provider, guard=guard)
    return {"user_id": app["user_id"], "application_id": app["id"], "job_id": app.get("job_id"),
            "topics": prep["topics"], "checklist": prep["checklist"],
            "progress": progress(prep["topics"], prep["checklist"]), "generator": prep["generator"]}


def run(store: Any, limit: int = 20, use_ai: bool = True) -> dict[str, Any]:
    stats = {"created": 0, "failed": 0, "ai": 0}
    for app in store.applications_needing_prep(limit):
        try:
            row = prep_row(store, app, use_ai)
            store.insert_prep(row)
        except (StoreError, httpx.HTTPError, KeyError, ValueError) as exc:
            stats["failed"] += 1
            print(f"prep failed for application {app.get('id')}: {type(exc).__name__}: {exc}"[:300], file=sys.stderr)
            continue
        stats["created"] += 1
        stats["ai"] += row["generator"] == "ai"
    return stats


def demo_store() -> MemoryPrepStore:
    uid = "00000000-0000-0000-0000-000000000001"
    job = {"id": "job-demo", "user_id": uid, "title": "Java Backend Engineer", "company_name": "Quillsoft Labs",
           "description": "Java 17, Spring Boot microservices, Kafka, Redis caching and PostgreSQL. 3+ years.",
           "min_experience": 3, "required_skills": []}
    return MemoryPrepStore(
        applications=[{"id": "app-demo", "user_id": uid, "job_id": "job-demo", "company_name": "Quillsoft Labs",
                       "job_title": "Java Backend Engineer", "status": "application_submitted"}],
        breakdowns={"job-demo": {"matched_skills": ["java", "spring boot", "postgresql"],
                                 "missing_skills": ["kafka", "redis"]}},
        jobs=[job], profiles={uid: {"user_id": uid, "years_experience": 3, "skills": ["Java", "Spring Boot"]}})


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dry-run", action="store_true", help="demo data in memory, print the prep, write nothing")
    ap.add_argument("--max", type=int, default=20)
    ap.add_argument("--no-ai", action="store_true")
    args = ap.parse_args(argv)
    try:
        store: Any = demo_store() if args.dry_run else PrepStore.from_env()
    except StoreError as exc:
        print(f"store unavailable: {exc}", file=sys.stderr)
        return 2
    try:
        stats = run(store, args.max, use_ai=not args.no_ai and not args.dry_run)
    finally:
        store.close()
    if args.dry_run:
        for p in store.preps:
            cats: dict[str, int] = {}
            for t in p["topics"]:
                cats[t["category"]] = cats.get(t["category"], 0) + 1
            print(json.dumps({"application_id": p["application_id"], "categories": cats,
                              "checklist": len(p["checklist"]), "progress": p["progress"]}))
    print(json.dumps(stats))
    return 1 if stats["failed"] and not stats["created"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
