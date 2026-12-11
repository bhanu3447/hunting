"""Validator cache for conditional GETs (ETag / Last-Modified). In memory per run, optionally mirrored to
files under a directory (gitignored `.cache/`). A 304 answer is turned back into the stored 200 response, so
adapters parse exactly what they parsed before. Public feeds only: nothing here is secret."""
from __future__ import annotations

import base64
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import httpx

MAX_BODY = 5_000_000  # bytes; larger bodies are not cached


@dataclass
class Entry:
    etag: str | None
    last_modified: str | None
    content_type: str | None
    body: bytes

    def request_headers(self) -> dict[str, str]:
        out = {}
        if self.etag:
            out["If-None-Match"] = self.etag
        if self.last_modified:
            out["If-Modified-Since"] = self.last_modified
        return out

    def response(self, url: str) -> httpx.Response:
        headers = {"content-type": self.content_type} if self.content_type else {}
        return httpx.Response(200, content=self.body, headers=headers, request=httpx.Request("GET", url))


class ValidatorCache:
    def __init__(self, directory: str | Path | None = None) -> None:
        self.directory = Path(directory) if directory else None
        self.memory: dict[str, Entry] = {}

    def _file(self, key: str) -> Path | None:
        return self.directory / (hashlib.sha256(key.encode()).hexdigest() + ".json") if self.directory else None

    def get(self, key: str) -> Entry | None:
        if key in self.memory:
            return self.memory[key]
        path = self._file(key)
        if path is None or not path.is_file():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            entry = Entry(data.get("etag"), data.get("last_modified"), data.get("content_type"),
                          base64.b64decode(data["body"]))
        except (OSError, ValueError, KeyError):
            return None  # a corrupt cache file is just a miss
        self.memory[key] = entry
        return entry

    def put(self, key: str, resp: httpx.Response) -> None:
        etag, modified = resp.headers.get("ETag"), resp.headers.get("Last-Modified")
        if not (etag or modified) or len(resp.content) > MAX_BODY:
            return
        entry = Entry(etag, modified, resp.headers.get("Content-Type"), resp.content)
        self.memory[key] = entry
        path = self._file(key)
        if path is None:
            return
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps({"etag": etag, "last_modified": modified,
                                        "content_type": entry.content_type,
                                        "body": base64.b64encode(entry.body).decode("ascii")}), encoding="utf-8")
        except OSError:
            pass  # the file layer is optional
