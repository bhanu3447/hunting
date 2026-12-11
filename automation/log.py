"""Structured JSON-lines logging to stderr with secret masking."""
from __future__ import annotations

import json
import re
import sys
from datetime import UTC, datetime
from typing import Any, TextIO

SENSITIVE_KEY = re.compile(r"(key|token|secret|password|authorization|apikey|cookie)", re.I)
MASK = "***"


def mask(value: Any, secrets: tuple[str, ...] = ()) -> Any:
    """Mask values under sensitive keys and any literal occurrence of a known secret."""
    if isinstance(value, dict):
        return {k: (MASK if SENSITIVE_KEY.search(str(k)) and v not in (None, "") else mask(v, secrets))
                for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [mask(v, secrets) for v in value]
    if isinstance(value, str):
        for s in secrets:
            if s and len(s) >= 6:
                value = value.replace(s, MASK)
        return value
    return value


class JsonLogger:
    def __init__(self, stream: TextIO | None = None, secrets: list[str] | None = None) -> None:
        self.stream = stream or sys.stderr
        self.secrets = tuple(s for s in (secrets or []) if s)

    def log(self, level: str, event: str, **fields: Any) -> None:
        record = {"ts": datetime.now(UTC).isoformat(timespec="seconds"), "level": level, "event": event, **fields}
        self.stream.write(json.dumps(mask(record, self.secrets), default=str, ensure_ascii=False) + "\n")
        self.stream.flush()

    def info(self, event: str, **fields: Any) -> None:
        self.log("info", event, **fields)

    def warning(self, event: str, **fields: Any) -> None:
        self.log("warning", event, **fields)

    def error(self, event: str, **fields: Any) -> None:
        self.log("error", event, **fields)
