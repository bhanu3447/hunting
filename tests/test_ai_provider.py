import json
import logging
from datetime import date

import httpx
import pytest

from ai.cache import MemoryCache, cache_key
from ai.provider import (
    DEFAULT_GEMINI_MODEL,
    GeminiProvider,
    MockProvider,
    ProviderError,
    QuotaExceeded,
    get_provider,
)
from ai.usage import MemoryUsageStore, UsageGuard

KEY = "test-key-SECRET-123"


def _ok_body(obj: dict) -> dict:
    return {
        "candidates": [{"content": {"parts": [{"text": json.dumps(obj)}]}}],
        "usageMetadata": {"promptTokenCount": 11, "candidatesTokenCount": 7, "thoughtsTokenCount": 2},
    }


def _provider(handler, sleeps=None, **kw):
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return GeminiProvider(KEY, client=client, sleep=(sleeps if sleeps is not None else []).append, **kw)


def test_gemini_request_shape_and_key_in_header_only(caplog):
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json=_ok_body({"a": 1}))

    caplog.set_level(logging.DEBUG)
    p = _provider(handler)
    result, usage = p.generate_json("tailor", "hello")
    assert result == {"a": 1}
    assert usage == {"tokens_in": 11, "tokens_out": 9}
    req = seen[0]
    assert req.method == "POST"
    assert str(req.url) == (
        f"https://generativelanguage.googleapis.com/v1beta/models/{DEFAULT_GEMINI_MODEL}:generateContent"
    )
    assert KEY not in str(req.url)
    assert req.headers["x-goog-api-key"] == KEY
    body = json.loads(req.content)
    assert body["contents"][0]["parts"][0]["text"] == "hello"
    assert body["generationConfig"]["responseMimeType"] == "application/json"
    assert KEY not in caplog.text
    assert KEY not in repr(p)


def test_429_retries_then_quota_exceeded_without_leaking_key(caplog):
    calls, sleeps = [], []

    def handler(req):
        calls.append(req)
        return httpx.Response(429, json={"error": {"message": "quota"}})

    caplog.set_level(logging.DEBUG)
    p = _provider(handler, sleeps, max_retries=3, backoff=1.0)
    with pytest.raises(QuotaExceeded) as ei:
        p.generate_json("tailor", "x")
    assert len(calls) == 4
    assert sleeps == [1.0, 2.0, 4.0]
    assert KEY not in str(ei.value) and KEY not in caplog.text


def test_5xx_then_success_retries():
    responses = [httpx.Response(503), httpx.Response(200, json=_ok_body({"ok": True}))]
    sleeps = []
    p = _provider(lambda req: responses.pop(0), sleeps)
    assert p.generate_json("t", "x")[0] == {"ok": True}
    assert sleeps == [2.0]


def test_bad_output_and_4xx_raise_provider_error():
    p = _provider(lambda req: httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "nope"}]}}]}))
    with pytest.raises(ProviderError):
        p.generate_json("t", "x")
    p = _provider(lambda req: httpx.Response(400, json={}))
    with pytest.raises(ProviderError):
        p.generate_json("t", "x")


def test_fenced_json_is_parsed():
    body = {"candidates": [{"content": {"parts": [{"text": '```json\n{"b": 2}\n```'}]}}]}
    p = _provider(lambda req: httpx.Response(200, json=body))
    assert p.generate_json("t", "x") == ({"b": 2}, {"tokens_in": 0, "tokens_out": 0})


def test_get_provider(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert get_provider({"ai_enabled": True}) is None
    monkeypatch.setenv("GEMINI_API_KEY", KEY)
    assert get_provider({"ai_enabled": False}) is None
    p = get_provider({"ai_enabled": True, "ai_provider": "gemini", "ai_model": None})
    assert isinstance(p, GeminiProvider) and p.model == DEFAULT_GEMINI_MODEL
    assert get_provider({"ai_model": "gemini-3.6-flash"}).model == "gemini-3.6-flash"
    assert isinstance(get_provider({"ai_provider": "mock"}), MockProvider)
    assert get_provider({"ai_provider": "other"}) is None


def test_usage_guard_daily_and_monthly_limits():
    store = MemoryUsageStore()
    day = date(2026, 12, 11)
    g = UsageGuard(store, "u1", "gemini", daily_limit=2, monthly_limit=3, today=lambda: day)
    assert g.check()
    g.record({"tokens_in": 5, "tokens_out": 3})
    g.record({"tokens_in": 5, "tokens_out": 3})
    assert not g.check()  # daily limit
    assert store.rows[("u1", day, "gemini")] == {"requests": 2, "tokens_in": 10, "tokens_out": 6}
    next_day = date(2026, 12, 12)
    g2 = UsageGuard(store, "u1", "gemini", 2, 3, today=lambda: next_day)
    assert g2.check()
    g2.record({})
    assert not g2.check()  # monthly limit (3)
    assert UsageGuard(store, "u2", "gemini", 2, 3, today=lambda: next_day).check()  # per user
    assert UsageGuard(store, "u1", "gemini", 5, 30, today=lambda: date(2027, 1, 1)).check()  # new month
    assert not UsageGuard(store, "u3", "gemini", 0, 30).check()  # limit 0 = disabled


def test_cache_key_and_memory_cache():
    k1 = cache_key("tailor", "m", "jd", {"a": 1, "b": 2}, "v1")
    assert k1 == cache_key("tailor", "m", "jd", {"b": 2, "a": 1}, "v1")
    assert len(k1) == 64 and int(k1, 16) >= 0
    assert k1 != cache_key("tailor", "m", "jd2", {"a": 1, "b": 2}, "v1")
    assert k1 != cache_key("tailor", "m", "jd", {"a": 1, "b": 2}, "v2")
    c = MemoryCache()
    assert c.get("u", k1) is None
    c.put("u", k1, {"x": [1]})
    v = c.get("u", k1)
    v["x"].append(2)
    assert c.get("u", k1) == {"x": [1]}
    assert c.get("other", k1) is None
