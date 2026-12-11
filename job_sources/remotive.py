"""Remotive public API (software-dev category)."""
from __future__ import annotations

from typing import Any

from job_sources.http import HttpClient
from job_sources.models import Job
from job_sources.normalize import SourceConfig, employment_from, make_job
from job_sources.text import html_to_text

NAME = "remotive"
URL = "https://remotive.com/api/remote-jobs"
PARAMS = {"category": "software-dev"}


def parse(payload: Any) -> list[Job]:
    items = payload.get("jobs", []) if isinstance(payload, dict) else []
    return [
        make_job(
            source=NAME,
            source_job_id=item.get("id"),
            company_name=item.get("company_name"),
            title=item.get("title"),
            description=html_to_text(item.get("description")),
            location=item.get("candidate_required_location") or None,
            remote_status="remote",
            employment_type=employment_from(item.get("job_type")),
            posted_at=item.get("publication_date") or None,
            apply_url=item.get("url"),
            tags=item.get("tags") or [],
        )
        for item in items
        if isinstance(item, dict) and item.get("title")
    ]


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return parse(client.get_json(URL, PARAMS))[: config.max_jobs]
