"""AI response cache keyed by task|model|jd hash|resume hash|prompt version (public.ai_cache)."""

from __future__ import annotations

import copy
import hashlib
import json
from typing import Any, Protocol


def _sha(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def cache_key(task: str, model: str, jd_text: str, resume_json: Any, prompt_version: str) -> str:
    """sha256 hex. resume_json may be a dict (canonicalised) or an already-serialised string."""
    if not isinstance(resume_json, str):
        resume_json = json.dumps(resume_json, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return _sha("|".join([task, model, _sha(jd_text or ""), _sha(resume_json), prompt_version]))


class CacheStore(Protocol):
    def get(self, user_id: str, key: str) -> dict | None: ...

    def put(self, user_id: str, key: str, value: dict) -> None: ...


class MemoryCache:
    def __init__(self) -> None:
        self._data: dict[tuple[str, str], dict] = {}

    def get(self, user_id: str, key: str) -> dict | None:
        v = self._data.get((user_id, key))
        return copy.deepcopy(v) if v is not None else None

    def put(self, user_id: str, key: str, value: dict) -> None:
        self._data[(user_id, key)] = copy.deepcopy(value)
