import json
from datetime import UTC, datetime
from pathlib import Path

import httpx

from job_sources.http import HttpClient
from verification import checks as ck

NOW = datetime(2026, 12, 11, 8, 0, tzinfo=UTC)
FIX = Path(__file__).parent / "fixtures" / "verification"
RDAP = {"example-corp.com": "rdap_old.handwritten.json", "quickhire-jobs.com": "rdap_new.handwritten.json",
        "middle.io": "rdap_mid.handwritten.json"}


def responder(req: httpx.Request) -> httpx.Response:
    if req.url.host == "rdap.org":
        name = RDAP.get(req.url.path.rsplit("/", 1)[-1])
        return httpx.Response(200, content=(FIX / name).read_bytes()) if name else httpx.Response(404)
    if req.url.host == "example-corp.com":
        return httpx.Response(200, text="<html>ok</html>")
    if req.url.host == "tls-broken.com":
        raise httpx.ConnectError("certificate verify failed")
    return httpx.Response(404)


def client() -> HttpClient:
    return HttpClient(transport=httpx.MockTransport(responder), retries=0, sleep=lambda s: None)


def test_evidence_shape():
    e = ck.check_sources([{"source": "lever"}], NOW)
    assert set(e) == {"check", "result", "detail", "source_url", "checked_at"}
    assert e["checked_at"] == NOW.isoformat() and e["result"] == "unknown"
    assert ck.check_sources([{"source": "lever"}, {"source": "remotive"}], NOW)["result"] == "pass"


def test_ats_board_and_careers_url():
    jobs = [{"source": "greenhouse", "apply_url": "https://job-boards.greenhouse.io/gitlab/jobs/1"}]
    e = ck.check_ats_board(jobs, NOW)
    assert e["result"] == "pass" and e["source_url"] == "https://job-boards.greenhouse.io/gitlab"
    assert ck.check_ats_board([{"source": "remoteok"}], NOW)["result"] == "unknown"


def test_website_reachable_https_and_fail_soft():
    assert ck.check_website(client(), "http://example-corp.com", NOW)["result"] == "pass"
    assert ck.check_website(client(), "example-corp.com", NOW)["source_url"] == "https://example-corp.com"
    assert ck.check_website(client(), "https://tls-broken.com", NOW)["result"] == "unknown"
    assert ck.check_website(client(), "https://nowhere.dev", NOW)["result"] == "unknown"
    assert ck.check_website(client(), None, NOW)["result"] == "unknown"


def test_rdap_parsing():
    payload = json.loads((FIX / "rdap_old.handwritten.json").read_text())
    assert ck.registration_date(payload) == datetime(2005, 8, 14, 4, 0, tzinfo=UTC)
    assert ck.registration_date({"events": [{"eventAction": "expiration", "eventDate": "2030-01-01"}]}) is None
    assert ck.registration_date({"events": [{"eventAction": "registration", "eventDate": "garbage"}]}) is None
    assert ck.registration_date([]) is None


def test_domain_age_thresholds():
    old = ck.check_domain_age(client(), "example-corp.com", NOW)
    assert old["result"] == "pass" and "2005-08-14" in old["detail"]
    assert old["source_url"] == "https://rdap.org/domain/example-corp.com"
    assert ck.check_domain_age(client(), "quickhire-jobs.com", NOW)["result"] == "fail"
    assert ck.check_domain_age(client(), "middle.io", NOW)["result"] == "unknown"  # 15 months
    assert ck.check_domain_age(client(), "unknown-domain.com", NOW)["result"] == "unknown"
    assert ck.check_domain_age(client(), None, NOW)["result"] == "unknown"


def test_registrable_and_hosts():
    assert ck.registrable("careers.example.com") == "example.com"
    assert ck.registrable("jobs.example.co.in") == "example.co.in"
    assert ck.host_of("https://www.Example.com/x") == "example.com"
    assert ck.is_ats_host("jobs.lever.co") and not ck.is_ats_host("notlever.co")


def test_apply_domain():
    ats = [{"apply_url": "https://jobs.lever.co/acme/1"}]
    own = [{"apply_url": "https://careers.example-corp.com/1"}]
    other = [{"apply_url": "https://bit-forms.xyz/apply"}]
    board = [{"apply_url": "https://remoteok.com/remote-jobs/1"}]
    assert ck.check_apply_domain(ats, None, NOW)["result"] == "pass"
    assert ck.check_apply_domain(own, "example-corp.com", NOW)["result"] == "pass"
    assert ck.check_apply_domain(other, "example-corp.com", NOW)["result"] == "fail"
    assert ck.check_apply_domain(board, None, NOW)["result"] == "unknown"
    assert ck.check_apply_domain([{}], "example-corp.com", NOW)["result"] == "unknown"


def test_scam_indicators():
    clean = [{"title": "Java Developer", "description": "Apply via our careers page. Health insurance."}]
    assert ck.check_scam(clean, NOW)["result"] == "pass"
    fee = [{"title": "Java Dev", "description": "A small registration fee is required."}]
    mail = [{"title": "Java Dev", "description": "Send CV to hr.hiring123@gmail.com"}]
    pay = [{"title": "Java Dev", "description": "You must pay for training before joining."}]
    for jobs in (fee, mail, pay):
        assert ck.check_scam(jobs, NOW)["result"] == "fail"
    assert "gmail.com" in ck.check_scam(mail, NOW)["detail"]
    corp = [{"title": "Java Dev", "description": "Questions? jobs@example-corp.com"}]
    assert ck.check_scam(corp, NOW)["result"] == "pass"
