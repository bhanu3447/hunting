"""Arbeitnow public job board API (first page, ~300 newest jobs)."""
from __future__ import annotations

from typing import Any

from job_sources.http import HttpClient
from job_sources.models import Job
from job_sources.normalize import SourceConfig, employment_from, from_unix, make_job
from job_sources.text import html_to_text

NAME = "arbeitnow"
URL = "https://www.arbeitnow.com/api/job-board-api"


def parse(payload: Any) -> list[Job]:
    items = payload.get("data", []) if isinstance(payload, dict) else []
    return [
        make_job(
            source=NAME,
            source_job_id=item.get("slug"),
            company_name=item.get("company_name"),
            title=item.get("title"),
            description=html_to_text(item.get("description")),
            location=item.get("location") or None,
            remote_status="remote" if item.get("remote") is True else "unknown",
            employment_type=employment_from(" ".join(item.get("job_types") or [])),
            posted_at=from_unix(item.get("created_at")),
            apply_url=item.get("url"),
            tags=item.get("tags") or [],
        )
        for item in items
        if isinstance(item, dict) and item.get("title")
    ]


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return parse(client.get_json(URL))[: config.max_jobs]
