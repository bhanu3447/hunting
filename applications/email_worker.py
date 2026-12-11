"""Email tracking worker: ``python -m applications.email_worker [--dry-run] [--eml-dir DIR] [--days N] [--max N]``.

Source: ``--eml-dir`` (*.eml files) or read-only IMAP (``applications.email_imap``, env HUNT_IMAP_*).
For each message: parse -> classify -> match an application -> insert an ``email_events`` row (dedup by
message_id) + an ``email_event`` notification. Messages classified ``other`` are NOT stored (only
job-related mail leaves the inbox). Application status is never changed: the event only carries a
suggestion, the user accepts it in the UI. ``--dry-run`` prints what would be stored and writes nothing.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

import httpx

from applications.email_imap import ImapConfig, ImapError, fetch_recent
from applications.email_parse import parse_eml, suggested_status, to_event
from resume.store import StoreError, SupabaseStore

_LABEL = {"application_confirmation": "Application confirmed", "rejection": "Rejection received",
          "interview_invite": "Interview invite", "recruiter_outreach": "Recruiter outreach",
          "offer": "Offer received"}


class EmailStore(SupabaseStore):
    """PostgREST access for the email worker (service role)."""

    def list_applications(self, user_id: str) -> list[dict]:
        return self._rows("applications", {"user_id": f"eq.{user_id}", "select": "id,company_name,job_title,status"})

    def existing_message_ids(self, user_id: str, ids: list[str]) -> set[str]:
        found: set[str] = set()
        for i in range(0, len(ids), 50):
            quoted = ",".join('"' + m.replace("\\", "\\\\").replace('"', '\\"') + '"' for m in ids[i:i + 50])
            rows = self._rows("email_events", {"user_id": f"eq.{user_id}", "message_id": f"in.({quoted})",
                                               "select": "message_id"})
            found |= {r["message_id"] for r in rows}
        return found

    def _insert(self, table: str, row: dict) -> bool:
        """POST one row; False when a unique index rejected it (409 = already there)."""
        resp = self.http.post(f"/rest/v1/{table}", json=row, headers={"Prefer": "return=minimal"})
        if resp.status_code == 409:
            return False
        if resp.status_code >= 400:
            raise StoreError(f"POST {table} -> HTTP {resp.status_code}: {resp.text[:300]}")
        return True

    def insert_email_event(self, row: dict) -> bool:
        return self._insert("email_events", row)

    def notify(self, row: dict) -> bool:
        return self._insert("notifications", row)


class MemoryEmailStore:
    def __init__(self, applications: list[dict] | None = None, events: list[dict] | None = None) -> None:
        self.applications = list(applications or [])
        self.events = list(events or [])
        self.notifications: list[dict] = []

    def list_applications(self, user_id: str) -> list[dict]:
        return [a for a in self.applications if a.get("user_id", user_id) == user_id]

    def existing_message_ids(self, user_id: str, ids: list[str]) -> set[str]:
        return {e["message_id"] for e in self.events if e["user_id"] == user_id and e["message_id"] in ids}

    def insert_email_event(self, row: dict) -> bool:
        if row["message_id"] in self.existing_message_ids(row["user_id"], [row["message_id"]]):
            return False
        self.events.append(dict(row))
        return True

    def notify(self, row: dict) -> bool:
        if any(n["dedup_key"] == row["dedup_key"] and n["user_id"] == row["user_id"] for n in self.notifications):
            return False
        self.notifications.append(dict(row))
        return True

    def close(self) -> None:
        pass


def notification_for(event: dict) -> dict:
    status = suggested_status(event["classification"])
    body = f"{event.get('subject') or '(no subject)'} — from {event.get('from_domain') or 'unknown sender'}."
    if status:
        body += f" Suggested status: {status.replace('_', ' ')} (not applied automatically)."
    return {"user_id": event["user_id"], "kind": "email_event", "title": _LABEL[event["classification"]],
            "body": body[:500], "link": "#/tracker", "dedup_key": f"email:{event['message_id']}"[:500]}


def process(raw_messages: list[bytes], store: Any, user_id: str, *, dry_run: bool = False) -> dict[str, Any]:
    """Classify and store messages. Returns stats + the events that were (or would be) stored."""
    stats: dict[str, Any] = {"seen": len(raw_messages), "stored": 0, "duplicates": 0, "ignored_other": 0,
                             "errors": 0, "events": []}
    msgs = []
    for raw in raw_messages:
        try:
            msgs.append(parse_eml(raw))
        except Exception:  # noqa: BLE001 - one malformed message must not stop the run
            stats["errors"] += 1
    applications = store.list_applications(user_id)
    known = store.existing_message_ids(user_id, sorted({m["message_id"] for m in msgs}))
    for msg in msgs:
        if msg["message_id"] in known:
            stats["duplicates"] += 1
            continue
        known.add(msg["message_id"])
        event = to_event(msg, user_id, applications)
        if event["classification"] == "other":
            stats["ignored_other"] += 1
            continue
        if not dry_run and not store.insert_email_event(event):
            stats["duplicates"] += 1
            continue
        if not dry_run:
            store.notify(notification_for(event))
        stats["stored"] += 1
        stats["events"].append(event)
    return stats


def _read_dir(path: Path, limit: int) -> list[bytes]:
    return [p.read_bytes() for p in sorted(path.glob("*.eml"))[:limit]]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dry-run", action="store_true", help="print, write nothing")
    ap.add_argument("--eml-dir", type=Path, help="read *.eml files instead of IMAP")
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--max", type=int, default=200)
    args = ap.parse_args(argv)

    cfg = ImapConfig.from_env()
    user_id = (cfg.user_id if cfg else os.environ.get("HUNT_IMAP_USER_ID", "").strip()) or "dry-run-user"
    if args.eml_dir:
        raw = _read_dir(args.eml_dir, args.max)
    elif cfg is None:
        print("email tracking skipped: HUNT_IMAP_HOST / HUNT_IMAP_USER / HUNT_IMAP_APP_PASSWORD / "
              "HUNT_IMAP_USER_ID not set (IMAP is optional)")
        return 0
    else:
        try:
            raw = fetch_recent(cfg, days=args.days, limit=args.max)
        except ImapError as exc:
            print(f"IMAP failed: {exc}", file=sys.stderr)
            return 1
    if args.dry_run:
        store: Any = MemoryEmailStore()
    else:
        if user_id == "dry-run-user":
            print("HUNT_IMAP_USER_ID is required to store events", file=sys.stderr)
            return 2
        try:
            store = EmailStore.from_env()
        except StoreError as exc:
            print(f"store unavailable: {exc}", file=sys.stderr)
            return 2
    try:
        stats = process(raw, store, user_id, dry_run=args.dry_run)
    except (StoreError, httpx.HTTPError) as exc:
        print(f"store failed: {exc}", file=sys.stderr)
        return 1
    finally:
        store.close()
    for e in stats.pop("events"):
        print(json.dumps({k: e[k] for k in ("classification", "confidence", "from_domain", "subject",
                                             "application_id")}))
    print(json.dumps(stats))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
