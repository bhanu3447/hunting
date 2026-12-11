"""AI providers. Only Gemini (free tier) over plain REST + a deterministic mock for tests.

Verified 2026-12-11 (https://ai.google.dev/gemini-api/docs/models, /rate-limits, /pricing, which now
301-redirect to aistudio.google.com/docs/...):
- Stable Flash models: gemini-3.8-flash ("most intelligent Flash"), gemini-3.6-flash; Flash-Lite:
  gemini-3.5-flash-lite, gemini-3.1-flash-lite. Pricing page: Free Tier input/output "Free of charge"
  for gemini-3.8-flash and gemini-3.6-flash. gemini-2.5-flash is deprecated (routes to 3.5-flash-lite).
- Rate limits: NOT published numerically for Flash models; the page says they "depend on a variety of
  factors (such as your usage tier) and can be viewed in Google AI Studio", apply per project, and RPD
  resets at midnight Pacific. Keep settings.ai_daily_request_limit conservative (default 50).
- Endpoint: POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent,
  JSON mode via generationConfig.responseMimeType = "application/json".
"""

from __future__ import annotations

import json
import logging
import os
import time
from collections.abc import Callable
from typing import Any, Protocol

import httpx

log = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"  # stable + free tier, verified 2026-12-11 (see module doc)
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


class ProviderError(RuntimeError):
    """Non-quota provider failure (bad response, HTTP error, timeout). Message never holds the key."""


class QuotaExceeded(ProviderError):
    """HTTP 429 persisted after retries: caller must pause AI and fall back to rules."""


class AIProvider(Protocol):
    name: str
    model: str

    def generate_json(self, task: str, prompt: str) -> tuple[dict, dict]:
        """Return (parsed JSON object, usage {tokens_in, tokens_out})."""
        ...


def parse_json_text(text: str) -> dict:
    """Parse model/pasted text into a JSON object, tolerating ``` fences and leading chatter."""
    s = text.strip()
    if s.startswith("```"):
        s = s.split("\n", 1)[1] if "\n" in s else ""
        s = s.rsplit("```", 1)[0]
    start, end = s.find("{"), s.rfind("}")
    if start < 0 or end < start:
        raise ValueError("no JSON object found")
    obj = json.loads(s[start : end + 1])
    if not isinstance(obj, dict):
        raise ValueError("JSON root must be an object")
    return obj


class GeminiProvider:
    name = "gemini"

    def __init__(
        self,
        api_key: str,
        model: str = DEFAULT_GEMINI_MODEL,
        *,
        client: httpx.Client | None = None,
        timeout: float = 60.0,
        max_retries: int = 3,
        backoff: float = 2.0,
        sleep: Callable[[float], None] = time.sleep,
        temperature: float = 0.2,
    ) -> None:
        if not api_key:
            raise ValueError("api_key required")
        self._key = api_key
        self.model = model
        self._client = client or httpx.Client(timeout=timeout)
        self._timeout = timeout
        self._retries = max_retries
        self._backoff = backoff
        self._sleep = sleep
        self._temperature = temperature

    def __repr__(self) -> str:  # never show the key
        return f"GeminiProvider(model={self.model!r})"

    def _post(self, body: dict) -> httpx.Response:
        url = GEMINI_URL.format(model=self.model)
        headers = {"x-goog-api-key": self._key, "Content-Type": "application/json"}
        for attempt in range(self._retries + 1):
            try:
                resp = self._client.post(url, headers=headers, json=body, timeout=self._timeout)
            except httpx.HTTPError as e:
                if attempt == self._retries:
                    raise ProviderError(f"gemini transport error: {type(e).__name__}") from None
                self._sleep(self._backoff * 2**attempt)
                continue
            if resp.status_code == 429 or resp.status_code >= 500:
                log.warning("gemini HTTP %s (attempt %d)", resp.status_code, attempt + 1)
                if attempt == self._retries:
                    if resp.status_code == 429:
                        raise QuotaExceeded("gemini quota exhausted (429)")
                    raise ProviderError(f"gemini HTTP {resp.status_code}")
                self._sleep(self._backoff * 2**attempt)
                continue
            if resp.status_code >= 400:
                raise ProviderError(f"gemini HTTP {resp.status_code}")
            return resp
        raise ProviderError("unreachable")  # pragma: no cover

    def generate_json(self, task: str, prompt: str) -> tuple[dict, dict]:
        body = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": self._temperature},
        }
        data = self._post(body).json()
        try:
            parts = data["candidates"][0]["content"]["parts"]
            text = "".join(p.get("text", "") for p in parts)
            result = parse_json_text(text)
        except (KeyError, IndexError, TypeError, ValueError) as e:
            raise ProviderError(f"gemini returned unusable output for {task}: {type(e).__name__}") from None
        meta = data.get("usageMetadata") or {}
        usage = {
            "tokens_in": int(meta.get("promptTokenCount") or 0),
            "tokens_out": int(meta.get("candidatesTokenCount") or 0) + int(meta.get("thoughtsTokenCount") or 0),
        }
        return result, usage


class MockProvider:
    """Deterministic provider. responses: task -> dict, or callable(task, prompt) -> dict."""

    name = "mock"

    def __init__(
        self,
        responses: dict[str, Any] | Callable[[str, str], dict] | None = None,
        model: str = "mock-1",
        error: Exception | None = None,
    ) -> None:
        self.model = model
        self._responses = responses or {}
        self._error = error
        self.calls: list[tuple[str, str]] = []

    def generate_json(self, task: str, prompt: str) -> tuple[dict, dict]:
        self.calls.append((task, prompt))
        if self._error is not None:
            raise self._error
        if callable(self._responses):
            result = self._responses(task, prompt)
        else:
            result = self._responses.get(task, {})
        return json.loads(json.dumps(result)), {"tokens_in": len(prompt) // 4, "tokens_out": 100}


def get_provider(settings: dict) -> AIProvider | None:
    """settings = a public.settings row. None when AI is disabled or no key (app keeps working on rules)."""
    settings = settings or {}
    if not settings.get("ai_enabled", True):
        return None
    kind = (settings.get("ai_provider") or "gemini").lower()
    if kind == "mock":
        return MockProvider(model=settings.get("ai_model") or "mock-1")
    if kind != "gemini":
        log.warning("unknown ai_provider %r: AI disabled", kind)
        return None
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        return None
    return GeminiProvider(key, settings.get("ai_model") or DEFAULT_GEMINI_MODEL)
