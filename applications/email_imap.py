"""Optional read-only IMAP fetch (e.g. Gmail + App Password kept in GitHub Secrets, never in code/DB).

Env: HUNT_IMAP_HOST, HUNT_IMAP_USER, HUNT_IMAP_APP_PASSWORD, HUNT_IMAP_USER_ID (Supabase user the mail
belongs to), optional HUNT_IMAP_FOLDER (default INBOX), HUNT_IMAP_PORT (default 993).

Read-only by construction: the folder is opened with ``select(readonly=True)`` (IMAP EXAMINE), messages are
fetched with ``BODY.PEEK[]`` (does not set \\Seen), and no STORE / COPY / EXPUNGE / APPEND / SMTP is used.
TLS uses the default verified SSL context.
"""
from __future__ import annotations

import imaplib
import os
import ssl
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


class ImapError(RuntimeError):
    """IMAP failure. The message never contains the password."""


@dataclass(frozen=True)
class ImapConfig:
    host: str
    user: str
    password: str
    user_id: str
    folder: str = "INBOX"
    port: int = 993

    def __repr__(self) -> str:  # never show the password
        return f"ImapConfig(host={self.host!r}, user=***, folder={self.folder!r})"

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> ImapConfig | None:
        """None when any required variable is missing (IMAP is optional)."""
        env = dict(os.environ if env is None else env)
        values = [env.get(k, "").strip() for k in
                  ("HUNT_IMAP_HOST", "HUNT_IMAP_USER", "HUNT_IMAP_APP_PASSWORD", "HUNT_IMAP_USER_ID")]
        if not all(values):
            return None
        return cls(*values, folder=env.get("HUNT_IMAP_FOLDER", "").strip() or "INBOX",
                   port=int(env.get("HUNT_IMAP_PORT") or 993))


def imap_since(days: int, now: datetime | None = None) -> str:
    """IMAP SEARCH date (RFC 3501 date-text, locale-independent), e.g. 04-Dec-2026."""
    d = ((now or datetime.now(UTC)) - timedelta(days=max(0, days))).date()
    return f"{d.day:02d}-{_MONTHS[d.month - 1]}-{d.year}"


def _ssl_connect(cfg: ImapConfig) -> Any:
    return imaplib.IMAP4_SSL(cfg.host, cfg.port, ssl_context=ssl.create_default_context(), timeout=60)


def _raw_message(data: Any) -> bytes | None:
    for item in data or []:
        if isinstance(item, tuple) and len(item) >= 2 and isinstance(item[1], bytes | bytearray):
            return bytes(item[1])
    return None


def fetch_recent(cfg: ImapConfig, days: int = 7, limit: int = 200,
                 connect: Callable[[ImapConfig], Any] = _ssl_connect) -> list[bytes]:
    """Newest `limit` messages received in the last `days` days, as raw RFC 822 bytes."""
    try:
        conn = connect(cfg)
    except (OSError, imaplib.IMAP4.error) as exc:
        raise ImapError(f"IMAP connect to {cfg.host} failed: {type(exc).__name__}") from None
    try:
        try:
            conn.login(cfg.user, cfg.password)
        except imaplib.IMAP4.error:
            raise ImapError("IMAP login failed (check user / App Password)") from None
        status, _ = conn.select(cfg.folder, readonly=True)  # EXAMINE: never changes flags
        if status != "OK":
            raise ImapError(f"cannot open folder {cfg.folder!r}")
        status, data = conn.search(None, "SINCE", imap_since(days))
        if status != "OK":
            raise ImapError("IMAP SEARCH failed")
        ids = (data[0] or b"").split() if data else []
        messages = []
        for num in ids[-max(0, limit):]:
            status, msg_data = conn.fetch(num, "(BODY.PEEK[])")
            raw = _raw_message(msg_data) if status == "OK" else None
            if raw:
                messages.append(raw)
        return messages
    except (OSError, imaplib.IMAP4.error) as exc:
        raise ImapError(f"IMAP error: {type(exc).__name__}") from None
    finally:
        try:
            conn.logout()
        except (OSError, imaplib.IMAP4.error):
            pass
