"""Supabase PostgREST client over plain httpx (service-role key; bypasses RLS) + an in-memory store
with the same interface for --dry-run and tests."""
from __future__ import annotations

import os
import uuid
from datetime import datetime
from typing import Any

import httpx

from automation.store3 import MemoryPhase3, PostgrestPhase3

CHUNK = 50  # dedup keys per `in.(...)` filter, keeps URLs short


class DbError(Exception):
    pass


class ConfigError(Exception):
    pass


def _chunks(items: list[str], size: int = CHUNK):
    for i in range(0, len(items), size):
        yield items[i : i + size]


def _in(values: list[str]) -> str:
    return "in.(" + ",".join(f'"{v}"' for v in values) + ")"


class PostgrestStore(PostgrestPhase3):
    def __init__(self, url: str, service_key: str, client: httpx.Client | None = None, timeout: float = 30) -> None:
        self.base = url.rstrip("/") + "/rest/v1"
        headers = {"apikey": service_key, "Authorization": f"Bearer {service_key}",
                   "Content-Type": "application/json", "Accept": "application/json"}
        self.client = client or httpx.Client(timeout=timeout)
        self.client.headers.update(headers)

    @classmethod
    def from_env(cls, client: httpx.Client | None = None) -> PostgrestStore:
        url, key = os.environ.get("SUPABASE_URL", "").strip(), os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
        missing = [n for n, v in (("SUPABASE_URL", url), ("SUPABASE_SERVICE_ROLE_KEY", key)) if not v]
        if missing:
            raise ConfigError(f"missing env: {', '.join(missing)} (see .env.example) - or use --dry-run")
        return cls(url, key, client)

    def _req(self, method: str, table: str, *, params: dict | None = None, json: Any = None,
             prefer: str | None = None, extra: dict | None = None) -> httpx.Response:
        headers = {"Prefer": prefer} if prefer else {}
        headers.update(extra or {})
        resp = self.client.request(method, f"{self.base}/{table}", params=params, json=json, headers=headers)
        if resp.status_code >= 400:
            raise DbError(f"{method} {table}: HTTP {resp.status_code} {resp.text[:300]}")
        return resp

    def list_users(self) -> list[dict]:
        return self._req("GET", "job_preferences", params={"select": "*"}).json()

    def get_profile(self, user_id: str) -> dict | None:
        rows = self._req("GET", "candidate_profiles",
                         params={"select": "*", "user_id": f"eq.{user_id}", "limit": "1"}).json()
        return rows[0] if rows else None

    def count_new_jobs(self, user_id: str, since: datetime) -> int:
        resp = self._req("GET", "jobs", params={"select": "id", "user_id": f"eq.{user_id}",
                                                "discovered_at": f"gte.{since.isoformat()}"},
                         prefer="count=exact", extra={"Range-Unit": "items", "Range": "0-0"})
        total = resp.headers.get("Content-Range", "*/0").rsplit("/", 1)[-1]
        return int(total) if total.isdigit() else 0

    def existing_jobs(self, user_id: str, keys: list[str]) -> dict[str, str]:
        found: dict[str, str] = {}
        for part in _chunks(sorted(set(keys))):
            rows = self._req("GET", "jobs", params={"select": "id,dedup_key", "user_id": f"eq.{user_id}",
                                                    "dedup_key": _in(part)}).json()
            found.update({r["dedup_key"]: r["id"] for r in rows})
        return found

    def insert_jobs(self, rows: list[dict]) -> dict[str, str]:
        if not rows:
            return {}
        resp = self._req("POST", "jobs", params={"on_conflict": "user_id,dedup_key", "select": "id,dedup_key"},
                         json=rows, prefer="resolution=ignore-duplicates,return=representation")
        return {r["dedup_key"]: r["id"] for r in resp.json()}

    def touch_jobs(self, user_id: str, keys: list[str], now: datetime) -> None:
        for part in _chunks(sorted(set(keys))):
            self._req("PATCH", "jobs", params={"user_id": f"eq.{user_id}", "dedup_key": _in(part)},
                      json={"last_verified_at": now.isoformat()}, prefer="return=minimal")

    def upsert_matches(self, rows: list[dict]) -> None:
        if rows:
            self._req("POST", "job_matches", params={"on_conflict": "job_id"}, json=rows,
                      prefer="resolution=merge-duplicates,return=minimal")

    def start_run(self, user_id: str, trigger: str, now: datetime) -> str:
        resp = self._req("POST", "automation_runs", params={"select": "id"},
                         json={"user_id": user_id, "trigger": trigger, "status": "running",
                               "started_at": now.isoformat()},
                         prefer="return=representation")
        return resp.json()[0]["id"]

    def finish_run(self, run_id: str, status: str, stats: dict, error: str | None, now: datetime) -> None:
        self._req("PATCH", "automation_runs", params={"id": f"eq.{run_id}"},
                  json={"status": status, "stats": stats, "error": error, "finished_at": now.isoformat()},
                  prefer="return=minimal")

    def last_runs(self, since: datetime) -> dict[str, datetime]:
        """Latest started_at per user of completed runs (success/partial/skipped) since `since`: ONE query for all
        users (schedule catch-up). Rows come newest first, the first row per user wins."""
        rows = self._req("GET", "automation_runs", params={
            "select": "user_id,started_at", "status": "in.(success,partial,skipped)",
            "started_at": f"gte.{since.isoformat()}", "order": "started_at.desc"}).json()
        out: dict[str, datetime] = {}
        for r in rows:
            out.setdefault(r["user_id"], datetime.fromisoformat(r["started_at"]))
        return out

    def pending_requests(self) -> list[dict]:
        # "*" so this still works before migration 0005 adds kind/payload (missing kind = discover)
        return self._req("GET", "automation_requests",
                         params={"select": "*", "processed_at": "is.null", "order": "requested_at"}).json()

    def mark_request(self, request_id: str, run_id: str | None, now: datetime) -> None:
        self._req("PATCH", "automation_requests", params={"id": f"eq.{request_id}"},
                  json={"processed_at": now.isoformat(), "run_id": run_id}, prefer="return=minimal")


class MemoryStore(MemoryPhase3):
    """Same interface as PostgrestStore, kept in memory (dry-run, tests)."""

    def __init__(self, users: list[dict] | None = None, profiles: dict[str, dict] | None = None,
                 requests: list[dict] | None = None) -> None:
        self.users = users or []
        self.profiles = profiles or {}
        self.jobs: dict[tuple[str, str], dict] = {}
        self.matches: dict[str, dict] = {}
        self.runs: dict[str, dict] = {}
        self.requests = requests or []
        self._init_phase3()

    def list_users(self) -> list[dict]:
        return list(self.users)

    def get_profile(self, user_id: str) -> dict | None:
        return self.profiles.get(user_id)

    def count_new_jobs(self, user_id: str, since: datetime) -> int:
        return sum(1 for (uid, _), j in self.jobs.items() if uid == user_id and j["discovered_at"] >= since)

    def existing_jobs(self, user_id: str, keys: list[str]) -> dict[str, str]:
        return {k: self.jobs[(user_id, k)]["id"] for k in keys if (user_id, k) in self.jobs}

    def insert_jobs(self, rows: list[dict]) -> dict[str, str]:
        out: dict[str, str] = {}
        for row in rows:
            key = (row["user_id"], row["dedup_key"])
            if key in self.jobs:
                continue  # ignore-duplicates
            stamp = datetime.fromisoformat(row["discovered_at"])
            self.jobs[key] = {**row, "id": str(uuid.uuid4()), "discovered_at": stamp, "last_verified_at": stamp}
            out[row["dedup_key"]] = self.jobs[key]["id"]
        return out

    def touch_jobs(self, user_id: str, keys: list[str], now: datetime) -> None:
        for k in keys:
            if (user_id, k) in self.jobs:
                self.jobs[(user_id, k)]["last_verified_at"] = now

    def upsert_matches(self, rows: list[dict]) -> None:
        for row in rows:
            self.matches[row["job_id"]] = row

    def start_run(self, user_id: str, trigger: str, now: datetime) -> str:
        run_id = str(uuid.uuid4())
        self.runs[run_id] = {"id": run_id, "user_id": user_id, "trigger": trigger, "status": "running",
                             "started_at": now}
        return run_id

    def finish_run(self, run_id: str, status: str, stats: dict, error: str | None, now: datetime) -> None:
        self.runs[run_id].update(status=status, stats=stats, error=error, finished_at=now)

    def last_runs(self, since: datetime) -> dict[str, datetime]:
        out: dict[str, datetime] = {}
        for r in self.runs.values():
            if r["status"] in ("success", "partial", "skipped") and r["started_at"] >= since:
                out[r["user_id"]] = max(out.get(r["user_id"], r["started_at"]), r["started_at"])
        return out

    def pending_requests(self) -> list[dict]:
        return [r for r in self.requests if r.get("processed_at") is None]

    def mark_request(self, request_id: str, run_id: str | None, now: datetime) -> None:
        for r in self.requests:
            if r["id"] == request_id:
                r.update(processed_at=now, run_id=run_id)
