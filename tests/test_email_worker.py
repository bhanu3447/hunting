import json
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest

from applications import email_worker
from applications.email_imap import ImapConfig, ImapError, fetch_recent, imap_since
from applications.email_worker import EmailStore, MemoryEmailStore, notification_for, process

EMAIL = Path(__file__).parent / "fixtures" / "email"
ALL = [p.read_bytes() for p in sorted(EMAIL.glob("*.eml"))]
CFG = ImapConfig("imap.example", "me@example", "app-pass-123", "u1")


class FakeImap:
    """Records every command; any write command fails the test."""

    def __init__(self, messages, login_ok=True):
        self.messages = messages
        self.login_ok = login_ok
        self.calls = []

    def login(self, user, password):
        self.calls.append(("login", user))
        if not self.login_ok:
            import imaplib
            raise imaplib.IMAP4.error("AUTHENTICATIONFAILED")
        return "OK", [b""]

    def select(self, folder, readonly=False):
        self.calls.append(("select", folder, readonly))
        return "OK", [str(len(self.messages)).encode()]

    def search(self, charset, *criteria):
        self.calls.append(("search", *criteria))
        return "OK", [" ".join(str(i + 1) for i in range(len(self.messages))).encode()]

    def fetch(self, num, spec):
        self.calls.append(("fetch", num, spec))
        return "OK", [(b"%s (BODY[] {1}" % num, self.messages[int(num) - 1]), b")"]

    def logout(self):
        self.calls.append(("logout",))

    def __getattr__(self, name):  # store / copy / expunge / append ... must never be called
        raise AssertionError(f"write command {name} used")


def test_fetch_recent_is_read_only():
    fake = FakeImap(ALL[:3])
    msgs = fetch_recent(CFG, days=7, limit=2, connect=lambda cfg: fake)
    assert msgs == ALL[1:3]  # newest `limit`
    assert ("select", "INBOX", True) in fake.calls
    assert all(c[2] == "(BODY.PEEK[])" for c in fake.calls if c[0] == "fetch")
    assert fake.calls[2][0] == "search" and fake.calls[2][1] == "SINCE"
    assert fake.calls[-1] == ("logout",)


def test_login_failure_hides_password():
    with pytest.raises(ImapError) as err:
        fetch_recent(CFG, connect=lambda cfg: FakeImap([], login_ok=False))
    assert "app-pass-123" not in str(err.value) and "app-pass-123" not in repr(CFG)


def test_imap_since_format():
    assert imap_since(7, datetime(2026, 12, 11, tzinfo=UTC)) == "04-Dec-2026"


def test_config_from_env_optional():
    assert ImapConfig.from_env({"HUNT_IMAP_HOST": "h"}) is None
    cfg = ImapConfig.from_env({"HUNT_IMAP_HOST": "h", "HUNT_IMAP_USER": "u", "HUNT_IMAP_APP_PASSWORD": "p",
                               "HUNT_IMAP_USER_ID": "uid"})
    assert cfg.folder == "INBOX" and cfg.port == 993 and cfg.user_id == "uid"


def test_process_stores_classified_dedups_and_skips_other():
    store = MemoryEmailStore(applications=[{"id": "a-quill", "company_name": "Quillsoft Labs",
                                            "job_title": "Java Backend Engineer"}])
    stats = process(ALL, store, "u1")
    assert stats["seen"] == 11 and stats["stored"] == 9 and stats["duplicates"] == 1
    assert stats["ignored_other"] == 1 and stats["errors"] == 0
    assert len(store.events) == 9 and len(store.notifications) == 9
    assert all(n["kind"] == "email_event" and n["dedup_key"].startswith("email:") for n in store.notifications)
    rej = next(e for e in store.events if e["classification"] == "rejection" and e["application_id"])
    assert rej["application_id"] == "a-quill" and rej["applied"] is False
    again = process(ALL, store, "u1")  # second run: everything already there
    assert again["stored"] == 0 and again["duplicates"] == 10 and len(store.events) == 9


def test_process_dry_run_writes_nothing():
    store = MemoryEmailStore()
    stats = process(ALL, store, "u1", dry_run=True)
    assert stats["stored"] == 9 and store.events == [] and store.notifications == []


def test_notification_mentions_suggestion_only():
    n = notification_for({"user_id": "u1", "classification": "offer", "subject": "Offer", "from_domain": "x.example",
                          "message_id": "<m1>"})
    assert n["title"] == "Offer received" and "not applied automatically" in n["body"]


def test_supabase_store_dedup_query_and_409():
    seen = []

    def handler(req: httpx.Request):
        seen.append(req)
        if req.method == "GET" and req.url.path.endswith("/applications"):
            return httpx.Response(200, json=[])
        if req.method == "GET":
            return httpx.Response(200, json=[{"message_id": "<rej-0002@quillsoft.example>"}])
        body = json.loads(req.content)
        if req.url.path.endswith("/email_events") and body["message_id"] == "<offer-0007@lumorapay.example>":
            return httpx.Response(409, json={"code": "23505"})
        return httpx.Response(201)

    store = EmailStore("https://db.example", "service-key", transport=httpx.MockTransport(handler))
    stats = process(ALL, store, "u1")
    assert stats["stored"] == 7 and stats["duplicates"] == 3  # 1 file dup + 1 known + 1 conflict
    get_events = next(r for r in seen if r.method == "GET" and r.url.path.endswith("/email_events"))
    assert get_events.url.params["message_id"].startswith('in.("<')
    posts = [r for r in seen if r.method == "POST"]
    assert {r.url.path.rsplit("/", 1)[1] for r in posts} == {"email_events", "notifications"}
    assert all(r.method in ("GET", "POST") for r in seen)  # never PATCH applications


def test_cli_dry_run_with_eml_dir(capsys, monkeypatch):
    for k in ("HUNT_IMAP_HOST", "HUNT_IMAP_USER", "HUNT_IMAP_APP_PASSWORD", "HUNT_IMAP_USER_ID"):
        monkeypatch.delenv(k, raising=False)
    assert email_worker.main(["--dry-run", "--eml-dir", str(EMAIL)]) == 0
    out = capsys.readouterr().out.strip().splitlines()
    assert json.loads(out[-1])["stored"] == 9


def test_cli_skips_without_imap(capsys, monkeypatch):
    for k in ("HUNT_IMAP_HOST", "HUNT_IMAP_USER", "HUNT_IMAP_APP_PASSWORD", "HUNT_IMAP_USER_ID"):
        monkeypatch.delenv(k, raising=False)
    assert email_worker.main([]) == 0
    assert "skipped" in capsys.readouterr().out
