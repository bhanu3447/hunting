import json
from datetime import UTC, datetime

import httpx
import pytest

from automation.db import ConfigError, DbError, PostgrestStore

KEY = "service-role-secret-123"
NOW = datetime(2026, 12, 11, 8, 0, tzinfo=UTC)


def store_with(responder=None):
    seen: list[httpx.Request] = []

    def h(req):
        seen.append(req)
        return responder(req) if responder else httpx.Response(200, json=[])

    client = httpx.Client(transport=httpx.MockTransport(h))
    return PostgrestStore("https://proj.supabase.co/", KEY, client), seen


def test_auth_headers_and_list_users():
    store, seen = store_with(lambda r: httpx.Response(200, json=[{"user_id": "u1"}]))
    assert store.list_users() == [{"user_id": "u1"}]
    r = seen[0]
    assert r.method == "GET" and r.url.path == "/rest/v1/job_preferences" and r.url.params["select"] == "*"
    assert r.headers["apikey"] == KEY and r.headers["Authorization"] == f"Bearer {KEY}"


def test_get_profile():
    store, seen = store_with(lambda r: httpx.Response(200, json=[{"user_id": "u1", "skills": ["Java"]}]))
    assert store.get_profile("u1")["skills"] == ["Java"]
    assert seen[0].url.params["user_id"] == "eq.u1" and seen[0].url.params["limit"] == "1"


def test_count_new_jobs_reads_content_range():
    store, seen = store_with(lambda r: httpx.Response(206, json=[], headers={"Content-Range": "0-0/42"}))
    assert store.count_new_jobs("u1", NOW) == 42
    r = seen[0]
    assert r.headers["Prefer"] == "count=exact" and r.headers["Range"] == "0-0"
    assert r.url.params["discovered_at"] == "gte.2026-12-11T08:00:00+00:00"


def test_upsert_jobs_on_conflict_ignore_duplicates():
    store, seen = store_with(lambda r: httpx.Response(201, json=[{"id": "j1", "dedup_key": "k1"}]))
    assert store.insert_jobs([{"user_id": "u1", "dedup_key": "k1", "title": "T"}]) == {"k1": "j1"}
    r = seen[0]
    assert r.method == "POST" and r.url.path == "/rest/v1/jobs"
    assert r.url.params["on_conflict"] == "user_id,dedup_key"
    assert r.headers["Prefer"] == "resolution=ignore-duplicates,return=representation"
    assert json.loads(r.content) == [{"user_id": "u1", "dedup_key": "k1", "title": "T"}]
    assert store.insert_jobs([]) == {} and len(seen) == 1


def test_existing_jobs_chunks_in_filter():
    keys = [f"{i:064x}" for i in range(120)]
    store, seen = store_with(lambda r: httpx.Response(200, json=[{"id": "x", "dedup_key": keys[0]}]))
    assert store.existing_jobs("u1", keys) == {keys[0]: "x"}
    assert len(seen) == 3 and seen[0].url.params["dedup_key"].startswith('in.("')


def test_touch_upsert_matches_runs_and_requests():
    def responder(r):
        return httpx.Response(201, json=[{"id": "run1"}]) if r.method == "POST" and "runs" in r.url.path \
            else httpx.Response(204)

    store, seen = store_with(responder)
    store.touch_jobs("u1", ["k1"], NOW)
    store.upsert_matches([{"job_id": "j1", "score": 90}])
    assert store.start_run("u1", "manual", NOW) == "run1"
    store.finish_run("run1", "partial", {"totals": {}}, "1 source(s) failed", NOW)
    store.mark_request("r1", "run1", NOW)
    touch, matches, start, finish, mark = seen
    assert touch.method == "PATCH" and json.loads(touch.content) == {"last_verified_at": NOW.isoformat()}
    assert matches.url.params["on_conflict"] == "job_id"
    assert matches.headers["Prefer"] == "resolution=merge-duplicates,return=minimal"
    assert json.loads(start.content)["trigger"] == "manual"
    assert finish.url.params["id"] == "eq.run1" and json.loads(finish.content)["status"] == "partial"
    assert mark.url.path == "/rest/v1/automation_requests" and json.loads(mark.content)["run_id"] == "run1"


def test_pending_requests_filter():
    store, seen = store_with()
    store.pending_requests()
    assert seen[0].url.params["processed_at"] == "is.null"


def test_http_error_raises_without_leaking_key():
    store, _ = store_with(lambda r: httpx.Response(401, text="bad jwt"))
    with pytest.raises(DbError) as exc:
        store.list_users()
    assert "401" in str(exc.value) and KEY not in str(exc.value)


def test_from_env_requires_both(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://p.supabase.co")
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    with pytest.raises(ConfigError, match="SUPABASE_SERVICE_ROLE_KEY"):
        PostgrestStore.from_env()
