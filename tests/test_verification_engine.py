from datetime import UTC, datetime

import httpx
import pytest

from job_sources.http import HttpClient
from verification import verify_company
from verification.benefits import benefit_statuses, payroll_of, recruiter_questions
from verification.engine import status_of

from .test_verification_checks import client

NOW = datetime(2026, 12, 11, 8, 0, tzinfo=UTC)


def ev(**results):
    return [{"check": c, "result": r} for c, r in results.items()]


@pytest.mark.parametrize("results,expected", [
    ({"official_ats_board": "pass", "scam_indicators": "pass", "apply_domain": "pass"}, "verified"),
    ({"website_reachable": "pass", "domain_age": "pass", "scam_indicators": "pass"}, "verified"),
    ({"domain_age": "pass", "scam_indicators": "pass", "source_count": "pass"}, "partially_verified"),  # no anchor
    ({"official_ats_board": "pass", "scam_indicators": "pass", "apply_domain": "pass", "domain_age": "fail"},
     "partially_verified"),
    ({"scam_indicators": "pass"}, "partially_verified"),
    ({"official_ats_board": "unknown", "domain_age": "unknown"}, "unverified"),
    ({"official_ats_board": "pass", "scam_indicators": "fail"}, "potential_risk"),
])
def test_status_rules(results, expected):
    assert status_of(ev(**results)) == expected


def test_never_potential_risk_without_scam_evidence():
    # many fails, but none from scam_indicators
    fails = ev(domain_age="fail", apply_domain="fail", website_reachable="unknown", scam_indicators="pass")
    assert status_of(fails) != "potential_risk"
    assert status_of(ev(domain_age="fail", apply_domain="fail")) == "unverified"


def test_verify_company_ats_listed():
    jobs = [{"source": "greenhouse", "company_name": "GitLab", "title": "Backend Engineer",
             "description": "Remote. Health insurance and paid time off.", "payroll_type": "unknown",
             "apply_url": "https://job-boards.greenhouse.io/gitlab/jobs/1"}]
    res = verify_company("GitLab", jobs, client(), NOW)
    assert res["status"] == "verified" and res["careers_url"] == "https://job-boards.greenhouse.io/gitlab"
    checks = {e["check"]: e["result"] for e in res["evidence"]}
    assert checks == {"official_ats_board": "pass", "website_reachable": "unknown", "domain_age": "unknown",
                      "apply_domain": "pass", "scam_indicators": "pass", "source_count": "unknown"}
    assert "financial stability" in res["notes"] and "not an assessment" in res["notes"]
    assert set(res) >= {"status", "evidence", "benefits", "recruiter_questions", "website", "careers_url"}


def test_verify_company_website_and_old_domain():
    jobs = [{"source": "remotive", "company_name": "Example Corp", "company_website": "https://example-corp.com",
             "title": "Java Dev", "apply_url": "https://careers.example-corp.com/1"},
            {"source": "remoteok", "company_name": "Example Corp", "title": "Java Dev"}]
    res = verify_company("Example Corp", jobs, client(), NOW)
    assert res["status"] == "verified" and res["website"] == "https://example-corp.com"


def test_verify_company_scam_and_new_domain():
    jobs = [{"source": "remotive", "company_name": "QuickHire", "title": "Java Dev",
             "description": "Pay a refundable deposit. Mail hr.quickhire@yahoo.com",
             "apply_url": "https://quickhire-jobs.com/apply"}]
    res = verify_company("QuickHire", jobs, client(), NOW)
    checks = {e["check"]: e["result"] for e in res["evidence"]}
    assert res["status"] == "potential_risk" and checks["scam_indicators"] == "fail"
    assert checks["domain_age"] == "fail"  # domain from apply_url (not a board/ATS host)


def test_new_domain_alone_is_not_potential_risk():
    jobs = [{"source": "remotive", "company_name": "QuickHire", "title": "Java Dev",
             "apply_url": "https://quickhire-jobs.com/apply"}]
    assert verify_company("QuickHire", jobs, client(), NOW)["status"] == "partially_verified"


def test_network_down_is_fail_soft():
    def boom(req):
        raise httpx.ConnectError("TLS intercepted")

    down = HttpClient(transport=httpx.MockTransport(boom), retries=0, sleep=lambda s: None)
    jobs = [{"source": "remotive", "company_name": "X", "company_website": "https://x-co.com", "title": "Dev"}]
    res = verify_company("X", jobs, down, NOW)
    checks = {e["check"]: e["result"] for e in res["evidence"]}
    assert checks["website_reachable"] == "unknown" and checks["domain_age"] == "unknown"
    assert res["status"] == "partially_verified"  # only the clean scam check passes
    raw = verify_company("X", jobs, httpx.Client(transport=httpx.MockTransport(boom)), NOW)  # plain httpx too
    assert raw["status"] == "partially_verified"


def test_benefits_explicit_positive_negative_and_undisclosed():
    jobs = [{"title": "Dev", "description": "We offer health insurance and a laptop. No paid leave policy, "
             "sorry. Notice period buyout available.", "payroll_type": "india_entity"},
            {"title": "Dev", "description": "Provident fund as per law.", "payroll_type": "unknown"}]
    b = benefit_statuses(jobs)
    assert b == {"pf": "confirmed_available", "health_insurance": "confirmed_available",
                 "paid_leave": "confirmed_unavailable", "gratuity": "not_disclosed", "laptop": "confirmed_available",
                 "notice_protection": "confirmed_available"}


def test_benefits_statutory_need_hr_without_india_entity():
    jobs = [{"title": "Dev", "description": "PF and gratuity included. No laptop provided? laptop not provided.",
             "payroll_type": "eor"}]
    b = benefit_statuses(jobs)
    assert b["pf"] == "requires_hr_confirmation" and b["gratuity"] == "requires_hr_confirmation"
    assert b["laptop"] == "confirmed_unavailable" and b["health_insurance"] == "not_disclosed"
    neg = benefit_statuses([{"title": "Dev", "description": "Contract role, no PF.", "payroll_type": "contractor"}])
    assert neg["pf"] == "confirmed_unavailable"
    none = benefit_statuses([{"title": "Dev", "description": "No benefits.", "payroll_type": "india_entity"}])
    assert set(none.values()) == {"confirmed_unavailable"}


def test_recruiter_questions():
    b = benefit_statuses([{"title": "Dev", "description": "Health insurance.", "payroll_type": "eor"}])
    qs = recruiter_questions(b, payroll_of([{"payroll_type": "eor"}]))
    assert any("Provident Fund" in q for q in qs) and any("gratuity" in q for q in qs)
    assert not any("health/medical" in q for q in qs)  # confirmed -> no question
    assert any("Employer of Record" in q for q in qs) and any("notice-period buyout" in q for q in qs)
    assert any("Indian payroll entity, through an EOR" in q for q in recruiter_questions(b, "unknown"))
    assert payroll_of([{"payroll_type": "eor"}, {"payroll_type": "india_entity"}]) == "india_entity"
