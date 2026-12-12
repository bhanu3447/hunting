import json
from pathlib import Path

import httpx
import pytest

from job_sources import BOARD_SOURCES, SOURCES, smartrecruiters, workable
from job_sources.http import HttpClient, SourceError
from job_sources.normalize import SourceConfig

P5 = Path(__file__).parent / "fixtures" / "sources_p5"
WORKABLE_LIVE = "workable_weekday-1.live_2026-12-12.json"  # 3 of 1405 jobs, recorded 2026-12-12


def load(name):
    return json.loads((P5 / name).read_text(encoding="utf-8"))


def p5_handler(request: httpx.Request) -> httpx.Response:
    parts = [p for p in request.url.path.split("/") if p]
    if request.url.host == "api.smartrecruiters.com" and parts[:3] == ["v1", "companies", "BoschGroup"]:
        name = "smartrecruiters_BoschGroup.json" if len(parts) == 4 else f"smartrecruiters_BoschGroup_{parts[4]}.json"
    elif request.url.host == "apply.workable.com" and parts[-1] == "weekday-1":
        name = WORKABLE_LIVE
    else:
        return httpx.Response(404, json={"error": "no fixture"})
    return httpx.Response(200, content=(P5 / name).read_bytes(), headers={"Content-Type": "application/json"})


@pytest.fixture
def http():
    return HttpClient(transport=httpx.MockTransport(p5_handler), sleep=lambda s: None)


def test_registered_with_board_prefs():
    assert SOURCES["smartrecruiters"] is smartrecruiters and SOURCES["workable"] is workable
    assert BOARD_SOURCES["smartrecruiters"] == "smartrecruiters_boards"
    assert BOARD_SOURCES["workable"] == "workable_boards"


def test_smartrecruiters_live_sample_with_details(http):
    jobs = smartrecruiters.fetch(http, SourceConfig(boards=["BoschGroup"]))
    assert len(jobs) == 3 and all(j.source == "smartrecruiters" for j in jobs)
    j = jobs[0]
    assert (j.source_job_id, j.company_name) == ("744000166611348", "Bosch Group")
    assert j.title == "Expert - Tech Lead  Circuit Design Engineer_VM".strip()
    assert j.location == "bangalore, India" and j.india_eligibility == "eligible"
    assert j.employment_type == "full_time" and j.posted_at is not None
    assert j.apply_url.startswith("https://jobs.smartrecruiters.com/BoschGroup/744000166611348")
    assert "Job Description" in j.description and "<" not in j.description
    assert "Engineering" in j.tags and len(j.dedup_key) == 64


def test_smartrecruiters_detail_failure_keeps_posting():
    def handler(req):
        if req.url.path.endswith("/postings"):
            return p5_handler(req)
        return httpx.Response(404)

    client = HttpClient(transport=httpx.MockTransport(handler), sleep=lambda s: None)
    jobs = smartrecruiters.fetch(client, SourceConfig(boards=["BoschGroup"]))
    assert len(jobs) == 3 and jobs[0].description is None or jobs[0].description == ""
    assert jobs[0].apply_url == "https://jobs.smartrecruiters.com/BoschGroup/744000166611348"


def test_smartrecruiters_paginates_and_caps():
    calls = []

    def handler(req):
        calls.append(req)
        if req.url.path.endswith("/postings"):
            off = int(req.url.params["offset"])
            content = [{"id": str(off + i), "name": f"Java Dev {off + i}",
                        "location": {"city": "Pune", "country": "in"}}
                       for i in range(100)] if off < 200 else []
            return httpx.Response(200, json={"totalFound": 250, "content": content})
        return httpx.Response(200, json={"jobAd": {"sections": {}}})

    client = HttpClient(transport=httpx.MockTransport(handler), sleep=lambda s: None)
    jobs = smartrecruiters.fetch(client, SourceConfig(boards=["acme"], max_jobs=150))
    assert len(jobs) == 150 and jobs[149].title == "Java Dev 149"
    assert sum(1 for c in calls if not c.url.path.endswith("/postings")) == smartrecruiters.DETAIL_CAP
    assert jobs[0].location == "Pune, in"


def test_smartrecruiters_bad_payload_isolated(http):
    config = SourceConfig(boards=["nope", "BoschGroup"])
    assert len(smartrecruiters.fetch(http, config)) == 3 and "nope" in config.errors[0]
    with pytest.raises(SourceError):
        smartrecruiters.fetch(http, SourceConfig(boards=["nope"]))


def test_workable_live_sample_newest_first(http):
    jobs = workable.fetch(http, SourceConfig(boards=["weekday-1"]))
    # live payload is sorted by title; the adapter re-sorts newest first before the cap
    assert [j.title for j in jobs] == ["Backend Engineer", "2D Event Visualiser", "Backend Engineer, AI Expert"]
    a, _, us = jobs
    assert a.company_name == "Weekday AI" and a.source_job_id == "649CCB017F" and a.source == "workable"
    assert a.location == "Bengaluru, Karnataka, India" and a.india_eligibility == "eligible"
    assert a.remote_status == "unknown" and a.employment_type == "full_time" and a.posted_at.day == 11
    assert a.apply_url == "https://apply.workable.com/j/649CCB017F" and "<" not in a.description
    assert "Bengaluru" in a.description and len(a.dedup_key) == 64
    assert us.location == "United States" and us.remote_status == "remote"  # telecommuting: true, empty city


def test_workable_cap_keeps_newest():
    payload = {"name": "Acme", "jobs": [{"title": f"Java Dev {d:02d}", "shortcode": str(d),
                                         "published_on": f"2026-12-{d:02d}"} for d in range(1, 11)]}
    client = HttpClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=payload)))
    jobs = workable.fetch(client, SourceConfig(boards=["acme"], max_jobs=3))
    assert [j.title for j in jobs] == ["Java Dev 10", "Java Dev 09", "Java Dev 08"]


def test_workable_workplace_and_contract_mapping():
    item = {"title": "QA Contractor", "shortcode": "Q1", "employment_type": "Contract", "telecommuting": False,
            "workplace": "on_site", "locations": [{"country": "Germany", "city": "Berlin", "region": "Berlin",
                                                   "hidden": False}]}
    hybrid = {"title": "Java Dev", "shortcode": "H1", "workplace": "hybrid", "city": "Pune", "country": "India"}
    q, h = workable.parse({"name": "X", "jobs": [item, hybrid, {"shortcode": "no title"}]}, "x")
    assert (q.employment_type, q.remote_status, q.location) == ("contract", "onsite", "Berlin, Berlin, Germany")
    assert (h.remote_status, h.location, h.company_name) == ("hybrid", "Pune, India", "X")


def test_workable_sends_details_param():
    seen = []

    def handler(req):
        seen.append(req)
        return httpx.Response(200, json={"name": "X", "jobs": []})

    workable.fetch(HttpClient(transport=httpx.MockTransport(handler)), SourceConfig(boards=["x"]))
    assert seen[0].url.path == "/api/v1/widget/accounts/x" and seen[0].url.params["details"] == "true"
    assert workable.parse([], "x") == []


def test_smartrecruiters_board_filters_parsed_and_validated():
    assert smartrecruiters.parse_board("BoschGroup") == ("BoschGroup", {})
    assert smartrecruiters.parse_board(" BoschGroup?country=in&q=java developer ") == (
        "BoschGroup", {"country": "in", "q": "java developer"})
    assert smartrecruiters.parse_board("Acme?city=Bangalore&region=Karnataka&locationType=REMOTE&q=c++")[1] == {
        "city": "Bangalore", "region": "Karnataka", "locationType": "REMOTE", "q": "c++"}
    for bad in ["", "?q=java", "Bosch Group", "Bosch?", "Bosch?q", "Bosch?q=", "Bosch?foo=1", "Bosch?q=a&q=b",
                "Bosch?q=java;drop", "Bosch?q=a=b", "Bosch?country=in&", "-x?q=a", "Bosch?q=" + "a" * 61]:
        with pytest.raises(ValueError):
            smartrecruiters.parse_board(bad)


def test_smartrecruiters_sends_filters_and_isolates_bad_board():
    seen = []

    def handler(req):
        seen.append(req)
        return httpx.Response(200, json={"totalFound": 0, "content": []})

    config = SourceConfig(boards=["Bosch?nope=1", "BoschGroup?country=in&q=java"])
    smartrecruiters.fetch(HttpClient(transport=httpx.MockTransport(handler)), config)
    assert len(seen) == 1 and seen[0].url.path == "/v1/companies/BoschGroup/postings"
    assert dict(seen[0].url.params) == {"country": "in", "q": "java", "limit": "100", "offset": "0"}
    assert "Bosch?nope=1" in config.errors[0] and "allowed" in config.errors[0]


def _sr_client(total, titles, calls):
    def handler(req):
        calls.append(req)
        if req.url.path.endswith("/postings"):
            off = int(req.url.params["offset"])
            content = [{"id": str(i), "name": titles(i)} for i in range(off, min(off + 100, total))]
            return httpx.Response(200, json={"totalFound": total, "content": content})
        return httpx.Response(200, json={"jobAd": {"sections": {"jobDescription": {"text": "<p>Java</p>"}}}})

    return HttpClient(transport=httpx.MockTransport(handler), sleep=lambda s: None)


def test_smartrecruiters_details_only_for_relevant_and_cap_counts_relevant():
    calls = []
    client = _sr_client(250, lambda i: "Java Developer" if i % 50 == 0 else f"Nurse {i}", calls)
    config = SourceConfig(boards=["acme"], keep=lambda j: "Java" in j.title)
    jobs = smartrecruiters.fetch(client, config)
    assert len(jobs) == 250 and not config.truncated  # whole board read: 3 pages
    details = [c for c in calls if not c.url.path.endswith("/postings")]
    assert sorted(c.url.path.rsplit("/", 1)[1] for c in details) == ["0", "100", "150", "200", "50"]
    assert all(j.description for j in jobs if "Java" in j.title)


def test_smartrecruiters_scan_limit_truncates():
    calls = []
    config = SourceConfig(boards=["acme"], keep=lambda j: "Java" in j.title)
    jobs = smartrecruiters.fetch(_sr_client(5000, lambda i: f"Nurse {i}", calls), config)
    assert len(jobs) == smartrecruiters.MAX_SCAN and config.truncated is True
    assert len(calls) == smartrecruiters.MAX_SCAN // smartrecruiters.PAGE


def test_cap_counts_only_relevant_jobs():
    from job_sources.normalize import cap

    payload = {"name": "Acme", "jobs": [{"title": t, "shortcode": str(i), "published_on": f"2026-12-{20 - i:02d}"}
                                        for i, t in enumerate(["Nurse", "Java A", "Cook", "Java B", "Java C"])]}
    jobs = workable.parse(payload, "acme")
    config = SourceConfig(max_jobs=2, keep=lambda j: "Java" in j.title)
    assert [j.title for j in cap(jobs, config)] == ["Nurse", "Java A", "Cook", "Java B"] and config.truncated
    config = SourceConfig(max_jobs=3, keep=lambda j: "Java" in j.title)
    assert len(cap(jobs, config)) == 5 and not config.truncated
