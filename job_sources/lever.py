"""Lever public postings API: api.lever.co/v0/postings/{slug}?mode=json"""
from __future__ import annotations

from typing import Any

from job_sources.boards import company_from_slug, fetch_boards
from job_sources.http import HttpClient
from job_sources.models import Job
from job_sources.normalize import SourceConfig, employment_from, from_unix, make_job, positive
from job_sources.text import html_to_text

NAME = "lever"
URL = "https://api.lever.co/v0/postings/{slug}"
_WORKPLACE = {"remote": "remote", "hybrid": "hybrid", "onsite": "onsite", "on-site": "onsite"}


def _description(item: dict[str, Any]) -> str:
    parts = [item.get("descriptionPlain") or html_to_text(item.get("description"))]
    for block in item.get("lists") or []:
        if isinstance(block, dict):
            parts.append(f"{block.get('text', '')}\n{html_to_text(block.get('content'))}")
    parts.append(item.get("additionalPlain") or html_to_text(item.get("additional")))
    return "\n\n".join(p.strip() for p in parts if p and p.strip())


def parse(payload: Any, slug: str) -> list[Job]:
    jobs: list[Job] = []
    for item in payload if isinstance(payload, list) else []:
        if not isinstance(item, dict) or not item.get("text"):
            continue
        cats = item.get("categories") or {}
        salary = item.get("salaryRange") or {}
        created = item.get("createdAt")
        jobs.append(make_job(
            source=NAME,
            source_job_id=item.get("id"),
            company_name=company_from_slug(slug),
            title=item.get("text"),
            description=_description(item),
            location=cats.get("location") or None,
            remote_status=_WORKPLACE.get(str(item.get("workplaceType", "")).lower(), "unknown"),
            employment_type=employment_from(cats.get("commitment")),
            salary_min=positive(salary.get("min")),
            salary_max=positive(salary.get("max")),
            salary_currency=salary.get("currency") or None,
            posted_at=from_unix(created / 1000) if isinstance(created, (int, float)) else None,
            apply_url=item.get("hostedUrl") or item.get("applyUrl"),
            tags=[t for t in (cats.get("team"), cats.get("department")) if t],
        ))
    return jobs


def _one(client: HttpClient, slug: str) -> list[Job]:
    return parse(client.get_json(URL.format(slug=slug), {"mode": "json"}), slug)


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return fetch_boards(client, config, _one)
