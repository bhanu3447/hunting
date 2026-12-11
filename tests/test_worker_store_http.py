"""SupabaseStore builds the right PostgREST / Storage requests (httpx.MockTransport, offline)."""

import json
from datetime import date
from urllib.parse import parse_qsl

import httpx
import pytest

from resume.store import StoreError, SupabaseStore

URL = "https://demo-project.supabase.co"
KEY = "service-role-key-for-tests"


class Recorder:
    def __init__(self, responder=None):
        self.requests: list[httpx.Request] = []
        self.responder = responder or (lambda req: httpx.Response(200, json=[]))

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self.responder(request)


def make(responder=None) -> tuple[SupabaseStore, Recorder]:
    rec = Recorder(responder)
    return SupabaseStore(URL, KEY, transport=httpx.MockTransport(rec)), rec


def params(req: httpx.Request) -> list[tuple[str, str]]:
    return parse_qsl(req.url.query.decode())


def body(req: httpx.Request):
    return json.loads(req.content)


def test_auth_headers_on_every_request():
    store, rec = make()
    store.get_job("u1", "j1")
    req = rec.requests[0]
    assert req.headers["apikey"] == KEY and req.headers["authorization"] == f"Bearer {KEY}"
    assert str(req.url).startswith(f"{URL}/rest/v1/jobs?")
    assert ("id", "eq.j1") in params(req) and ("user_id", "eq.u1") in params(req) and ("limit", "1") in params(req)


def test_claim_pending_patches_only_still_pending_rows():
    def responder(req):
        if req.method == "GET":
            return httpx.Response(200, json=[{"id": "r1"}, {"id": "r2"}])
        rid = dict(params(req))["id"]
        return httpx.Response(200, json=[] if rid == "eq.r2" else [{"id": "r1", "status": "running"}])

    store, rec = make(responder)
    claimed = store.claim_pending(3)
    assert claimed == [{"id": "r1", "status": "running"}]  # r2 was taken by someone else
    get, p1, p2 = rec.requests
    assert ("status", "eq.pending") in params(get) and ("order", "requested_at.asc") in params(get)
    assert ("limit", "3") in params(get)
    assert p1.method == "PATCH" and body(p1) == {"status": "running"}
    assert ("status", "eq.pending") in params(p1) and ("id", "eq.r1") in params(p1)
    assert "return=representation" in p1.headers["prefer"]


def test_mark_request_and_rejects_non_final_status():
    store, rec = make()
    store.mark_request("r1", "failed", "nope")
    b = body(rec.requests[0])
    assert b["status"] == "failed" and b["error"] == "nope" and b["processed_at"] and b["result_version_id"] is None
    with pytest.raises(StoreError):
        store.mark_request("r1", "approved")


def test_settings_defaults_merge():
    store, _ = make(lambda req: httpx.Response(200, json=[{"user_id": "u1", "ai_enabled": False, "ai_model": None}]))
    s = store.get_settings("u1")
    assert s["ai_enabled"] is False and s["ai_daily_request_limit"] == 50 and s["ai_provider"] == "gemini"


def test_get_usage_range_query_and_sum():
    store, rec = make(lambda req: httpx.Response(200, json=[{"requests": 3}, {"requests": 4}]))
    assert store.get_usage("u1", date(2026, 12, 1), date(2026, 12, 11), "gemini") == 7
    p = params(rec.requests[0])
    assert ("day", "gte.2026-12-01") in p and ("day", "lte.2026-12-11") in p and ("provider", "eq.gemini") in p


def test_add_usage_increments_and_upserts():
    def responder(req):
        if req.method == "GET":
            return httpx.Response(200, json=[{"requests": 2, "tokens_in": 10, "tokens_out": 5}])
        return httpx.Response(201, json=[{}])

    store, rec = make(responder)
    store.add_usage("u1", date(2026, 12, 11), "gemini", 1, 100, 50)
    post = rec.requests[1]
    assert post.method == "POST" and ("on_conflict", "user_id,day,provider") in params(post)
    assert "resolution=merge-duplicates" in post.headers["prefer"]
    assert body(post) == {"user_id": "u1", "day": "2026-12-11", "provider": "gemini",
                          "requests": 3, "tokens_in": 110, "tokens_out": 55}


def test_cache_get_put():
    store, rec = make(lambda req: httpx.Response(200, json=[{"response": {"a": 1}}] if req.method == "GET" else []))
    assert store.cache_get("u1", "k1") == {"a": 1}
    store.cache_put("u1", "k1", {"a": 2})
    post = rec.requests[1]
    assert ("on_conflict", "user_id,cache_key") in params(post)
    assert body(post) == {"user_id": "u1", "cache_key": "k1", "response": {"a": 2}}


def test_cache_protocol_aliases_and_profile_reads():
    store, rec = make(lambda req: httpx.Response(200, json=[{"response": {"a": 1}, "skills": ["Java"]}]))
    assert store.get("u1", "k1") == {"a": 1}  # ai.cache.CacheStore protocol
    store.put("u1", "k1", {"a": 3})
    assert body(rec.requests[1])["response"] == {"a": 3}
    assert store.get_profile("u1")["skills"] == ["Java"]
    store.get_preferences("u1")
    assert str(rec.requests[2].url).startswith(f"{URL}/rest/v1/candidate_profiles?")
    assert str(rec.requests[3].url).startswith(f"{URL}/rest/v1/job_preferences?")


def test_next_version():
    store, rec = make(lambda req: httpx.Response(200, json=[{"version": 4}]))
    assert store.next_version("u1", "j1") == 5
    assert ("order", "version.desc") in params(rec.requests[0])
    store2, _ = make()
    assert store2.next_version("u1", "j1") == 1


def test_insert_version_forces_draft():
    store, rec = make(lambda req: httpx.Response(201, json=[{"id": "v1", "status": "draft"}]))
    out = store.insert_version({"user_id": "u1", "status": "approved", "approved_at": "2026-01-01"})
    assert out["id"] == "v1"
    b = body(rec.requests[0])
    assert b["status"] == "draft" and b["approved_at"] is None


def test_upload_to_resumes_bucket():
    store, rec = make()
    path = "u1/versions/v1.pdf"
    assert store.upload(path, b"%PDF-1.4", "application/pdf") == path
    req = rec.requests[0]
    assert req.method == "POST" and str(req.url) == f"{URL}/storage/v1/object/resumes/{path}"
    assert req.headers["content-type"] == "application/pdf" and req.headers["x-upsert"] == "true"
    assert req.content == b"%PDF-1.4"


def test_http_error_raises_without_leaking_key():
    store, _ = make(lambda req: httpx.Response(401, json={"message": "bad jwt"}))
    with pytest.raises(StoreError) as err:
        store.get_job("u1", "j1")
    assert "401" in str(err.value) and KEY not in str(err.value)


def test_requires_env():
    with pytest.raises(StoreError):
        SupabaseStore("", "")


def test_delete_hits_storage_object_endpoint():
    seen = []

    def handler(request):
        seen.append((request.method, request.url.path))
        return httpx.Response(200, json={})

    store = SupabaseStore("https://x.supabase.co", "k", transport=httpx.MockTransport(handler))
    store.delete("u/versions/v.pdf")
    assert seen == [("DELETE", "/storage/v1/object/resumes/u/versions/v.pdf")]
