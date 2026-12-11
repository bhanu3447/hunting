"""Manual import (Tier 2): build a Job from a pasted URL + job-description text. No fetching."""
from __future__ import annotations

from urllib.parse import urlparse

from job_sources.boards import company_from_slug
from job_sources.models import Job
from job_sources.normalize import make_job
from job_sources.text import html_to_text

# Hosts where the first path segment is the company slug.
_ATS_HOSTS = ("greenhouse.io", "lever.co", "ashbyhq.com", "workable.com", "recruitee.com", "smartrecruiters.com")
_GENERIC = {"www", "jobs", "careers", "boards", "job-boards", "apply", "in", "com", "co"}


def company_from_url(url: str) -> str:
    parts = urlparse(url if "://" in url else f"https://{url}")
    host = (parts.hostname or "").lower()
    segments = [s for s in parts.path.split("/") if s]
    if host.endswith(_ATS_HOSTS) and segments:
        return company_from_slug(segments[0])
    labels = [lb for lb in host.split(".") if lb and lb not in _GENERIC]
    return company_from_slug(labels[-2] if len(labels) >= 2 else (labels[0] if labels else ""))


def build_manual_job(
    url: str,
    text: str,
    *,
    title: str | None = None,
    company: str | None = None,
    location: str | None = None,
) -> Job:
    """`text` may be plain text or HTML. Title defaults to the first non-empty line (max 200 chars)."""
    body = html_to_text(text) if "<" in (text or "") else (text or "").strip()
    first_line = next((ln.strip() for ln in body.splitlines() if ln.strip()), "")
    return make_job(
        source="manual",
        source_job_id=url.strip() or None,
        company_name=company or company_from_url(url),
        title=title or first_line[:200],
        description=body,
        location=location,
        apply_url=url.strip() or None,
    )
