import io
import json
from datetime import UTC, datetime, timedelta

import httpx

from automation import run as run_cli
from automation.log import JsonLogger
from automation.mock import DEMO_USER, demo_store, handler
from automation.pipeline import Options, run
from job_sources.http import HttpClient

NOW = datetime(2026, 12, 11, 8, 0, tzinfo=UTC)


def http_with(fail_hosts=(), sleeps=None):
    def h(req):
        if req.url.host in fail_hosts:
            return httpx.Response(500)
        return handler(req)

    return HttpClient(transport=httpx.MockTransport(h), sleep=(sleeps if sleeps is not None else []).append)


def go(store, http=None, **kw):
    log_stream = io.StringIO()
    summary = run(store, http or http_with(), Options(now=kw.pop("now", NOW), **kw), JsonLogger(log_stream))
    return summary, log_stream.getvalue()


def test_dry_run_end_to_end():
    store = demo_store()
    summary, log = go(store)
    res = summary["results"][0]
    totals = res["stats"]["totals"]
    assert summary["status"] == "success" and res["status"] == "success"
    assert totals == {"fetched": 26, "prefiltered": 13, "new": 13, "existing": 0, "capped": 0, "scored": 13,
                      "sources_failed": 0}
    assert len(store.jobs) == 13 and len(store.matches) == 13
    titles = [j["title"] for j in store.jobs.values()]
    assert titles.count("Senior Java Developer") == 1  # remoteok + remotive duplicate collapsed
    nimbus = next(j for j in store.jobs.values() if j["title"] == "Senior Java Developer")
    assert nimbus["source"] == "remoteok" and nimbus["payroll_type"] == "eor"  # enriched before insert
    assert all(0 <= m["score"] <= 100 for m in store.matches.values())
    run_row = store.runs[res["run_id"]]
    assert run_row["status"] == "success" and NOW <= run_row["finished_at"] < NOW + timedelta(minutes=1)
    assert store.requests[0]["processed_at"] == NOW and store.requests[0]["run_id"] == res["run_id"]
    assert '"event": "user_done"' in log


def test_second_run_only_bumps_and_rescores():
    store = demo_store()
    go(store)
    later = NOW + timedelta(hours=5)
    summary, _ = go(store, now=later)
    totals = summary["results"][0]["stats"]["totals"]
    assert (totals["new"], totals["existing"], totals["scored"]) == (0, 13, 13)
    assert all(j["last_verified_at"] == later and j["discovered_at"] == NOW for j in store.jobs.values())


def test_daily_cap():
    store = demo_store()
    store.users[0]["daily_discover_limit"] = 4
    summary, _ = go(store)
    totals = summary["results"][0]["stats"]["totals"]
    assert (totals["new"], totals["capped"]) == (4, 9) and len(store.jobs) == 4
    again, _ = go(store, now=NOW + timedelta(hours=1))
    assert again["results"][0]["status"] == "skipped" and len(store.jobs) == 4
    tomorrow, _ = go(store, now=NOW + timedelta(days=1))
    assert tomorrow["results"][0]["stats"]["totals"]["new"] == 4 and len(store.jobs) == 8


def test_zero_limit_skips_without_fetching():
    store = demo_store()
    store.users[0]["daily_discover_limit"] = 0
    calls = []
    client = HttpClient(transport=httpx.MockTransport(lambda r: calls.append(r) or handler(r)), sleep=lambda s: None)
    summary, _ = go(store, client)
    assert summary["results"][0]["status"] == "skipped" and calls == []


def test_source_errors_are_isolated_and_partial():
    store, sleeps = demo_store(), []
    summary, log = go(store, http_with({"remoteok.com", "api.lever.co"}, sleeps))
    res = summary["results"][0]
    assert res["status"] == "partial" and summary["status"] == "partial"
    assert res["stats"]["remoteok"]["fetched"] == 0 and res["stats"]["remoteok"]["errors"]
    assert res["stats"]["lever"]["errors"] and res["stats"]["remotive"]["fetched"] == 3
    assert res["stats"]["totals"]["sources_failed"] == 2 and sleeps == [1.0, 2.0, 4.0] * 2
    assert any(j["company_name"] == "Nimbus Labs" and j["source"] == "remotive" for j in store.jobs.values())
    assert '"event": "source_failed"' in log


def test_all_sources_failing_is_failed():
    store = demo_store()
    hosts = {"remoteok.com", "remotive.com", "www.arbeitnow.com", "weworkremotely.com",
             "boards-api.greenhouse.io", "api.lever.co", "api.ashbyhq.com", "api.smartrecruiters.com",
             "apply.workable.com"}
    summary, _ = go(store, http_with(hosts))
    assert summary["status"] == "failed" and summary["results"][0]["status"] == "failed"


def test_disabled_and_unconfigured_sources_are_skipped():
    store = demo_store()
    store.users[0].update(enabled_sources=["remoteok", "greenhouse", "bogus"], greenhouse_boards=[])
    summary, _ = go(store)
    assert set(summary["results"][0]["stats"]) == {"remoteok", "totals"}


def test_smartrecruiters_and_workable_run_when_boards_set():
    store = demo_store()
    store.users[0].update(enabled_sources=["smartrecruiters", "workable"])
    summary, _ = go(store)
    stats = summary["results"][0]["stats"]
    assert stats["smartrecruiters"] == {"fetched": 3, "relevant": 0, "truncated": False, "new": 0,
                                        "errors": []}  # Bosch sample: no Java titles
    assert stats["workable"]["fetched"] == 3 and stats["workable"]["new"] == 2
    assert {j["title"] for j in store.jobs.values()} == {"Backend Engineer", "Backend Engineer, AI Expert"}
    store = demo_store()  # enabled but no boards (DB default) -> not called at all
    store.users[0].update(enabled_sources=["smartrecruiters", "workable"], smartrecruiters_boards=[],
                          workable_boards=[])
    assert set(go(store)[0]["results"][0]["stats"]) == {"totals"}


def test_requests_only():
    store = demo_store()
    other = {**store.users[0], "user_id": "u2"}
    store.users.append(other)
    store.profiles["u2"] = {"skills": ["Java"], "years_experience": 5}
    summary, _ = go(store, requests_only=True)
    assert [r["user_id"] for r in summary["results"]] == [DEMO_USER]
    assert store.runs[summary["results"][0]["run_id"]]["trigger"] == "request"
    assert store.pending_requests() == []


def test_user_failure_is_isolated():
    store = demo_store()
    store.users.insert(0, {"user_id": "broken", "enabled_sources": ["remoteok"], "daily_discover_limit": "x"})
    summary, log = go(store)
    assert [r["status"] for r in summary["results"]] == ["failed", "success"]
    assert summary["status"] == "partial" and '"event": "user_failed"' in log


def test_crashed_run_is_closed_as_failed_not_left_running():
    store = demo_store()

    def boom(*a, **k):
        raise RuntimeError("db down")

    store.insert_jobs = boom
    summary, _ = go(store)
    res = summary["results"][0]
    assert res["status"] == "failed" and res["run_id"]
    run_row = store.runs[res["run_id"]]
    assert run_row["status"] == "failed" and "db down" in run_row["error"] and run_row["finished_at"]
    assert store.pending_requests() == []  # request consumed and linked to the failed run


def test_cli_mock_dry_run(capsys):
    assert run_cli.main(["--mock", "--dry-run"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["status"] == "success" and out["dry_run"]["jobs_stored"] == 13
    assert out["dry_run"]["top_matches"][0]["score"] >= out["dry_run"]["top_matches"][-1]["score"]


def test_cli_missing_env_is_clear_error(monkeypatch, capsys):
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    assert run_cli.main(["--mock"]) == 2
    err = capsys.readouterr().err
    assert "missing env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY" in err and "--dry-run" in err


def test_finished_at_is_start_plus_elapsed_not_start():
    """Live run 2026-12-12 stored finished_at == started_at (opts.now reused); it must add the run's duration."""
    ticks = iter([100.0, 130.5])
    store = demo_store()
    summary, _ = go(store, clock=lambda: next(ticks))
    run_row = store.runs[summary["results"][0]["run_id"]]
    assert run_row["started_at"] == NOW
    assert run_row["finished_at"] == NOW + timedelta(seconds=30.5)


def _big_board(n_other: int, n_java: int) -> dict:
    """Workable-like board sorted newest first: n_other irrelevant titles, then n_java Java titles (older)."""
    other = [{"title": f"Sales Rep {i}", "shortcode": f"S{i}", "published_on": "2026-12-11"} for i in range(n_other)]
    java = [{"title": f"Java Developer {i}", "shortcode": f"J{i}", "published_on": "2026-12-01",
             "city": "Pune", "country": "India"} for i in range(n_java)]
    return {"name": "BigCo", "jobs": other + java}


def _board_http(payload: dict) -> HttpClient:
    return HttpClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=payload)), sleep=lambda s: None)


def test_prefilter_runs_before_per_source_cap():
    """Workable weekday-1 had 1405 jobs: a raw 200 cap kept mostly irrelevant ones. Now the cap counts only
    relevant jobs, so all 5 Java jobs behind 300 newer irrelevant ones survive."""
    store = demo_store()
    store.users[0].update(enabled_sources=["workable"], workable_boards=["bigco"])
    summary, _ = go(store, http=_board_http(_big_board(300, 5)))
    stats = summary["results"][0]["stats"]
    assert stats["workable"] == {"fetched": 305, "relevant": 5, "truncated": False, "new": 5, "errors": []}
    assert stats["totals"]["prefiltered"] == 5 and len(store.jobs) == 5


def test_cap_is_a_safety_limit_on_relevant_jobs():
    store = demo_store()
    store.users[0].update(enabled_sources=["workable"], workable_boards=["bigco"])
    summary, log = go(store, http=_board_http(_big_board(50, 8)), max_jobs_per_source=3)
    stats = summary["results"][0]["stats"]
    assert stats["workable"]["relevant"] == 3 and stats["workable"]["truncated"] is True
    assert stats["workable"]["fetched"] == 53  # irrelevant jobs still returned (re-verify stored rows)
    assert len(store.jobs) == 3 and '"event": "source_truncated"' in log


def test_prefilter_folds_math_bold_titles():
    from automation.pipeline import prefilter
    from job_sources import workable

    bold_java = "\U0001d5dd\U0001d5ee\U0001d603\U0001d5ee"
    a, b = workable.parse({"name": "X", "jobs": [{"title": f"{bold_java} Engineer", "shortcode": "1"},
                                                 {"title": "Platform Engineer", "shortcode": "2",
                                                  "department": "\uff33\uff50\uff52\uff49\uff4e\uff47"}]}, "x")
    assert prefilter(a, {"target_roles": []}) and prefilter(b, {"target_roles": []})  # fullwidth "Spring" tag
    assert prefilter(a, {"target_roles": ["Java Engineer"]})
