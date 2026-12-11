import json
from pathlib import Path

import httpx
import pytest

from job_sources import BOARD_SOURCES, SOURCES, smartrecruiters, workable
from job_sources.http import HttpClient, SourceError
from job_sources.normalize import SourceConfig

P5 = Path(__file__).parent / "fixtures" / "sources_p5"


def load(name):
    return json.loads((P5 / name).read_text(encoding="utf-8"))


def p5_handler(request: httpx.Request) -> httpx.Response:
    parts = [p for p in request.url.path.split("/") if p]
    if request.url.host == "api.smartrecruiters.com" and parts[:3] == ["v1", "companies", "BoschGroup"]:
        name = "smartrecruiters_BoschGroup.json" if len(parts) == 4 else f"smartrecruiters_BoschGroup_{parts[4]}.json"
    elif request.url.host == "apply.workable.com" and parts[-1] == "quillsoft":
        name = "workable_quillsoft.handwritten.json"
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


def test_workable_handwritten_sample(http):
    jobs = workable.fetch(http, SourceConfig(boards=["quillsoft"]))
    assert [j.title for j in jobs] == ["Java Backend Engineer", "QA Contractor"]
    a, b = jobs
    assert a.company_name == "Quillsoft Labs" and a.source_job_id == "A1B2C3D4E5"
    assert a.remote_status == "remote" and a.employment_type == "full_time"
    assert a.location == "Bengaluru, Karnataka, India" and a.india_eligibility == "eligible"
    assert "Java 17 & Spring Boot" in a.description and "<" not in a.description
    assert a.apply_url == "https://apply.workable.com/j/A1B2C3D4E5" and a.posted_at.year == 2026
    assert b.employment_type == "contract" and b.remote_status == "unknown" and b.location == "Berlin, Berlin, Germany"


def test_workable_sends_details_param():
    seen = []

    def handler(req):
        seen.append(req)
        return httpx.Response(200, json={"name": "X", "jobs": []})

    workable.fetch(HttpClient(transport=httpx.MockTransport(handler)), SourceConfig(boards=["x"]))
    assert seen[0].url.path == "/api/v1/widget/accounts/x" and seen[0].url.params["details"] == "true"
    assert workable.parse([], "x") == []
