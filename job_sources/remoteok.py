"""Remote OK public API (https://remoteok.com/api). Terms: link back to Remote OK as the source."""
from __future__ import annotations

from typing import Any

from job_sources.http import HttpClient
from job_sources.models import Job
from job_sources.normalize import SourceConfig, make_job, positive
from job_sources.text import html_to_text

NAME = "remoteok"
URL = "https://remoteok.com/api"


def parse(payload: Any) -> list[Job]:
    jobs: list[Job] = []
    for item in payload if isinstance(payload, list) else []:
        if not isinstance(item, dict) or not item.get("position"):
            continue  # element 0 is the legal notice
        smin, smax = positive(item.get("salary_min")), positive(item.get("salary_max"))
        jobs.append(make_job(
            source=NAME,
            source_job_id=item.get("id"),
            company_name=item.get("company"),
            title=item.get("position"),
            description=html_to_text(item.get("description")),
            salary_min=smin,
            salary_max=smax,
            salary_currency="USD" if (smin or smax) else None,
            location=item.get("location") or None,
            remote_status="remote",
            posted_at=item.get("date") or None,
            apply_url=item.get("apply_url") or item.get("url"),
            tags=item.get("tags") or [],
        ))
    return jobs


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return parse(client.get_json(URL))[: config.max_jobs]
