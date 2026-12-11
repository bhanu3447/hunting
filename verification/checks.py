"""Evidence checks. Each returns {check, result: pass|fail|unknown, detail, source_url, checked_at}.
Network problems (timeouts, TLS interception, 4xx/5xx) never produce `fail`: they give `unknown`."""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any
from urllib.parse import urlsplit

import httpx

from job_sources.http import SourceError
from matching.engine import any_hit, job_text, load_rules

ATS_SOURCES = {"greenhouse", "lever", "ashby", "smartrecruiters", "workable"}
# Hosted ATS / careers platforms (suffix match on the apply_url host).
ATS_HOSTS = ("greenhouse.io", "lever.co", "ashbyhq.com", "smartrecruiters.com", "workable.com", "myworkdayjobs.com",
             "bamboohr.com", "recruitee.com", "breezy.hr", "jobvite.com", "icims.com", "teamtailor.com",
             "personio.de", "personio.com")
FREE_MAIL = ("gmail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.com", "rediffmail.com")
PAYMENT_PHRASES = ["pay a fee", "pay the fee", "refundable deposit", "deposit required", "pay for training",
                   "pay for your laptop", "pay for the laptop", "fee is refundable", "advance payment"]
_EMAIL_RE = re.compile(r"[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,})")
_SECOND_LEVEL = {"co", "com", "org", "net", "ac", "gov", "edu"}
RDAP_URL = "https://rdap.org/domain/{domain}"
DAY = 86400


def evidence(check: str, result: str, detail: str, source_url: str | None, now: datetime) -> dict[str, Any]:
    return {"check": check, "result": result, "detail": detail, "source_url": source_url,
            "checked_at": now.isoformat()}


def host_of(url: str | None) -> str:
    try:
        host = urlsplit(url or "").hostname or ""
    except ValueError:
        return ""
    return host.lower().removeprefix("www.")


def registrable(host: str) -> str:
    """example.co.in -> example.co.in, jobs.example.com -> example.com (heuristic, no PSL dependency)."""
    labels = [p for p in host.split(".") if p]
    if len(labels) >= 3 and len(labels[-1]) == 2 and labels[-2] in _SECOND_LEVEL:
        return ".".join(labels[-3:])
    return ".".join(labels[-2:])


def is_ats_host(host: str) -> bool:
    return any(host == h or host.endswith("." + h) for h in ATS_HOSTS)


def fetch(client: Any, url: str) -> httpx.Response | None:
    """GET via HttpClient or httpx.Client; None on any network/HTTP error (fail-soft)."""
    try:
        resp = client.get(url)
    except (SourceError, httpx.HTTPError, ValueError):
        return None
    return resp if resp.status_code < 400 else None


def careers_url_from(jobs: list[dict]) -> str | None:
    """Board root (https://host/<slug>) of the first job listed on an official ATS board."""
    for job in jobs:
        if job.get("source") in ATS_SOURCES and job.get("apply_url"):
            parts = urlsplit(job["apply_url"])
            slug = next((p for p in parts.path.split("/") if p), "")
            if parts.scheme == "https" and parts.hostname and slug:
                return f"https://{parts.hostname}/{slug}"
    return None


def check_ats_board(jobs: list[dict], now: datetime) -> dict:
    sources = sorted({j.get("source") for j in jobs} & ATS_SOURCES)
    url = careers_url_from(jobs)
    if sources:
        return evidence("official_ats_board", "pass", f"Listed on the company's official {', '.join(sources)} "
                        "job board (official careers page)", url, now)
    return evidence("official_ats_board", "unknown", "Not found on a configured official ATS board", None, now)


def check_website(client: Any, website: str | None, now: datetime) -> dict:
    if not website:
        return evidence("website_reachable", "unknown", "No company website in job data", None, now)
    url = website if "://" in website else f"https://{website}"
    url = "https://" + url.split("://", 1)[1]
    resp = fetch(client, url)
    if resp is None:
        return evidence("website_reachable", "unknown", "Website could not be reached over https", url, now)
    final = str(resp.url) if getattr(resp, "url", None) else url
    if not final.startswith("https://"):
        return evidence("website_reachable", "unknown", "Website redirected away from https", url, now)
    return evidence("website_reachable", "pass", f"Website reachable over https (HTTP {resp.status_code})", url, now)


def registration_date(payload: Any) -> datetime | None:
    """`registration` event date from an RDAP domain object."""
    events = payload.get("events") if isinstance(payload, dict) else None
    for ev in events or []:
        if isinstance(ev, dict) and ev.get("eventAction") == "registration" and ev.get("eventDate"):
            try:
                return datetime.fromisoformat(str(ev["eventDate"]).replace("Z", "+00:00"))
            except ValueError:
                return None
    return None


def check_domain_age(client: Any, domain: str | None, now: datetime) -> dict:
    if not domain:
        return evidence("domain_age", "unknown", "No company domain to look up", None, now)
    url = RDAP_URL.format(domain=domain)
    resp = fetch(client, url)
    try:
        reg = registration_date(resp.json()) if resp is not None else None
    except ValueError:
        reg = None
    if reg is None:
        return evidence("domain_age", "unknown", f"No RDAP registration date for {domain}", url, now)
    if reg.tzinfo is None:
        reg = reg.replace(tzinfo=now.tzinfo)
    days = (now - reg).total_seconds() / DAY
    detail = f"{domain} registered {reg.date().isoformat()} ({days / 365.25:.1f} years ago, RDAP)"
    result = "pass" if days >= 730 else ("fail" if days < 182 else "unknown")
    return evidence("domain_age", result, detail, url, now)


def check_apply_domain(jobs: list[dict], domain: str | None, now: datetime) -> dict:
    urls = [j["apply_url"] for j in jobs if j.get("apply_url")]
    if not urls:
        return evidence("apply_domain", "unknown", "No apply URL", None, now)
    ok, bad = [], []
    for url in urls:
        host = host_of(url)
        if is_ats_host(host) or (domain and registrable(host) == domain):
            ok.append(url)
        elif domain:
            bad.append(url)
    if bad:
        return evidence("apply_domain", "fail", f"Apply URL host {host_of(bad[0])} does not match {domain} "
                        "or a known ATS", bad[0], now)
    if ok:
        return evidence("apply_domain", "pass", "Apply URL is on the company domain or a known ATS host", ok[0], now)
    return evidence("apply_domain", "unknown", "Apply URL is on a job board; company domain unknown", urls[0], now)


def scam_findings(jobs: list[dict]) -> list[str]:
    rules = load_rules()
    found: list[str] = []
    for job in jobs:
        text = job_text(job)
        found += [k for k in rules["scam_keywords"] + PAYMENT_PHRASES if any_hit(text, [k])]
        found += [f"free-mail recruiter address (@{d})" for d in _EMAIL_RE.findall(text) if d in FREE_MAIL]
    return sorted(set(found))


def check_scam(jobs: list[dict], now: datetime) -> dict:
    found = scam_findings(jobs)
    if found:
        return evidence("scam_indicators", "fail", "Scam indicators in posting text: " + "; ".join(found),
                        next((j.get("apply_url") for j in jobs if j.get("apply_url")), None), now)
    return evidence("scam_indicators", "pass", f"No scam indicators in {len(jobs)} posting(s)", None, now)


def check_sources(jobs: list[dict], now: datetime) -> dict:
    sources = sorted({j.get("source") or "unknown" for j in jobs})
    detail = f"Listed by {len(sources)} job source(s): {', '.join(sources)}"
    return evidence("source_count", "pass" if len(sources) >= 2 else "unknown", detail, None, now)
