"""Ashby public posting API: api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true"""
from __future__ import annotations

from typing import Any

from job_sources.boards import company_from_slug, fetch_boards
from job_sources.http import HttpClient
from job_sources.models import Job
from job_sources.normalize import SourceConfig, employment_from, make_job, positive
from job_sources.text import html_to_text

NAME = "ashby"
URL = "https://api.ashbyhq.com/posting-api/job-board/{slug}"
_WORKPLACE = {"remote": "remote", "hybrid": "hybrid", "onsite": "onsite"}


def _salary(item: dict[str, Any]) -> dict[str, Any]:
    comp = item.get("compensation") or {}
    for c in comp.get("summaryComponents") or []:
        if isinstance(c, dict) and c.get("compensationType") == "Salary":
            return {"salary_min": positive(c.get("minValue")), "salary_max": positive(c.get("maxValue")),
                    "salary_currency": c.get("currencyCode") or None}
    return {}


def _remote(item: dict[str, Any]) -> str:
    wp = _WORKPLACE.get(str(item.get("workplaceType") or "").lower().replace("-", ""))
    return wp or ("remote" if item.get("isRemote") is True else "unknown")


def parse(payload: Any, slug: str) -> list[Job]:
    items = payload.get("jobs", []) if isinstance(payload, dict) else []
    return [
        make_job(
            source=NAME,
            source_job_id=item.get("id"),
            company_name=company_from_slug(slug),
            title=item.get("title"),
            description=item.get("descriptionPlain") or html_to_text(item.get("descriptionHtml")),
            location=item.get("location") or None,
            remote_status=_remote(item),
            employment_type=employment_from(item.get("employmentType")),
            posted_at=item.get("publishedAt") or None,
            apply_url=item.get("jobUrl") or item.get("applyUrl"),
            tags=[t for t in (item.get("department"), item.get("team")) if t],
            **_salary(item),
        )
        for item in items
        if isinstance(item, dict) and item.get("title") and item.get("isListed", True) is not False
    ]


def _one(client: HttpClient, slug: str) -> list[Job]:
    return parse(client.get_json(URL.format(slug=slug), {"includeCompensation": "true"}), slug)


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return fetch_boards(client, config, _one)
