"""verify_company: run the evidence checks for one company and derive status, benefits, questions.

Status rules (KB): any `scam_indicators` fail -> potential_risk (the only path to it);
>=3 passes incl. official_ats_board or website_reachable, and no fails -> verified;
>=1 pass -> partially_verified; else unverified.
Evidence describes public listings only: it never claims financial stability or job security."""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from verification import benefits as bf
from verification import checks as ck

ANCHORS = {"official_ats_board", "website_reachable"}
NOTE = ("Based on public job-listing evidence only. This is not an assessment of the company's financial "
        "stability or job security.")


def company_website(jobs: list[dict]) -> str | None:
    """First company_website from job data (adapters / ATS metadata)."""
    return next((j["company_website"].strip() for j in jobs if (j.get("company_website") or "").strip()), None)


def company_domain(website: str | None, jobs: list[dict]) -> str | None:
    """Registrable domain of the website, else of an apply_url that is on the company's own domain
    (not an ATS host and not the job board the posting came from)."""
    if website:
        host = ck.host_of(website if "://" in website else f"https://{website}")
        return ck.registrable(host) if host else None
    for job in jobs:
        host = ck.host_of(job.get("apply_url"))
        if host and not ck.is_ats_host(host) and (job.get("source") or "") not in host.replace(".", ""):
            return ck.registrable(host)
    return None


def status_of(evidence: list[dict]) -> str:
    results = {e["check"]: e["result"] for e in evidence}
    if results.get("scam_indicators") == "fail":
        return "potential_risk"
    passes = [c for c, r in results.items() if r == "pass"]
    fails = [c for c, r in results.items() if r == "fail"]
    if len(passes) >= 3 and ANCHORS & set(passes) and not fails:
        return "verified"
    return "partially_verified" if passes else "unverified"


def verify_company(company_name: str, jobs: list[dict], client: Any, now: datetime | None = None) -> dict:
    """`jobs` = job dicts (jobs-table fields) for this company; `client` = HttpClient or httpx.Client."""
    now = now or datetime.now(UTC)
    website = company_website(jobs)
    domain = company_domain(website, jobs)
    evidence = [
        ck.check_ats_board(jobs, now),
        ck.check_website(client, website, now),
        ck.check_domain_age(client, domain, now),
        ck.check_apply_domain(jobs, domain, now),
        ck.check_scam(jobs, now),
        ck.check_sources(jobs, now),
    ]
    benefits = bf.benefit_statuses(jobs)
    return {
        "name": company_name,
        "status": status_of(evidence),
        "evidence": evidence,
        "benefits": benefits,
        "recruiter_questions": bf.recruiter_questions(benefits, bf.payroll_of(jobs)),
        "website": website,
        "careers_url": ck.careers_url_from(jobs),
        "notes": NOTE,
    }
