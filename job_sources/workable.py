"""Workable public job widget API (no auth): https://apply.workable.com/api/v1/widget/accounts/{slug}?details=true
Boards = account subdomains (prefs `workable_boards`). NOT live-verified: apply.workable.com is TLS-intercepted
on the dev network, so the fixture is hand-written from the documented widget shape
(`tests/fixtures/sources_p5/workable_*.handwritten.json`)."""
from __future__ import annotations

from typing import Any

from job_sources.boards import company_from_slug, fetch_boards
from job_sources.http import HttpClient
from job_sources.models import Job
from job_sources.normalize import SourceConfig, employment_from, make_job
from job_sources.text import html_to_text

NAME = "workable"
URL = "https://apply.workable.com/api/v1/widget/accounts/{slug}"


def _location(item: dict[str, Any]) -> str | None:
    locs = [loc for loc in item.get("locations") or [] if isinstance(loc, dict) and not loc.get("hidden")]
    first = locs[0] if locs else {}
    parts = [first.get("city") or item.get("city"), first.get("region") or item.get("state"),
             first.get("country") or item.get("country")]
    text = ", ".join(str(p).strip() for p in parts if p and str(p).strip())
    return text or None


def _remote(item: dict[str, Any]) -> str:
    workplace = str(item.get("workplace") or item.get("workplace_type") or "").lower().replace("-", "_")
    mapped = {"remote": "remote", "hybrid": "hybrid", "on_site": "onsite", "onsite": "onsite"}.get(workplace)
    return mapped or ("remote" if item.get("telecommuting") is True else "unknown")


def parse(payload: Any, slug: str) -> list[Job]:
    if not isinstance(payload, dict):
        return []
    company = payload.get("name") or company_from_slug(slug)
    return [
        make_job(
            source=NAME,
            source_job_id=item.get("shortcode") or item.get("id"),
            company_name=company,
            title=item.get("title"),
            description=html_to_text(item.get("description")),
            location=_location(item),
            remote_status=_remote(item),
            employment_type=employment_from(item.get("employment_type")),
            posted_at=item.get("published_on") or item.get("created_at") or None,
            apply_url=item.get("url") or item.get("shortlink") or item.get("application_url"),
            tags=[t for t in (item.get("department"), item.get("function")) if t],
        )
        for item in payload.get("jobs") or []
        if isinstance(item, dict) and item.get("title")
    ]


def _one(client: HttpClient, slug: str) -> list[Job]:
    return parse(client.get_json(URL.format(slug=slug), {"details": "true"}), slug)


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return fetch_boards(client, config, _one)
