"""We Work Remotely RSS (back-end programming category).
Live feed 2026-12-12: `<region>` was "Anywhere in the World" on every item; the real hiring restriction is in
`<country>` ("<flag> Mexico", "<flag> Canada, <flag> Poland, and <flag> United Kingdom of ...", empty = none).
A listed country set becomes the location; India-eligibility follows it (India listed -> eligible,
else ineligible)."""
from __future__ import annotations

import re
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


_FLAG = re.compile("[\U0001F1E6-\U0001F1FF]{2}")
_ANYWHERE = ("anywhere", "worldwide")


def countries(value: str) -> list[str]:
    """Country names from `<country>`: split on flag emoji when present (names may contain "and"), else on
    commas; "Anywhere"/"Worldwide" or empty -> []."""
    parts = _FLAG.split(value) if _FLAG.search(value) else value.split(",")
    names = [re.sub(r"^(?:[,\s]|and\b)+|(?:[,\s]|\band)+$", "", p) for p in parts]
    names = [n for n in names if n]
    return [] if any(n.lower().startswith(_ANYWHERE) for n in names) else names


def _restriction(item: ET.Element) -> tuple[str | None, str]:
    """(location, india_eligibility) from `<country>`, falling back to `<region>` + location hints."""
    names = countries(_text(item, "country"))
    if not names:
        return _text(item, "region") or None, "unknown"
    india = any(n.lower() == "india" for n in names)
    return ", ".join(names), "eligible" if india else "ineligible"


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
        location, india = _restriction(item)
        jobs.append(make_job(
            source=NAME,
            source_job_id=_text(item, "guid") or _text(item, "link"),
            company_name=company,
            title=title,
            description=html_to_text(_text(item, "description")),
            location=location,
            remote_status="remote",
            india_eligibility=india,
            employment_type=employment_from(_text(item, "type")),
            posted_at=_date(_text(item, "pubDate")),
            apply_url=_text(item, "link") or None,
            tags=[t for t in [_text(item, "category"), *skills] if t],
        ))
    return jobs


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return parse(client.get_text(URL))[: config.max_jobs]
