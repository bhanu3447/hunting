from datetime import UTC, date, datetime, timedelta

from automation.mock import DEMO_USER, demo_store
from automation.report import ist_day, ist_day_start, merge_sources

from .test_pipeline import NOW, go, http_with

SHAPE = {"ai_usage", "new_jobs", "excellent", "good", "verified_companies", "awaiting_approval", "interviews_upcoming",
         "follow_ups_due", "top_jobs", "sources", "errors"}


def test_ist_day_boundaries():
    assert ist_day(datetime(2026, 12, 10, 18, 29, tzinfo=UTC)) == date(2026, 12, 10)
    assert ist_day(datetime(2026, 12, 10, 18, 30, tzinfo=UTC)) == date(2026, 12, 11)
    assert ist_day_start(datetime(2026, 12, 11, 2, 0, tzinfo=UTC)).astimezone(UTC) == \
        datetime(2026, 12, 10, 18, 30, tzinfo=UTC)


def test_daily_report_shape_and_values():
    store = demo_store()
    store.applications.append({"id": "a", "user_id": DEMO_USER, "approval_status": "awaiting", "status": "saved"})
    go(store)
    report = store.daily_reports[(DEMO_USER, "2026-12-11")]["summary"]
    assert set(report) == SHAPE
    assert report["new_jobs"] == 11 and report["awaiting_approval"] == 1
    assert report["verified_companies"] == sum(1 for c in store.companies.values() if c["status"] == "verified")
    assert report["top_jobs"] and set(report["top_jobs"][0]) == {"id", "title", "company", "score"}
    scores = [t["score"] for t in report["top_jobs"]]
    assert scores == sorted(scores, reverse=True) and len(scores) <= 5
    assert report["sources"]["remoteok"]["runs"] == 1 and report["errors"] == []
    summary = next(n for n in store.notifications if n["kind"] == "daily_summary")
    assert summary["dedup_key"] == "daily_summary:2026-12-11" and "11 new job(s)" in summary["body"]


def test_daily_report_accumulates_within_ist_day_and_resets():
    store = demo_store()
    go(store)
    go(store, now=NOW + timedelta(hours=5), http=http_with({"api.lever.co"}, []))
    report = store.daily_reports[(DEMO_USER, "2026-12-11")]["summary"]
    assert report["sources"]["remoteok"]["runs"] == 2 and report["sources"]["lever"]["errors"] >= 1
    assert report["new_jobs"] == 11 and any(e.startswith("lever:") for e in report["errors"])
    go(store, now=datetime(2026, 12, 11, 19, 0, tzinfo=UTC))  # 00:30 IST next day
    nxt = store.daily_reports[(DEMO_USER, "2026-12-12")]["summary"]
    assert nxt["new_jobs"] == 0 and nxt["sources"]["remoteok"]["runs"] == 1
    assert sum(1 for n in store.notifications if n["kind"] == "daily_summary") == 2


def test_merge_sources_and_error_cap():
    merged = merge_sources({"a": {"runs": 1, "fetched": 2, "new": 1, "errors": 0}},
                           {"a": {"fetched": 3, "new": 0, "errors": ["x"]},
                            "b": {"fetched": 1, "new": 1, "errors": []}})
    assert merged == {"a": {"runs": 2, "fetched": 5, "new": 1, "errors": 1},
                      "b": {"runs": 1, "fetched": 1, "new": 1, "errors": 0}}
    store = demo_store()
    store.daily_reports[(DEMO_USER, "2026-12-11")] = {"summary": {"errors": [f"e{i}" for i in range(30)]}}
    go(store)
    assert len(store.daily_reports[(DEMO_USER, "2026-12-11")]["summary"]["errors"]) == 20
