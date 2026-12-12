import httpx
import pytest

from job_sources import SOURCES, arbeitnow, ashby, greenhouse, lever, remoteok, remotive, weworkremotely
from job_sources.http import HttpClient, SourceError
from job_sources.normalize import SourceConfig
from tests.conftest import FIXTURES, load_json


def test_remoteok_skips_legal_notice_and_maps_fields():
    jobs = remoteok.parse(load_json("remoteok.handwritten.json"))
    assert len(jobs) == 3
    j = jobs[0]
    assert (j.source, j.source_job_id, j.company_name, j.title) == ("remoteok", "1100001", "Nimbus Labs",
                                                                    "Senior Java Developer")
    assert j.remote_status == "remote" and j.india_eligibility == "eligible"  # location "Worldwide"
    assert (j.salary_min, j.salary_max, j.salary_currency) == (40000, 60000, "USD")
    assert "<" not in j.description and "Java 17 & Spring Boot" in j.description
    assert jobs[1].salary_min is None and jobs[1].salary_currency is None  # 0 = not given
    assert len(j.dedup_key) == 64


def test_remotive_maps_job_type_and_location():
    jobs = remotive.parse(load_json("remotive.handwritten.json"))
    assert [j.employment_type for j in jobs] == ["full_time", "contract", "full_time"]
    assert jobs[2].india_eligibility == "ineligible"  # "USA Only"
    assert jobs[1].india_eligibility == "eligible"  # "APAC"


def test_arbeitnow_real_sample():
    jobs = arbeitnow.parse(load_json("arbeitnow.json"))
    assert len(jobs) == 3
    assert [j.remote_status for j in jobs][:2] == ["remote", "remote"]
    assert all(j.posted_at is not None and j.apply_url.startswith("https://www.arbeitnow.com/") for j in jobs)


def test_weworkremotely_rss():
    jobs = weworkremotely.parse((FIXTURES / "weworkremotely.handwritten.xml").read_text(encoding="utf-8"))
    assert [(j.company_name, j.title) for j in jobs] == [("Corvid Health", "Senior Backend Engineer (Java)"),
                                                          ("Saltmarsh", "Ruby on Rails Developer")]
    assert jobs[0].employment_type == "full_time" and jobs[1].employment_type == "contract"
    assert "Java" in jobs[0].tags and jobs[0].posted_at.year == 2026
    assert jobs[1].india_eligibility == "ineligible"
    assert "<p>" not in jobs[0].description


def test_weworkremotely_invalid_xml():
    with pytest.raises(SourceError):
        weworkremotely.parse("<rss><channel>")


def test_greenhouse_real_sample_unescapes_content():
    jobs = greenhouse.parse(load_json("greenhouse_gitlab.json"), "gitlab")
    assert len(jobs) == 3 and jobs[0].company_name == "GitLab"
    assert jobs[0].location == "Remote, United Kingdom" and jobs[0].remote_status == "remote"
    assert "&lt;" not in jobs[0].description and "<div" not in jobs[0].description


def test_lever_real_sample():
    jobs = lever.parse(load_json("lever_palantir.json"), "palantir")
    assert len(jobs) == 3 and all(j.company_name == "Palantir" for j in jobs)
    assert {j.remote_status for j in jobs} <= {"hybrid", "onsite", "remote", "unknown"}
    assert jobs[0].employment_type == "full_time" and jobs[0].posted_at is not None


def test_ashby_real_sample_salary_and_remote():
    jobs = ashby.parse(load_json("ashby_ashby.json"), "ashby")
    assert len(jobs) == 3 and jobs[0].remote_status == "remote" and jobs[0].employment_type == "full_time"
    assert (jobs[0].salary_min, jobs[0].salary_max, jobs[0].salary_currency) == (108000, 145000, "EUR")


@pytest.mark.parametrize("name", sorted(SOURCES))
def test_every_adapter_fetches_through_mock_transport(name, fixture_http):
    boards = {"greenhouse": ["gitlab"], "lever": ["palantir"], "ashby": ["ashby"],
              "smartrecruiters": ["BoschGroup"], "workable": ["weekday-1"]}.get(name, [])
    jobs = SOURCES[name].fetch(fixture_http, SourceConfig(boards=boards, max_jobs=2))
    assert 1 <= len(jobs) <= 2 and all(j.source == name for j in jobs)


def test_board_failure_is_isolated(fixture_http):
    config = SourceConfig(boards=["no-such-board", "gitlab"])
    jobs = greenhouse.fetch(fixture_http, config)
    assert len(jobs) == 3 and len(config.errors) == 1 and "no-such-board" in config.errors[0]


def test_all_boards_failing_raises(fixture_http):
    with pytest.raises(SourceError):
        lever.fetch(fixture_http, SourceConfig(boards=["nope"]))


def test_sends_user_agent_and_query():
    seen = []

    def h(req: httpx.Request):
        seen.append(req)
        return httpx.Response(200, json={"jobs": []})

    client = HttpClient(transport=httpx.MockTransport(h), user_agent="test-agent/1.0")
    remotive.fetch(client, SourceConfig())
    assert seen[0].headers["User-Agent"] == "test-agent/1.0"
    assert seen[0].url.params["category"] == "software-dev"


def test_weworkremotely_live_feed_uses_country_not_region():
    """Live 2026-12-12: every <region> said "Anywhere in the World"; the restriction is in <country>."""
    xml = (FIXTURES / "weworkremotely.live_2026-12-12.xml").read_text(encoding="utf-8")
    by = {j.company_name: j for j in weworkremotely.parse(xml)}
    assert (by["Okta"].location, by["Okta"].india_eligibility) == ("Anywhere in the World", "eligible")
    assert (by["Sezzle"].location, by["Sezzle"].india_eligibility) == ("Mexico", "ineligible")
    assert by["GitLab"].location == "Canada, Poland, United Kingdom of Great Britain and Northern Ireland"
    assert by["GitLab"].india_eligibility == "ineligible"
    # empty <country> but the title limits the job to the US
    assert by["ZoomInfo Technologies LLC"].india_eligibility == "ineligible"
    assert by["Grafana Labs"].india_eligibility == "ineligible"


def test_weworkremotely_countries_split():
    flag = "\U0001F1EE\U0001F1F3"
    assert weworkremotely.countries(f"{flag} India, and {flag} Finland") == ["India", "Finland"]
    assert weworkremotely.countries("Anywhere") == [] and weworkremotely.countries("") == []
    assert weworkremotely.countries("United States") == ["United States"]
