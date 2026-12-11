import httpx
import pytest

from job_sources.http import HttpClient, SourceError


def client_with(responses, sleeps):
    calls = []

    def h(req):
        calls.append(req)
        r = responses[min(len(calls) - 1, len(responses) - 1)]
        if isinstance(r, Exception):
            raise r
        return r

    return HttpClient(transport=httpx.MockTransport(h), sleep=sleeps.append), calls


def test_retries_500_with_exponential_backoff(sleeps):
    c, calls = client_with([httpx.Response(500), httpx.Response(502), httpx.Response(200, json={"ok": 1})], sleeps)
    assert c.get_json("https://x.test/a") == {"ok": 1}
    assert len(calls) == 3 and sleeps == [1.0, 2.0]


def test_gives_up_after_three_retries(sleeps):
    c, calls = client_with([httpx.Response(503)], sleeps)
    with pytest.raises(SourceError, match="4 attempts"):
        c.get("https://x.test/a")
    assert len(calls) == 4 and sleeps == [1.0, 2.0, 4.0]


def test_429_honours_retry_after_seconds(sleeps):
    c, _ = client_with([httpx.Response(429, headers={"Retry-After": "7"}), httpx.Response(200)], sleeps)
    c.get("https://x.test/a")
    assert sleeps == [7.0]


def test_retry_after_is_capped(sleeps):
    c, _ = client_with([httpx.Response(429, headers={"Retry-After": "3600"}), httpx.Response(200)], sleeps)
    c.get("https://x.test/a")
    assert sleeps == [60.0]


def test_429_http_date_retry_after(sleeps):
    c, _ = client_with([httpx.Response(429, headers={"Retry-After": "Wed, 21 Oct 2015 07:28:00 GMT"}),
                        httpx.Response(200)], sleeps)
    c.get("https://x.test/a")
    assert sleeps == [0.0]  # date in the past -> no wait


def test_transport_errors_are_retried(sleeps):
    c, calls = client_with([httpx.ConnectTimeout("t"), httpx.Response(200)], sleeps)
    c.get("https://x.test/a")
    assert len(calls) == 2 and sleeps == [1.0]


def test_404_is_not_retried(sleeps):
    c, calls = client_with([httpx.Response(404)], sleeps)
    with pytest.raises(SourceError, match="HTTP 404"):
        c.get("https://x.test/a")
    assert len(calls) == 1 and sleeps == []


def test_successful_responses_are_memoised(sleeps):
    c, calls = client_with([httpx.Response(200, json=[1])], sleeps)
    c.get_json("https://x.test/a", {"q": 1})
    c.get_json("https://x.test/a", {"q": 1})
    assert len(calls) == 1


def test_invalid_json_raises_source_error(sleeps):
    c, _ = client_with([httpx.Response(200, text="<html>")], sleeps)
    with pytest.raises(SourceError):
        c.get_json("https://x.test/a")
