"""We Work Remotely RSS (back-end programming category)."""
from __future__ import annotations

import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

from job_sources.http import HttpClient, SourceError
from job_sources.models import Job
from job_sources.normalize import SourceConfig, employment_from, make_job
from job_sources.text import html_to_text

NAME = "weworkremotely"
URL = "https://weworkremotely.com/categories/remote-back-end-programming-jobs.rss"


def _text(item: ET.Element, tag: str) -> str:
    el = item.find(tag)
    return (el.text or "").strip() if el is not None else ""


def _date(value: str):
    try:
        return parsedate_to_datetime(value) if value else None
    except (TypeError, ValueError):
        return None


def parse(xml_text: str) -> list[Job]:
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError as exc:
        raise SourceError(f"invalid RSS: {exc}") from exc
    jobs: list[Job] = []
    for item in root.iter("item"):
        raw_title = _text(item, "title")
        company, sep, title = raw_title.partition(": ")
        if not sep:
            company, title = "", raw_title
        skills = [s.strip() for s in _text(item, "skills").split(",") if s.strip()]
        jobs.append(make_job(
            source=NAME,
            source_job_id=_text(item, "guid") or _text(item, "link"),
            company_name=company,
            title=title,
            description=html_to_text(_text(item, "description")),
            location=_text(item, "region") or None,
            remote_status="remote",
            employment_type=employment_from(_text(item, "type")),
            posted_at=_date(_text(item, "pubDate")),
            apply_url=_text(item, "link") or None,
            tags=[t for t in [_text(item, "category"), *skills] if t],
        ))
    return jobs


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return parse(client.get_text(URL))[: config.max_jobs]
