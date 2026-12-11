"""Polite HTTP: timeout, UA from env, 3 retries with exponential backoff, honours 429/Retry-After."""
from __future__ import annotations

import os
import time
from collections.abc import Callable
from email.utils import parsedate_to_datetime
from typing import Any

import httpx

from job_sources.http_cache import ValidatorCache

DEFAULT_UA = "hunting-job-bot/0.1 (personal, non-commercial)"


class SourceError(Exception):
    """A source could not be fetched/parsed. The pipeline isolates these per source."""


def _retry_after(resp: httpx.Response) -> float | None:
    value = resp.headers.get("Retry-After")
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        pass
    try:
        when = parsedate_to_datetime(value)
        return max(0.0, when.timestamp() - time.time())
    except (TypeError, ValueError):
        return None


class HttpClient:
    """Wraps httpx.Client. `sleep` is injectable so tests never really sleep. Successful GETs are
    memoised for the lifetime of the client (one run), so several users share one fetch per feed. Feeds that
    send ETag / Last-Modified are re-requested conditionally (If-None-Match / If-Modified-Since); a 304 reuses the
    stored body. `cache_dir` also keeps those validators on disk between runs."""

    def __init__(
        self,
        client: httpx.Client | None = None,
        *,
        transport: httpx.BaseTransport | None = None,
        user_agent: str | None = None,
        timeout: float | None = None,
        retries: int = 3,
        backoff: float = 1.0,
        max_wait: float = 60.0,
        sleep: Callable[[float], None] = time.sleep,
        cache_dir: str | os.PathLike[str] | None = None,
    ) -> None:
        ua = user_agent or os.environ.get("HUNT_USER_AGENT") or DEFAULT_UA
        tmo = timeout if timeout is not None else float(os.environ.get("HUNT_HTTP_TIMEOUT") or 20)
        self.client = client or httpx.Client(
            headers={"User-Agent": ua, "Accept": "application/json, application/rss+xml, */*"},
            timeout=tmo,
            follow_redirects=True,
            transport=transport,
        )
        self.retries = retries
        self.backoff = backoff
        self.max_wait = max_wait
        self.sleep = sleep
        self._cache: dict[str, httpx.Response] = {}
        self.validators = ValidatorCache(cache_dir)  # ETag / Last-Modified, optional files under cache_dir

    def get(self, url: str, params: dict[str, Any] | None = None) -> httpx.Response:
        key = str(httpx.URL(url, params=params))
        if key in self._cache:
            return self._cache[key]
        last: str = ""
        known = self.validators.get(key)
        headers = known.request_headers() if known else None
        for attempt in range(self.retries + 1):
            wait = self.backoff * (2**attempt)
            try:
                resp = self.client.get(url, params=params, headers=headers)
            except httpx.TransportError as exc:  # includes timeouts
                last = f"{type(exc).__name__}: {exc}"
            else:
                if resp.status_code == 429 or resp.status_code >= 500:
                    last = f"HTTP {resp.status_code}"
                    ra = _retry_after(resp)
                    wait = ra if ra is not None else wait
                elif resp.status_code == 304 and known:
                    self._cache[key] = known.response(url)  # unchanged: reuse the stored body
                    return self._cache[key]
                elif resp.status_code >= 400:
                    raise SourceError(f"HTTP {resp.status_code} for {key}")
                else:
                    self.validators.put(key, resp)
                    self._cache[key] = resp
                    return resp
            if attempt < self.retries:
                self.sleep(min(wait, self.max_wait))
        raise SourceError(f"giving up after {self.retries + 1} attempts ({last}) for {key}")

    def get_json(self, url: str, params: dict[str, Any] | None = None) -> Any:
        resp = self.get(url, params)
        try:
            return resp.json()
        except ValueError as exc:
            raise SourceError(f"invalid JSON from {url}") from exc

    def get_text(self, url: str, params: dict[str, Any] | None = None) -> str:
        return self.get(url, params).text

    def close(self) -> None:
        self.client.close()
