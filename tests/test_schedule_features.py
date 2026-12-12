"""run_hours_ist gating, verify requests, contractor ineligibility, ETag cache, report AI usage + SMTP,
duplicate guard by normalised company + title, migration 0005."""
import io
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest

from applications.prepare import PrepareError, check_duplicate
from automation import mailer
from automation.log import JsonLogger
from automation.mock import DEMO_USER, demo_store
from automation.pipeline import Options, run
from automation.report import IST, ai_usage
from automation.schedule import is_due, is_overdue, last_due_time, run_hours, should_run
from job_sources.http import HttpClient
from matching.engine import INELIGIBLE_FLAGS, load_rules, match

from .test_pipeline import NOW, go, http_with

ROOT = Path(__file__).resolve().parents[1]
# 2026-12-11 08:00 UTC = 13:30 IST (hour 13); 02:30 UTC = 08:00 IST
IST_08 = datetime(2026, 12, 11, 2, 30, tzinfo=UTC)


# ---------------------------------------------------------------- schedules
def test_run_hours_parsing_and_due():
    assert run_hours({}) is None and is_due({}, NOW)  # column missing: always run
    assert run_hours({"run_hours_ist": [19, 8, 8, 99, "x"]}) == [8, 19]
    assert is_due({"run_hours_ist": [13]}, NOW) and not is_due({"run_hours_ist": [8, 19]}, NOW)
    assert is_due({"run_hours_ist": [8]}, IST_08) and not is_due({"run_hours_ist": []}, IST_08)


def _ran_at(store, when, status="success", user_id=DEMO_USER):
    store.runs[f"r{len(store.runs)}"] = {"id": f"r{len(store.runs)}", "user_id": user_id, "status": status,
                                         "started_at": when}


def test_last_due_time_today_or_yesterday():
    p = {"run_hours_ist": [8, 13, 19]}
    assert last_due_time(p, NOW) == datetime(2026, 12, 11, 13, 0, tzinfo=IST)  # 13:30 IST
    assert last_due_time(p, IST_08) == datetime(2026, 12, 11, 8, 0, tzinfo=IST)  # exactly 08:00 IST
    early = datetime(2026, 12, 11, 1, 0, tzinfo=UTC)  # 06:30 IST -> yesterday 19:00
    assert last_due_time(p, early) == datetime(2026, 12, 10, 19, 0, tzinfo=IST)
    assert last_due_time({}, NOW) is None and last_due_time({"run_hours_ist": []}, NOW) is None


def test_overdue_rule():
    p = {"run_hours_ist": [8, 19]}  # now 13:30 IST, last due 08:00 IST = 02:30 UTC
    assert is_overdue(p, NOW, None)  # nothing in the lookback window
    assert is_overdue(p, NOW, datetime(2026, 12, 11, 2, 29, tzinfo=UTC))  # ran before the 08:00 slot
    assert not is_overdue(p, NOW, datetime(2026, 12, 11, 2, 40, tzinfo=UTC))  # the 08:00 slot ran
    assert not is_overdue({}, NOW, None) and not is_overdue({"run_hours_ist": []}, NOW, None)
    assert should_run({}, NOW, NOW, False)  # absent column = always run
    assert should_run({"run_hours_ist": []}, NOW, None, True)  # pending request wins
    assert not should_run({"run_hours_ist": []}, NOW, None, False)


def test_scheduled_run_skips_user_outside_hours_when_last_slot_ran():
    store = demo_store()
    store.users[0]["run_hours_ist"] = [8, 19]
    store.requests.clear()
    _ran_at(store, datetime(2026, 12, 11, 2, 37, tzinfo=UTC))  # 08:07 IST run happened
    summary, log = go(store, respect_hours=True)  # 13:30 IST
    assert summary["users"] == 0 and store.jobs == {} and len(store.runs) == 1
    assert '"catch_up": 0' in log


def test_scheduled_run_catches_up_missed_hour():
    """GitHub dropped the 08:07 IST cron: the next scheduled run (13:30 IST, not a run hour) catches up."""
    store = demo_store()
    store.users[0]["run_hours_ist"] = [8, 19]
    store.requests.clear()
    _ran_at(store, datetime(2026, 12, 10, 13, 37, tzinfo=UTC))  # yesterday 19:07 IST
    _ran_at(store, datetime(2026, 12, 11, 2, 40, tzinfo=UTC), status="failed")  # failed today: does not count
    summary, log = go(store, respect_hours=True)
    assert summary["users"] == 1 and summary["status"] == "success" and len(store.jobs) == 13
    assert '"catch_up": 1' in log
    again, _ = go(store, respect_hours=True, now=NOW + timedelta(minutes=50))  # 14:20 IST: caught up already
    assert again["users"] == 0


def test_catch_up_uses_one_query_and_tolerates_its_failure():
    store = demo_store()
    store.requests.clear()
    store.users[0]["run_hours_ist"] = [8, 19]
    calls = []
    store.last_runs = lambda since: calls.append(since) or {}
    assert go(store, respect_hours=True)[0]["users"] == 1 and calls == [NOW - timedelta(hours=48)]
    calls.clear()
    store.users[0]["run_hours_ist"] = [13]  # due by hour -> no query at all
    go(store, respect_hours=True)
    assert calls == []

    def broken(since):
        raise RuntimeError("db down")

    store.users[0]["run_hours_ist"] = [8, 19]
    store.last_runs = broken
    summary, log = go(store, respect_hours=True)
    assert summary["users"] == 0 and '"event": "last_runs_failed"' in log


def test_postgrest_last_runs_single_query():
    seen = []

    def h(req):
        seen.append(req)
        return httpx.Response(200, json=[{"user_id": "u1", "started_at": "2026-12-11T02:37:00+00:00"},
                                         {"user_id": "u1", "started_at": "2026-12-10T13:37:00+00:00"},
                                         {"user_id": "u2", "started_at": "2026-12-10T08:00:00.123456+00:00"}])

    from automation.db import PostgrestStore
    store = PostgrestStore("https://p.supabase.co", "k", httpx.Client(transport=httpx.MockTransport(h)))
    got = store.last_runs(NOW - timedelta(hours=48))
    assert got == {"u1": datetime(2026, 12, 11, 2, 37, tzinfo=UTC),
                   "u2": datetime(2026, 12, 10, 8, 0, 0, 123456, tzinfo=UTC)}
    assert len(seen) == 1 and seen[0].url.path == "/rest/v1/automation_runs"
    params = seen[0].url.params
    assert params["status"] == "in.(success,partial,skipped)" and params["order"] == "started_at.desc"
    assert params["started_at"] == "gte.2026-12-09T08:00:00+00:00" and params["select"] == "user_id,started_at"


def test_scheduled_run_happens_inside_hours_and_manual_ignores_hours():
    store = demo_store()
    store.users[0]["run_hours_ist"] = [8]
    store.requests.clear()
    summary, _ = go(store, respect_hours=True, now=IST_08)
    assert summary["users"] == 1 and summary["status"] == "success"
    manual = demo_store()
    manual.users[0]["run_hours_ist"] = [8]
    assert go(manual, respect_hours=True, trigger="manual")[0]["users"] == 1


def test_pending_request_overrides_hours():
    store = demo_store()  # has a pending discover request
    store.users[0]["run_hours_ist"] = [8]
    summary, _ = go(store, respect_hours=True)
    assert summary["users"] == 1 and store.requests[0]["processed_at"] == NOW


# ---------------------------------------------------------------- verify requests
def _verify_store():
    store = demo_store()
    store.requests.clear()
    row = store.insert_companies([{"user_id": DEMO_USER, "name": "Acme Labs", "norm_name": "acme labs"}])
    company = row["acme labs"]
    company["last_verified_at"] = NOW.isoformat()  # fresh: the 14-day rule would skip it
    store.requests.append({"id": "v1", "user_id": DEMO_USER, "kind": "verify", "payload": {"company_id": company["id"]},
                           "processed_at": None})
    return store, company


def test_verify_request_verifies_fresh_company_and_marks_done():
    store, company = _verify_store()
    later = datetime(2026, 12, 12, 9, 0, tzinfo=UTC)
    summary = run(store, http_with(), Options(requests_only=True, trigger="request", now=later),
                  JsonLogger(io.StringIO()))
    assert summary["verify_requests"] == {"done": 1, "failed": 0, "missing": 0}
    assert company["last_verified_at"] == later.isoformat() and "evidence" in company
    assert store.requests[0]["processed_at"] == later and summary["users"] == 0


def test_verify_request_for_missing_company_is_marked_not_retried():
    store, _ = _verify_store()
    store.requests[0]["payload"] = {"company_id": "nope"}
    out = go(store, requests_only=True, trigger="request")[0]
    assert out["verify_requests"]["missing"] == 1 and store.requests[0]["processed_at"] == NOW


def test_verify_request_does_not_count_as_discover_request():
    store, _ = _verify_store()
    out = go(store, requests_only=True, trigger="request")[0]
    assert out["users"] == 0 and store.jobs == {}


# ---------------------------------------------------------------- contractor
JOB = {"source": "manual", "company_name": "Acme", "title": "Java Developer", "required_skills": [], "tags": [],
       "description": "Remote 1099 contract role. Java, Spring Boot. 2+ years."}
PROFILE = {"skills": ["Java"], "years_experience": 3}
PREFS = {"target_roles": ["Java Developer"], "work_modes": ["remote"], "employment_types": ["full_time"]}


def test_contractor_is_ineligible_not_just_zero_employment():
    r = match(dict(JOB), PROFILE, PREFS)
    assert "contractor" in r["flags"] and r["ineligible"] is True
    assert r["components"]["employment"]["score"] == 0
    assert r["breakdown"]["next_action"].startswith("Skip")


def test_ineligible_flags_in_rules_file_equal_engine():
    assert set(load_rules()["ineligible_flags"]) == INELIGIBLE_FLAGS and "contractor" in INELIGIBLE_FLAGS
    vectors = json.loads((ROOT / "shared" / "match_vectors.json").read_text(encoding="utf-8"))
    assert next(v for v in vectors if v["name"] == "contractor_1099")["expected"]["ineligible"] is True


# ---------------------------------------------------------------- ETag / Last-Modified
def _etag_client(calls, **kw):
    def h(req):
        calls.append(req)
        if req.headers.get("If-None-Match") == '"v1"':
            return httpx.Response(304)
        return httpx.Response(200, json={"jobs": [1]},
                              headers={"ETag": '"v1"', "Last-Modified": "Wed, 01 Jan 2026 00:00:00 GMT"})

    return HttpClient(transport=httpx.MockTransport(h), **kw)


def test_conditional_get_reuses_body_on_304_with_file_cache(tmp_path):
    calls = []
    first = _etag_client(calls, cache_dir=tmp_path)
    assert first.get_json("https://feed.test/a") == {"jobs": [1]}
    assert "If-None-Match" not in calls[0].headers and list(tmp_path.glob("*.json"))
    second = _etag_client(calls, cache_dir=tmp_path)  # a later run: validators come from disk
    assert second.get_json("https://feed.test/a") == {"jobs": [1]}
    assert calls[1].headers["If-None-Match"] == '"v1"'
    assert calls[1].headers["If-Modified-Since"] == "Wed, 01 Jan 2026 00:00:00 GMT"


def test_memory_only_cache_and_no_validators_means_plain_request():
    calls = []
    c = _etag_client(calls)
    c.get("https://feed.test/a")
    c._cache.clear()  # memoisation off: next GET must be conditional via the validator cache
    assert c.get_json("https://feed.test/a") == {"jobs": [1]} and calls[1].headers["If-None-Match"] == '"v1"'
    plain = []
    c2 = HttpClient(transport=httpx.MockTransport(lambda r: plain.append(r) or httpx.Response(200, json={})))
    c2.get("https://feed.test/b")
    c2._cache.clear()
    c2.get("https://feed.test/b")
    assert all("If-None-Match" not in r.headers for r in plain)


def test_corrupt_cache_file_is_a_miss(tmp_path):
    calls = []
    c = _etag_client(calls, cache_dir=tmp_path)
    for f in (tmp_path).glob("*.json"):
        f.write_text("{not json")
    assert c.get_json("https://feed.test/a") == {"jobs": [1]} and "If-None-Match" not in calls[0].headers


# ---------------------------------------------------------------- report AI usage + email
def test_report_includes_ai_usage_against_limits():
    store = demo_store()
    store.settings[DEMO_USER] = {"ai_daily_request_limit": 20, "ai_monthly_request_limit": 300}
    store.usage[(DEMO_USER, "2026-12-11")] = 7
    store.usage_tokens[(DEMO_USER, "2026-12-11")] = (1000, 250)
    store.usage[(DEMO_USER, "2026-12-03")] = 5
    go(store)
    report = store.daily_reports[(DEMO_USER, "2026-12-11")]["summary"]["ai_usage"]
    assert report == {"day": "2026-12-11", "requests_today": 7, "tokens_in_today": 1000, "tokens_out_today": 250,
                      "daily_limit": 20, "requests_month": 12, "tokens_month": 1250, "monthly_limit": 300}
    body = next(n for n in store.notifications if n["kind"] == "daily_summary")["body"]
    assert "AI 7/20 requests today (1250 tokens), 12/300 this month" in body


def test_ai_usage_none_when_store_fails():
    class Broken:
        def ai_usage_range(self, *a):
            raise RuntimeError("no table")

    assert ai_usage(Broken(), "u", NOW) is None


class FakeSMTP:
    sent: list = []
    log: list = []

    def __init__(self, host, port, timeout=None):
        self.log.append(("connect", host, port))

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def starttls(self, context=None):
        self.log.append(("starttls",))

    def login(self, user, password):
        self.log.append(("login", user))

    def send_message(self, msg):
        self.sent.append(msg)


SMTP_ENV = {"SMTP_HOST": "smtp.test", "SMTP_TO": "me@example.com", "SMTP_USER": "bot", "SMTP_PASSWORD": "s3cret"}


def test_mailer_off_when_unset_and_sends_when_configured():
    FakeSMTP.sent, FakeSMTP.log = [], []
    summary = {"new_jobs": 2, "excellent": 1, "good": 1, "top_jobs": [{"title": "T", "company": "C", "score": 90}],
               "ai_usage": {"requests_today": 3, "daily_limit": 50, "tokens_in_today": 10, "tokens_out_today": 5,
                            "requests_month": 9, "monthly_limit": 1000}}
    assert mailer.send_report(summary, "2026-12-11", env={}, smtp_factory=FakeSMTP) is False and not FakeSMTP.sent
    assert mailer.send_report(summary, "2026-12-11", env=SMTP_ENV, smtp_factory=FakeSMTP) is True
    msg = FakeSMTP.sent[0]
    assert msg["To"] == "me@example.com" and msg["From"] == "bot"
    assert "AI today: 3/50 requests" in msg.get_content() and ("starttls",) in FakeSMTP.log


def test_mailer_error_never_leaks_credentials():
    class Boom(FakeSMTP):
        def login(self, user, password):
            raise OSError(f"bad login {password}")

    with pytest.raises(RuntimeError) as err:
        mailer.send_report({}, "d", env=SMTP_ENV, smtp_factory=Boom)
    assert "s3cret" not in str(err.value) and "s3cret" not in repr(err.value.__cause__)


def test_pipeline_emails_report_once_per_day(monkeypatch):
    sent = []
    monkeypatch.setattr(mailer, "configured", lambda env=None: True)
    monkeypatch.setattr(mailer, "send_report", lambda summary, day, **k: sent.append(day) or True)
    store = demo_store()
    go(store)
    go(store, now=NOW.replace(hour=12))
    assert sent == ["2026-12-11"]


# ---------------------------------------------------------------- duplicate guard
def test_duplicate_guard_matches_normalised_company_and_title():
    done = {"id": "a2", "company_name": "ACME, Inc.", "job_title": "Backend  Engineer",
            "status": "application_submitted"}
    new = {"id": "a1", "company_name": "Acme", "job_title": "backend engineer", "status": "resume_generated"}
    with pytest.raises(PrepareError, match="duplicate"):
        check_duplicate(new, [done])
    check_duplicate(new, [{**done, "job_title": "Frontend Engineer"}])  # different title: fine
    check_duplicate(new, [{**done, "status": "saved"}])  # not submitted: fine
    check_duplicate({"id": "a3"}, [{"id": "a4", "status": "application_submitted"}])  # blanks never match


# ---------------------------------------------------------------- migration 0005
def test_migration_0005_covers_contract():
    sql = (ROOT / "supabase" / "migrations" / "0005_schedule_dedup.sql").read_text(encoding="utf-8").lower()
    for needle in ("run_hours_ist int[] not null default '{8,13,19}'", "add column if not exists kind",
                   "payload jsonb", "'verify'", "create unique index if not exists applications_one_handimport",
                   "where job_id is null", "lower(company_name), lower(job_title)", "drop policy if exists"):
        assert needle in sql
    assert "update, delete" not in sql and "for update" not in sql
