"""Greenhouse public job board API: boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true"""
from __future__ import annotations

from typing import Any

from job_sources.boards import company_from_slug, fetch_boards
from job_sources.http import HttpClient
from job_sources.models import Job
from job_sources.normalize import SourceConfig, make_job
from job_sources.text import html_to_text

NAME = "greenhouse"
URL = "https://boards-api.greenhouse.io/v1/boards/{slug}/jobs"


def parse(payload: Any, slug: str) -> list[Job]:
    items = payload.get("jobs", []) if isinstance(payload, dict) else []
    return [
        make_job(
            source=NAME,
            source_job_id=item.get("id"),
            company_name=item.get("company_name") or company_from_slug(slug),
            title=item.get("title"),
            description=html_to_text(item.get("content"), unescape_first=True),
            location=(item.get("location") or {}).get("name") or None,
            posted_at=item.get("first_published") or item.get("updated_at") or None,
            apply_url=item.get("absolute_url"),
            tags=[d.get("name", "") for d in item.get("departments") or [] if isinstance(d, dict)],
        )
        for item in items
        if isinstance(item, dict) and item.get("title")
    ]


def _one(client: HttpClient, slug: str) -> list[Job]:
    return parse(client.get_json(URL.format(slug=slug), {"content": "true"}), slug)


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return fetch_boards(client, config, _one)
