"""SmartRecruiters public Posting API (no auth):
list   https://api.smartrecruiters.com/v1/companies/{id}/postings?limit=100&offset=N
detail https://api.smartrecruiters.com/v1/companies/{id}/postings/{postingId}  (jobAd.sections = description)
Live-verified 2026-12-11 with company id `BoschGroup`. Boards = company identifiers
(prefs `smartrecruiters_boards`). Details are fetched for at most DETAIL_CAP postings per board; a failing
detail keeps the posting without description."""
from __future__ import annotations

from typing import Any

from job_sources.boards import company_from_slug, fetch_boards
from job_sources.http import HttpClient, SourceError
from job_sources.models import Job
from job_sources.normalize import SourceConfig, employment_from, make_job
from job_sources.text import html_to_text

NAME = "smartrecruiters"
URL = "https://api.smartrecruiters.com/v1/companies/{slug}/postings"
PAGE = 100
DETAIL_CAP = 25


def _location(loc: dict[str, Any]) -> str | None:
    full = loc.get("fullLocation") or ", ".join(str(loc.get(k) or "") for k in ("city", "region", "country"))
    parts = [p.strip() for p in str(full).split(",") if p.strip()]
    return ", ".join(parts) or None


def _remote(loc: dict[str, Any]) -> str:
    if loc.get("remote") is True:
        return "remote"
    return "hybrid" if loc.get("hybrid") is True else "unknown"


def _description(detail: dict[str, Any] | None) -> str:
    sections = ((detail or {}).get("jobAd") or {}).get("sections") or {}
    blocks = []
    for key in ("jobDescription", "qualifications", "additionalInformation", "companyDescription"):
        sec = sections.get(key) or {}
        text = html_to_text(sec.get("text"))
        if text:
            blocks.append(f"{sec.get('title') or key}\n{text}")
    return "\n\n".join(blocks)


def _label(item: dict[str, Any], key: str) -> str | None:
    value = item.get(key)
    return value.get("label") if isinstance(value, dict) else None


def parse_posting(item: dict[str, Any], slug: str, detail: dict[str, Any] | None = None) -> Job:
    loc = item.get("location") or {}
    company = (item.get("company") or {}).get("name") or company_from_slug(slug)
    apply_url = (detail or {}).get("applyUrl") or (detail or {}).get("postingUrl") \
        or f"https://jobs.smartrecruiters.com/{slug}/{item.get('id')}"
    return make_job(
        source=NAME,
        source_job_id=item.get("id"),
        company_name=company,
        title=item.get("name"),
        description=_description(detail),
        location=_location(loc),
        remote_status=_remote(loc),
        employment_type=employment_from(_label(item, "typeOfEmployment")),
        posted_at=item.get("releasedDate") or None,
        apply_url=apply_url,
        tags=[t for t in (_label(item, "function"), _label(item, "department"), _label(item, "experienceLevel")) if t],
    )


def list_postings(client: HttpClient, slug: str, max_jobs: int) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    offset = 0
    while len(items) < max_jobs:
        page = client.get_json(URL.format(slug=slug), {"limit": PAGE, "offset": offset})
        content = page.get("content") if isinstance(page, dict) else None
        if not isinstance(content, list):
            raise SourceError(f"unexpected SmartRecruiters payload for {slug}")
        items += [c for c in content if isinstance(c, dict) and c.get("name") and c.get("id")]
        offset += PAGE
        if len(content) < PAGE or offset >= int(page.get("totalFound") or 0):  # short page = last page
            break
    return items[:max_jobs]


def _detail(client: HttpClient, slug: str, posting_id: str) -> dict[str, Any] | None:
    try:
        data = client.get_json(f"{URL.format(slug=slug)}/{posting_id}")
    except SourceError:
        return None
    return data if isinstance(data, dict) else None


def _one(client: HttpClient, slug: str, max_jobs: int = 200) -> list[Job]:
    items = list_postings(client, slug, max_jobs)
    return [parse_posting(item, slug, _detail(client, slug, item["id"]) if i < DETAIL_CAP else None)
            for i, item in enumerate(items)]


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return fetch_boards(client, config, lambda c, slug: _one(c, slug, config.max_jobs))
