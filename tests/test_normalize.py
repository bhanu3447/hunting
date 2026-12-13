import hashlib

from job_sources.manual import build_manual_job, company_from_url
from job_sources.normalize import dedup_key, employment_from, make_job, norm, norm_company
from job_sources.search_links import SITES, build_search_links
from job_sources.text import html_to_text


def test_norm():
    assert norm("  Senior  Java_Developer (Remote) ") == "senior java developer remote"
    assert norm("Zürich – München") == "zürich münchen"
    assert norm(None) == ""


def test_norm_company_drops_legal_suffix():
    assert norm_company("Quillstack, Inc.") == "quillstack"
    assert norm_company("Acme Pvt. Ltd.") == "acme"
    assert norm_company("Inc") == "inc"


def test_dedup_key_is_sha256_of_normalized_parts():
    expected = hashlib.sha256(b"acme|java developer|remote india").hexdigest()
    assert dedup_key("ACME Inc.", "Java  Developer", "Remote, India") == expected
    assert dedup_key("Acme", "java developer", "remote india") == expected
    assert dedup_key("Acme", "java developer", None) == hashlib.sha256(b"acme|java developer|").hexdigest()


def test_dedup_across_sources():
    a = make_job(source="remoteok", company_name="Nimbus Labs", title="Senior Java Developer", location="Worldwide")
    b = make_job(source="remotive", company_name="nimbus labs", title="Senior Java Developer ", location="worldwide")
    assert a.dedup_key == b.dedup_key


def test_employment_from_labels():
    assert [employment_from(x) for x in ["Full-time", "FullTime", "full_time", "Intern", "PartTime", "Contract",
                                         "Temporary", "berufserfahren", None]] == [
        "full_time", "full_time", "full_time", "internship", "part_time", "contract", "contract", "unknown",
        "unknown"]


def test_location_hints_do_not_override_source_values():
    j = make_job(source="x", company_name="A", title="T", location="Remote - USA only", remote_status="onsite")
    assert j.remote_status == "onsite" and j.india_eligibility == "ineligible"
    k = make_job(source="x", company_name="A", title="T", location="Bengaluru, India")
    assert k.india_eligibility == "eligible" and k.remote_status == "unknown"


def test_make_job_defaults_and_caps():
    j = make_job(source="x", company_name=" ", title="", description="a" * 30000, tags=["", " java "])
    assert j.company_name == "Unknown company" and j.title == "Untitled role"
    assert len(j.description) == 20000 and j.tags == ["java"]


def test_html_to_text():
    out = html_to_text("<div><p>Hello&nbsp;<b>World</b></p><script>x()</script><ul><li>A</li><li>B</li></ul></div>")
    assert out == "Hello World\n\nA\n\nB"
    assert html_to_text("&lt;p&gt;Esc &amp;amp; ok&lt;/p&gt;", unescape_first=True) == "Esc & ok"
    assert html_to_text(None) == ""


def test_manual_import():
    j = build_manual_job("https://jobs.lever.co/acme-corp/123", "Senior Java Developer\n\nRemote India. 3-5 years.")
    assert (j.source, j.company_name, j.title, j.apply_url) == ("manual", "Acme Corp", "Senior Java Developer",
                                                                "https://jobs.lever.co/acme-corp/123")
    h = build_manual_job("https://careers.example.com/x", "<h1>Backend Engineer</h1><p>Java</p>", company="Ex")
    assert h.title == "Backend Engineer" and h.company_name == "Ex" and "<" not in h.description
    assert company_from_url("https://www.example.co/jobs/1") == "Example"


# Same vectors as frontend/src/lib/utils.test.ts: Python and TS templates must stay identical (KB §3).
SEARCH_REMOTE = [
    "https://www.linkedin.com/jobs/search/?keywords=Java%20Developer&location=India&f_WT=2&sortBy=DD",
    "https://www.naukri.com/java-developer-jobs?k=Java%20Developer&wfhType=2&experience=2",
    "https://www.instahyre.com/search-jobs?skills=Java%20Developer&location=Work%20From%20Home",
    "https://cutshort.io/search-jobs?free_text=Java%20Developer",
    "https://wellfound.com/role/r/java-developer",
    "https://www.hirist.com/search/java-developer-jobs",
    "https://www.foundit.in/srp/results?query=Java%20Developer&locations=Remote",
    "https://in.indeed.com/jobs?q=Java%20Developer&l=Remote&sort=date",
]
SEARCH_ONSITE = [
    "https://www.linkedin.com/jobs/search/?keywords=backend%20%26%20api&location=Pune&sortBy=DD",
    "https://www.naukri.com/backend-api-jobs-in-pune?k=backend%20%26%20api&l=Pune&experience=0",
    "https://www.instahyre.com/search-jobs?skills=backend%20%26%20api&location=Pune",
    "https://cutshort.io/search-jobs?free_text=backend%20%26%20api",
    "https://wellfound.com/role/l/backend-api/pune",
    "https://www.hirist.com/search/backend-api-jobs",
    "https://www.foundit.in/srp/results?query=backend%20%26%20api&locations=Pune",
    "https://in.indeed.com/jobs?q=backend%20%26%20api&l=Pune&sort=date",
]


def test_search_links():
    links = build_search_links(["Java Developer", "java developer", " "], remote=True, experience=2)
    assert [x["site"] for x in links] == SITES
    assert [x["url"] for x in links] == SEARCH_REMOTE
    onsite = build_search_links(["backend & api"], remote=False, location="Pune", experience=0)
    assert [x["url"] for x in onsite] == SEARCH_ONSITE
    # Instahyre has no "India" location (live: zero results) -> no location filter; no experience -> no param.
    india = {x["site"]: x["url"] for x in build_search_links(["SDE"], remote=False)}
    assert india["instahyre"] == "https://www.instahyre.com/search-jobs?skills=SDE"
    assert "experience" not in india["naukri"]


def test_only_place_location_and_region_limited_title_are_ineligible():
    """Live 2026-12-12: Remote OK "Canada Only" stayed unknown; a "- US Remote" title was marked eligible."""
    assert make_job(source="x", company_name="A", title="T", location="Canada Only").india_eligibility == "ineligible"
    assert make_job(source="x", company_name="A", title="T", location="India only").india_eligibility == "eligible"
    us = make_job(source="x", company_name="A", title="Senior Engineer (Java)- US Remote",
                  location="Anywhere in the World")
    assert us.india_eligibility == "ineligible"
    assert make_job(source="x", company_name="A", title="Engineer | US | Remote").india_eligibility == "ineligible"
    assert make_job(source="x", company_name="A", title="Engineer, Remote (Europe)").india_eligibility == "ineligible"
    both = make_job(source="x", company_name="A", title="Engineer - Remote US or India")
    assert both.india_eligibility == "unknown"  # India named: no title hint
    # "us" as an ordinary word is not a region
    assert make_job(source="x", company_name="A", title="Join us remote engineer").india_eligibility == "unknown"
    assert make_job(source="x", company_name="A", title="Remote Java Developer").india_eligibility == "unknown"


def test_naive_posted_at_is_treated_as_utc():
    from job_sources.models import RawJob

    job = RawJob(source="remotive", company_name="A", title="B", posted_at="2026-12-11T00:45:48")
    assert job.posted_at is not None and job.posted_at.utcoffset().total_seconds() == 0
    aware = RawJob(source="x", company_name="A", title="B", posted_at="2026-12-11T00:45:48+05:30")
    assert aware.posted_at.utcoffset().total_seconds() == 19800
