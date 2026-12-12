"""Shared loop for per-company ATS boards (Greenhouse/Lever/Ashby/SmartRecruiters/Workable): one failing board does not
sink the others; the source fails only when every board failed."""
from __future__ import annotations

from collections.abc import Callable

from job_sources.http import HttpClient, SourceError
from job_sources.models import Job
from job_sources.normalize import SourceConfig, cap


def company_from_slug(slug: str) -> str:
    return slug.replace("-", " ").replace("_", " ").strip().title() or slug


def fetch_boards(
    client: HttpClient, config: SourceConfig, fetch_one: Callable[[HttpClient, str], list[Job]]
) -> list[Job]:
    jobs: list[Job] = []
    failed = 0
    for slug in config.boards:
        try:
            jobs.extend(fetch_one(client, slug))
        except SourceError as exc:
            failed += 1
            config.errors.append(f"{slug}: {exc}")
    if config.boards and failed == len(config.boards):
        raise SourceError(f"all {failed} boards failed")
    return cap(jobs, config)
