"""Data access for the generation worker.

``SupabaseStore`` talks to Supabase PostgREST + Storage with plain httpx and the service-role key
(env ``SUPABASE_URL``, ``SUPABASE_SERVICE_ROLE_KEY``). ``MemoryStore`` has the same interface for
tests and ``--dry-run``. Versions are always written as ``draft``: approval is a user action.
"""

from __future__ import annotations

import os
import uuid
from datetime import UTC, date, datetime

import httpx

BUCKET = "resumes"
PDF_MIME = "application/pdf"
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

DEFAULT_SETTINGS = {
    "ai_enabled": True,
    "ai_provider": "gemini",
    "ai_model": None,
    "ai_daily_request_limit": 50,
    "ai_monthly_request_limit": 1000,
    "auto_generate_for_excellent": False,
}

FINAL_STATUSES = ("done", "failed", "quota_paused")


class StoreError(RuntimeError):
    pass


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


def version_paths(user_id: str, version_id: str) -> dict[str, str]:
    base = f"{user_id}/versions/{version_id}"
    return {"pdf": f"{base}.pdf", "docx": f"{base}.docx", "cover": f"{base}-cover.pdf"}


def draft_row(row: dict) -> dict:
    """Force the safety invariants on a version row: never approved by automation."""
    return {**row, "status": "draft", "approved_at": None}


class SupabaseStore:
    def __init__(self, url: str, service_key: str, transport: httpx.BaseTransport | None = None,
                 timeout: float = 30.0):
        if not url or not service_key:
            raise StoreError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required")
        headers = {"apikey": service_key, "Authorization": f"Bearer {service_key}"}
        self.http = httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=timeout, transport=transport)

    @classmethod
    def from_env(cls) -> SupabaseStore:
        return cls(os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SERVICE_ROLE_KEY", ""))

    # ---------------------------------------------------------------- plumbing

    def _send(self, method: str, path: str, **kw) -> httpx.Response:
        resp = self.http.request(method, path, **kw)
        if resp.status_code >= 400:
            raise StoreError(f"{method} {path.split('?')[0]} -> HTTP {resp.status_code}: {resp.text[:300]}")
        return resp

    def _rows(self, table: str, params: dict) -> list[dict]:
        return self._send("GET", f"/rest/v1/{table}", params=params).json()

    def _one(self, table: str, params: dict) -> dict | None:
        rows = self._rows(table, {**params, "limit": 1})
        return rows[0] if rows else None

    def _write(self, method: str, table: str, body, params: dict | None = None, prefer: str = "") -> list[dict]:
        headers = {"Prefer": ",".join(p for p in ("return=representation", prefer) if p)}
        resp = self._send(method, f"/rest/v1/{table}", params=params or {}, json=body, headers=headers)
        return resp.json() if resp.content else []

    # ---------------------------------------------------------------- queue

    def claim_pending(self, limit: int) -> list[dict]:
        """Oldest pending requests, flipped to running. The status=eq.pending filter on the PATCH
        makes a claim atomic: a row another worker already took returns nothing."""
        pending = self._rows("generation_requests", {"status": "eq.pending", "order": "requested_at.asc",
                                                     "limit": max(0, int(limit)), "select": "*"})
        claimed = []
        for req in pending:
            rows = self._write("PATCH", "generation_requests", {"status": "running"},
                               {"id": f"eq.{req['id']}", "status": "eq.pending"})
            claimed += rows
        return claimed

    def mark_request(self, request_id: str, status: str, error: str | None = None,
                     result_version_id: str | None = None) -> None:
        if status not in FINAL_STATUSES:
            raise StoreError(f"invalid final status {status!r}")
        body = {"status": status, "error": error, "result_version_id": result_version_id, "processed_at": utc_now()}
        self._write("PATCH", "generation_requests", body, {"id": f"eq.{request_id}"})

    # ---------------------------------------------------------------- reads

    def get_job(self, user_id: str, job_id: str) -> dict | None:
        return self._one("jobs", {"id": f"eq.{job_id}", "user_id": f"eq.{user_id}", "select": "*"})

    def get_resume(self, user_id: str, resume_id: str) -> dict | None:
        return self._one("resumes", {"id": f"eq.{resume_id}", "user_id": f"eq.{user_id}",
                                     "select": "id,user_id,is_master,structured,structured_confirmed_at"})

    def get_settings(self, user_id: str) -> dict:
        row = self._one("settings", {"user_id": f"eq.{user_id}", "select": "*"}) or {}
        return {**DEFAULT_SETTINGS, **{k: v for k, v in row.items() if v is not None}}

    def get_profile(self, user_id: str) -> dict | None:
        return self._one("candidate_profiles", {"user_id": f"eq.{user_id}", "select": "*"})

    def get_preferences(self, user_id: str) -> dict | None:
        return self._one("job_preferences", {"user_id": f"eq.{user_id}", "select": "*"})

    # ---------------------------------------------------------------- usage

    def get_usage(self, user_id: str, day_from: date, day_to: date, provider: str) -> int:
        """Total AI requests in [day_from, day_to] (``ai.usage.UsageStore``)."""
        params = [("user_id", f"eq.{user_id}"), ("provider", f"eq.{provider}"),
                  ("day", f"gte.{day_from.isoformat()}"), ("day", f"lte.{day_to.isoformat()}"),
                  ("select", "requests")]
        rows = self._send("GET", "/rest/v1/usage_metrics", params=params).json()
        return sum(int(r.get("requests") or 0) for r in rows)

    def add_usage(self, user_id: str, day: date, provider: str, requests: int = 1, tokens_in: int = 0,
                  tokens_out: int = 0) -> None:
        """Increment the (user, day, provider) counters (read + upsert; the workflow's concurrency
        group guarantees a single writer)."""
        cur = self._one("usage_metrics", {"user_id": f"eq.{user_id}", "provider": f"eq.{provider}",
                                          "day": f"eq.{day.isoformat()}", "select": "*"}) or {}
        body = {"user_id": user_id, "day": day.isoformat(), "provider": provider,
                "requests": int(cur.get("requests") or 0) + int(requests),
                "tokens_in": int(cur.get("tokens_in") or 0) + int(tokens_in or 0),
                "tokens_out": int(cur.get("tokens_out") or 0) + int(tokens_out or 0)}
        self._write("POST", "usage_metrics", body, {"on_conflict": "user_id,day,provider"},
                    prefer="resolution=merge-duplicates")

    # ---------------------------------------------------------------- cache

    def cache_get(self, user_id: str, key: str):
        row = self._one("ai_cache", {"user_id": f"eq.{user_id}", "cache_key": f"eq.{key}", "select": "response"})
        return row["response"] if row else None

    def cache_put(self, user_id: str, key: str, response) -> None:
        self._write("POST", "ai_cache", {"user_id": user_id, "cache_key": key, "response": response},
                    {"on_conflict": "user_id,cache_key"}, prefer="resolution=merge-duplicates")

    # ``ai.cache.CacheStore`` protocol: the store itself is passed to tailor() as its cache.
    get = cache_get
    put = cache_put

    # ---------------------------------------------------------------- versions + files

    def next_version(self, user_id: str, job_id: str | None) -> int:
        job_filter = f"eq.{job_id}" if job_id else "is.null"
        row = self._one("resume_versions", {"user_id": f"eq.{user_id}", "job_id": job_filter,
                                            "select": "version", "order": "version.desc"})
        return int(row["version"]) + 1 if row else 1

    def insert_version(self, row: dict) -> dict:
        rows = self._write("POST", "resume_versions", draft_row(row))
        if not rows:
            raise StoreError("insert resume_versions returned no row")
        return rows[0]

    def upload(self, path: str, data: bytes, content_type: str) -> str:
        self._send("POST", f"/storage/v1/object/{BUCKET}/{path}", content=data,
                   headers={"Content-Type": content_type, "x-upsert": "true"})
        return path

    def delete(self, path: str) -> None:
        self._send("DELETE", f"/storage/v1/object/{BUCKET}/{path}")

    def close(self) -> None:
        self.http.close()


class MemoryStore:
    """In-memory store with the SupabaseStore interface (tests, --dry-run)."""

    def __init__(self, requests=None, jobs=None, resumes=None, settings=None, profiles=None, preferences=None):
        self.requests: list[dict] = [{"status": "pending", "use_ai": True, **r} for r in requests or []]
        self.jobs = {j["id"]: j for j in jobs or []}
        self.resumes = {r["id"]: r for r in resumes or []}
        self.settings = dict(settings or {})          # user_id -> settings row
        self.profiles = dict(profiles or {})          # user_id -> candidate_profiles row
        self.preferences = dict(preferences or {})    # user_id -> job_preferences row
        self.usage: dict[tuple, dict] = {}            # (user_id, date, provider) -> row
        self.cache: dict[tuple, object] = {}
        self.versions: list[dict] = []
        self.files: dict[str, tuple[bytes, str]] = {}

    def claim_pending(self, limit: int) -> list[dict]:
        claimed = []
        for req in self.requests:
            if len(claimed) >= limit:
                break
            if req["status"] == "pending":
                req["status"] = "running"
                claimed.append(dict(req))
        return claimed

    def mark_request(self, request_id, status, error=None, result_version_id=None) -> None:
        if status not in FINAL_STATUSES:
            raise StoreError(f"invalid final status {status!r}")
        req = next(r for r in self.requests if r["id"] == request_id)
        req.update(status=status, error=error, result_version_id=result_version_id, processed_at=utc_now())

    def get_job(self, user_id, job_id):
        job = self.jobs.get(job_id)
        return job if job and job.get("user_id") == user_id else None

    def get_resume(self, user_id, resume_id):
        res = self.resumes.get(resume_id)
        return res if res and res.get("user_id") == user_id else None

    def get_settings(self, user_id) -> dict:
        return {**DEFAULT_SETTINGS, **self.settings.get(user_id, {})}

    def get_profile(self, user_id):
        return self.profiles.get(user_id)

    def get_preferences(self, user_id):
        return self.preferences.get(user_id)

    def get_usage(self, user_id, day_from, day_to, provider) -> int:
        return sum(r["requests"] for (u, d, p), r in self.usage.items()
                   if u == user_id and p == provider and day_from <= d <= day_to)

    def add_usage(self, user_id, day, provider, requests=1, tokens_in=0, tokens_out=0) -> None:
        row = self.usage.setdefault((user_id, day, provider), {"requests": 0, "tokens_in": 0, "tokens_out": 0})
        row["requests"] += int(requests)
        row["tokens_in"] += int(tokens_in or 0)
        row["tokens_out"] += int(tokens_out or 0)

    def cache_get(self, user_id, key):
        return self.cache.get((user_id, key))

    def cache_put(self, user_id, key, response) -> None:
        self.cache[(user_id, key)] = response

    get = cache_get
    put = cache_put

    def next_version(self, user_id, job_id) -> int:
        nums = [v["version"] for v in self.versions if v["user_id"] == user_id and v.get("job_id") == job_id]
        return max(nums, default=0) + 1

    def insert_version(self, row: dict) -> dict:
        saved = {"id": str(uuid.uuid4()), "created_at": utc_now(), **draft_row(row)}
        self.versions.append(saved)
        return saved

    def upload(self, path: str, data: bytes, content_type: str) -> str:
        self.files[path] = (bytes(data), content_type)
        return path

    def delete(self, path: str) -> None:
        self.files.pop(path, None)

    def close(self) -> None:
        pass
