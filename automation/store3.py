"""Phase 3 store methods (companies, expiry, notifications, daily reports, audit) for PostgrestStore
(mixed into automation.db.PostgrestStore) and MemoryStore. Tables: supabase/migrations/0003_phase3_5.sql."""
from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

CLOSED_APPS = ("rejected", "withdrawn", "offer_accepted", "expired")


def _in(values) -> str:
    return "in.(" + ",".join(f'"{v}"' for v in values) + ")"


def _chunks(items: list, size: int = 50):
    for i in range(0, len(items), size):
        yield items[i : i + size]


def _count(resp) -> int:
    total = resp.headers.get("Content-Range", "*/0").rsplit("/", 1)[-1]
    return int(total) if total.isdigit() else 0


def _when(value) -> datetime:
    return value if isinstance(value, datetime) else datetime.fromisoformat(str(value))


class PostgrestPhase3:
    """Requires `self._req(method, table, params=, json=, prefer=, extra=)` from PostgrestStore."""

    def get_companies(self, user_id: str, norm_names: list[str]) -> dict[str, dict]:
        found: dict[str, dict] = {}
        for part in _chunks(sorted(set(norm_names))):
            rows = self._req("GET", "companies", params={"select": "id,norm_name,last_verified_at",
                                                         "user_id": f"eq.{user_id}", "norm_name": _in(part)}).json()
            found.update({r["norm_name"]: r for r in rows})
        return found

    def get_company(self, user_id: str, company_id: str) -> dict | None:
        rows = self._req("GET", "companies", params={"select": "id,name,norm_name", "user_id": f"eq.{user_id}",
                                                     "id": f"eq.{company_id}"}).json()
        return rows[0] if rows else None

    def company_jobs(self, user_id: str, company_id: str) -> list[dict]:
        return self._req("GET", "jobs", params={"select": "*", "user_id": f"eq.{user_id}",
                                                "company_id": f"eq.{company_id}", "limit": 50}).json()

    def insert_companies(self, rows: list[dict]) -> dict[str, dict]:
        if not rows:
            return {}
        resp = self._req("POST", "companies", params={"on_conflict": "user_id,norm_name",
                                                      "select": "id,norm_name,last_verified_at"},
                         json=rows, prefer="resolution=ignore-duplicates,return=representation")
        return {r["norm_name"]: r for r in resp.json()}

    def update_company(self, company_id: str, fields: dict) -> None:
        self._req("PATCH", "companies", params={"id": f"eq.{company_id}"}, json=fields, prefer="return=minimal")

    def link_jobs(self, user_id: str, company_id: str, job_ids: list[str]) -> None:
        for part in _chunks(sorted(set(job_ids))):
            self._req("PATCH", "jobs", params={"user_id": f"eq.{user_id}", "id": _in(part)},
                      json={"company_id": company_id}, prefer="return=minimal")

    def expire_jobs(self, user_id: str, sources: list[str], before: datetime) -> list[dict]:
        if not sources:
            return []
        return self._req("PATCH", "jobs", params={
            "user_id": f"eq.{user_id}", "source": _in(sorted(sources)), "is_expired": "eq.false",
            "last_verified_at": f"lt.{before.isoformat()}", "select": "id,title,company_name"},
            json={"is_expired": True}, prefer="return=representation").json()

    def saved_job_ids(self, user_id: str, job_ids: list[str]) -> set[str]:
        out: set[str] = set()
        for part in _chunks(sorted(set(job_ids))):
            rows = self._req("GET", "saved_jobs", params={"select": "job_id", "user_id": f"eq.{user_id}",
                                                          "job_id": _in(part)}).json()
            out.update(r["job_id"] for r in rows)
        return out

    def due_follow_ups(self, user_id: str, today: date) -> list[dict]:
        return self._req("GET", "applications", params={
            "select": "id,company_name,job_title,follow_up_date", "user_id": f"eq.{user_id}",
            "follow_up_date": f"lte.{today.isoformat()}", "status": f"not.{_in(CLOSED_APPS)}"}).json()

    def upcoming_interviews(self, user_id: str, start: datetime, end: datetime) -> list[dict]:
        return self._req("GET", "interviews", params={
            "select": "id,application_id,round,scheduled_at", "user_id": f"eq.{user_id}", "outcome": "eq.scheduled",
            "and": f"(scheduled_at.gte.{start.isoformat()},scheduled_at.lt.{end.isoformat()})"}).json()

    def notification_keys(self, user_id: str, keys: list[str]) -> set[str]:
        out: set[str] = set()
        for part in _chunks(sorted(set(keys))):
            rows = self._req("GET", "notifications", params={"select": "dedup_key", "user_id": f"eq.{user_id}",
                                                             "dedup_key": _in(part)}).json()
            out.update(r["dedup_key"] for r in rows)
        return out

    def insert_notifications(self, rows: list[dict]) -> None:
        # The dedup index is partial (where dedup_key is not null), which PostgREST on_conflict cannot target,
        # so callers pre-filter with notification_keys(); the workflow concurrency group prevents races.
        if rows:
            self._req("POST", "notifications", json=rows, prefer="return=minimal")

    def jobs_since(self, user_id: str, since: datetime) -> list[dict]:
        rows = self._req("GET", "jobs", params={
            "select": "id,title,company_name,job_matches(score,category,ineligible)", "user_id": f"eq.{user_id}",
            "discovered_at": f"gte.{since.isoformat()}"}).json()
        out = []
        for r in rows:
            m = r.pop("job_matches", None)
            m = (m[0] if m else None) if isinstance(m, list) else m
            out.append({**r, **(m or {})})
        return out

    def count_rows(self, table: str, user_id: str, filters: dict[str, str]) -> int:
        resp = self._req("GET", table, params={"select": "user_id", "user_id": f"eq.{user_id}", **filters},
                         prefer="count=exact", extra={"Range-Unit": "items", "Range": "0-0"})
        return _count(resp)

    def get_daily_report(self, user_id: str, day: date) -> dict | None:
        rows = self._req("GET", "daily_reports", params={"select": "summary", "user_id": f"eq.{user_id}",
                                                         "day": f"eq.{day.isoformat()}"}).json()
        return rows[0]["summary"] if rows else None

    def upsert_daily_report(self, user_id: str, day: date, summary: dict) -> None:
        self._req("POST", "daily_reports", params={"on_conflict": "user_id,day"},
                  json={"user_id": user_id, "day": day.isoformat(), "summary": summary},
                  prefer="resolution=merge-duplicates,return=minimal")

    def awaiting_applications(self, user_id: str) -> list[dict]:
        return self._req("GET", "applications", params={
            "select": "id,company_name,job_title", "user_id": f"eq.{user_id}", "approval_status": "eq.awaiting"}).json()

    def get_ai_settings(self, user_id: str) -> dict:
        rows = self._req("GET", "settings", params={"select": "*", "user_id": f"eq.{user_id}"}).json()
        return rows[0] if rows else {}

    def ai_usage_on(self, user_id: str, day: date) -> int:
        rows = self._req("GET", "usage_metrics", params={"select": "requests", "user_id": f"eq.{user_id}",
                                                         "day": f"eq.{day.isoformat()}"}).json()
        return sum(int(r.get("requests") or 0) for r in rows)

    def ai_usage_range(self, user_id: str, start: date, end: date) -> dict:
        """Summed usage_metrics rows (all providers) for start..end inclusive."""
        rows = self._req("GET", "usage_metrics", params={
            "select": "requests,tokens_in,tokens_out", "user_id": f"eq.{user_id}",
            "and": f"(day.gte.{start.isoformat()},day.lte.{end.isoformat()})"}).json()
        return {k: sum(int(r.get(k) or 0) for r in rows) for k in ("requests", "tokens_in", "tokens_out")}

    def master_resume_id(self, user_id: str) -> str | None:
        rows = self._req("GET", "resumes", params={"select": "id", "user_id": f"eq.{user_id}",
                                                   "is_master": "eq.true", "limit": 1}).json()
        return rows[0]["id"] if rows else None

    def requested_job_ids(self, user_id: str, job_ids: list[str]) -> set[str]:
        out: set[str] = set()
        for part in _chunks(sorted(set(job_ids))):
            rows = self._req("GET", "generation_requests", params={"select": "job_id", "user_id": f"eq.{user_id}",
                                                                   "job_id": _in(part)}).json()
            out.update(r["job_id"] for r in rows)
        return out

    def count_generation_requests(self, user_id: str, since: datetime, status: str | None = None) -> int:
        filters = {"requested_at": f"gte.{since.isoformat()}"}
        if status:
            filters["status"] = f"eq.{status}"
        return self.count_rows("generation_requests", user_id, filters)

    def count_paused_drafts(self, user_id: str, since: datetime) -> int:
        """Drafts written since `since` whose AI call was paused (quota): jd_analysis.quota_paused = true."""
        return self.count_rows("resume_versions", user_id, {"created_at": f"gte.{since.isoformat()}",
                                                            "jd_analysis->>quota_paused": "eq.true"})

    def insert_generation_requests(self, rows: list[dict]) -> None:
        if rows:
            self._req("POST", "generation_requests", json=rows, prefer="return=minimal")

    def add_audit(self, row: dict) -> None:
        self._req("POST", "audit_logs", json={**row, "actor": "automation"}, prefer="return=minimal")


class MemoryPhase3:
    """In-memory twin. Expects self.jobs/self.matches from MemoryStore; call _init_phase3() in __init__."""

    def _init_phase3(self) -> None:
        self.companies: dict[tuple[str, str], dict] = {}
        self.notifications: list[dict] = []
        self.daily_reports: dict[tuple[str, str], dict] = {}
        self.audit_logs: list[dict] = []
        self.saved: set[tuple[str, str]] = set()
        self.applications: list[dict] = []
        self.interviews: list[dict] = []
        self.settings: dict[str, dict] = {}
        self.usage: dict[tuple[str, str], int] = {}
        self.usage_tokens: dict[tuple[str, str], tuple[int, int]] = {}
        self.master_resumes: dict[str, str] = {}
        self.gen_requests: list[dict] = []
        self.versions: list[dict] = []  # resume_versions: user_id, created_at, jd_analysis

    def get_companies(self, user_id: str, norm_names: list[str]) -> dict[str, dict]:
        return {n: self.companies[(user_id, n)] for n in norm_names if (user_id, n) in self.companies}

    def get_company(self, user_id: str, company_id: str) -> dict | None:
        return next((c for (uid, _), c in self.companies.items() if uid == user_id and c["id"] == company_id), None)

    def company_jobs(self, user_id: str, company_id: str) -> list[dict]:
        return [j for (uid, _), j in self.jobs.items() if uid == user_id and j.get("company_id") == company_id]

    def insert_companies(self, rows: list[dict]) -> dict[str, dict]:
        out = {}
        for row in rows:
            key = (row["user_id"], row["norm_name"])
            if key not in self.companies:
                self.companies[key] = {"status": "unverified", "last_verified_at": None, **row,
                                       "id": str(uuid.uuid4())}
                out[row["norm_name"]] = self.companies[key]
        return out

    def update_company(self, company_id: str, fields: dict) -> None:
        for c in self.companies.values():
            if c["id"] == company_id:
                c.update(fields)

    def link_jobs(self, user_id: str, company_id: str, job_ids: list[str]) -> None:
        wanted = set(job_ids)
        for (uid, _), j in self.jobs.items():
            if uid == user_id and j["id"] in wanted:
                j["company_id"] = company_id

    def expire_jobs(self, user_id: str, sources: list[str], before: datetime) -> list[dict]:
        out = []
        for (uid, _), j in self.jobs.items():
            if uid == user_id and j["source"] in sources and not j.get("is_expired") and j["last_verified_at"] < before:
                j["is_expired"] = True
                out.append({"id": j["id"], "title": j["title"], "company_name": j["company_name"]})
        return out

    def saved_job_ids(self, user_id: str, job_ids: list[str]) -> set[str]:
        return {jid for jid in job_ids if (user_id, jid) in self.saved}

    def due_follow_ups(self, user_id: str, today: date) -> list[dict]:
        return [a for a in self.applications if a["user_id"] == user_id and a.get("follow_up_date")
                and a["follow_up_date"] <= today and a.get("status") not in CLOSED_APPS]

    def upcoming_interviews(self, user_id: str, start: datetime, end: datetime) -> list[dict]:
        return [i for i in self.interviews if i["user_id"] == user_id and i.get("outcome", "scheduled") == "scheduled"
                and i.get("scheduled_at") and start <= i["scheduled_at"] < end]

    def notification_keys(self, user_id: str, keys: list[str]) -> set[str]:
        have = {n["dedup_key"] for n in self.notifications if n["user_id"] == user_id}
        return have & set(keys)

    def insert_notifications(self, rows: list[dict]) -> None:
        self.notifications.extend(dict(r) for r in rows)

    def jobs_since(self, user_id: str, since: datetime) -> list[dict]:
        out = []
        for (uid, _), j in self.jobs.items():
            if uid == user_id and j["discovered_at"] >= since:
                m = self.matches.get(j["id"], {})
                out.append({"id": j["id"], "title": j["title"], "company_name": j["company_name"],
                            "score": m.get("score"), "category": m.get("category"), "ineligible": m.get("ineligible")})
        return out

    def count_rows(self, table: str, user_id: str, filters: dict[str, str]) -> int:
        rows: list[Any] = {"companies": list(self.companies.values()), "applications": self.applications,
                           "generation_requests": self.gen_requests}.get(table, [])
        want = {k: v.removeprefix("eq.") for k, v in filters.items()}
        return sum(1 for r in rows if r.get("user_id") == user_id and all(str(r.get(k)) == v for k, v in want.items()))

    def get_daily_report(self, user_id: str, day: date) -> dict | None:
        row = self.daily_reports.get((user_id, day.isoformat()))
        return row["summary"] if row else None

    def upsert_daily_report(self, user_id: str, day: date, summary: dict) -> None:
        self.daily_reports[(user_id, day.isoformat())] = {"user_id": user_id, "day": day.isoformat(),
                                                          "summary": summary}

    def add_audit(self, row: dict) -> None:
        self.audit_logs.append({**row, "actor": "automation"})

    def awaiting_applications(self, user_id: str) -> list[dict]:
        return [a for a in self.applications if a["user_id"] == user_id and a.get("approval_status") == "awaiting"]

    def get_ai_settings(self, user_id: str) -> dict:
        return dict(self.settings.get(user_id) or {})

    def ai_usage_on(self, user_id: str, day: date) -> int:
        return int(self.usage.get((user_id, day.isoformat()), 0))

    def ai_usage_range(self, user_id: str, start: date, end: date) -> dict:
        days = [d for (uid, d) in self.usage if uid == user_id and start.isoformat() <= d <= end.isoformat()]
        out = {"requests": sum(int(self.usage[(user_id, d)]) for d in days), "tokens_in": 0, "tokens_out": 0}
        for d in days:
            t_in, t_out = self.usage_tokens.get((user_id, d), (0, 0))
            out["tokens_in"] += t_in
            out["tokens_out"] += t_out
        return out

    def master_resume_id(self, user_id: str) -> str | None:
        return self.master_resumes.get(user_id)

    def requested_job_ids(self, user_id: str, job_ids: list[str]) -> set[str]:
        return {r["job_id"] for r in self.gen_requests if r["user_id"] == user_id and r["job_id"] in set(job_ids)}

    def count_generation_requests(self, user_id: str, since: datetime, status: str | None = None) -> int:
        return sum(1 for r in self.gen_requests if r["user_id"] == user_id and _when(r["requested_at"]) >= since
                   and (status is None or r.get("status") == status))

    def count_paused_drafts(self, user_id: str, since: datetime) -> int:
        return sum(1 for v in self.versions if v["user_id"] == user_id and _when(v["created_at"]) >= since
                   and (v.get("jd_analysis") or {}).get("quota_paused") is True)

    def insert_generation_requests(self, rows: list[dict]) -> None:
        self.gen_requests.extend({"status": "pending", **r} for r in rows)
