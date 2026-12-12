"""SmartRecruiters public Posting API (no auth):
list   https://api.smartrecruiters.com/v1/companies/{id}/postings?limit=100&offset=N
detail https://api.smartrecruiters.com/v1/companies/{id}/postings/{postingId}  (jobAd.sections = description)
Live-verified 2026-12-11 with company id `BoschGroup`; re-checked 2026-12-12 (BoschGroup newest first,
Smart4Talent1, Lendingkart). Boards = company identifiers (prefs `smartrecruiters_boards`), optionally with API
filters: `BoschGroup?country=in&q=java` (see `parse_board`). Details are fetched for at most DETAIL_CAP RELEVANT
postings per board (config.keep); a failing detail keeps the posting without description. The API sends
`Access-Control-Allow-Origin: *` (list + detail, checked 2026-12-12), so the browser uses it too."""
from __future__ import annotations

import re
from typing import Any

from job_sources.boards import company_from_slug, fetch_boards
from job_sources.http import HttpClient, SourceError
from job_sources.models import Job
from job_sources.normalize import SourceConfig, employment_from, make_job
from job_sources.text import html_to_text

NAME = "smartrecruiters"
URL = "https://api.smartrecruiters.com/v1/companies/{slug}/postings"
PAGE = 100
DETAIL_CAP = 25
MAX_SCAN = 1000  # postings listed per board at most (10 pages); more left = truncated (no expiry for the source)
# Optional per-board API filters, `BoschGroup?country=in&q=java` (live-checked 2026-12-12 on BoschGroup: no filter
# 5059, country=in 657, q=java 82, both 50; city=Bangalore 16, region=Karnataka 97, locationType=REMOTE 75).
BOARD_FILTERS = ("q", "country", "region", "city", "locationType")
BOARD_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
FILTER_VALUE = re.compile(r"[A-Za-z0-9 .+#-]{1,60}")


def _location(loc: dict[str, Any]) -> str | None:
    full = loc.get("fullLocation") or ", ".join(str(loc.get(k) or "") for k in ("city", "region", "country"))
    parts = [p.strip() for p in str(full).split(",") if p.strip()]
    return ", ".join(parts) or None


def _remote(loc: dict[str, Any]) -> str:
    if loc.get("remote") is True:
        return "remote"
    return "hybrid" if loc.get("hybrid") is True else "unknown"


def _description(detail: dict[str, Any] | None) -> str:
    sections = ((detail or {}).get("jobAd") or {}).get("sections") or {}
    blocks = []
    for key in ("jobDescription", "qualifications", "additionalInformation", "companyDescription"):
        sec = sections.get(key) or {}
        text = html_to_text(sec.get("text"))
        if text:
            blocks.append(f"{sec.get('title') or key}\n{text}")
    return "\n\n".join(blocks)


def _label(item: dict[str, Any], key: str) -> str | None:
    value = item.get(key)
    return value.get("label") if isinstance(value, dict) else None


def parse_posting(item: dict[str, Any], slug: str, detail: dict[str, Any] | None = None) -> Job:
    loc = item.get("location") or {}
    company = (item.get("company") or {}).get("name") or company_from_slug(slug)
    apply_url = (detail or {}).get("applyUrl") or (detail or {}).get("postingUrl") \
        or f"https://jobs.smartrecruiters.com/{slug}/{item.get('id')}"
    return make_job(
        source=NAME,
        source_job_id=item.get("id"),
        company_name=company,
        title=item.get("name"),
        description=_description(detail),
        location=_location(loc),
        remote_status=_remote(loc),
        employment_type=employment_from(_label(item, "typeOfEmployment")),
        posted_at=item.get("releasedDate") or None,
        apply_url=apply_url,
        tags=[t for t in (_label(item, "function"), _label(item, "department"), _label(item, "experienceLevel")) if t],
    )


def parse_board(board: str) -> tuple[str, dict[str, str]]:
    """`<companyId>[?key=value&...]` -> (company id, API filters). Keys from BOARD_FILTERS only, each at most once;
    values = letters, digits, space . + # - (1-60 chars). Raises ValueError. Same rule as TS
    `parseSmartRecruitersBoard` (frontend/src/lib/prefs.ts)."""
    company, sep, query = board.strip().partition("?")
    if not BOARD_ID.fullmatch(company):
        raise ValueError(f"invalid SmartRecruiters company id {company!r}")
    filters: dict[str, str] = {}
    for pair in query.split("&") if sep else []:
        key, eq, value = pair.partition("=")
        if key not in BOARD_FILTERS or not eq or key in filters or not FILTER_VALUE.fullmatch(value):
            raise ValueError(f"invalid SmartRecruiters filter {pair!r} (allowed: {', '.join(BOARD_FILTERS)})")
        filters[key] = value
    return company, filters


def _page(client: HttpClient, company: str, filters: dict[str, str], offset: int) -> tuple[list[dict], bool]:
    """One list page -> (valid postings, is_last_page)."""
    page = client.get_json(URL.format(slug=company), {**filters, "limit": PAGE, "offset": offset})
    content = page.get("content") if isinstance(page, dict) else None
    if not isinstance(content, list):
        raise SourceError(f"unexpected SmartRecruiters payload for {company}")
    items = [c for c in content if isinstance(c, dict) and c.get("name") and c.get("id")]
    return items, len(content) < PAGE or offset + PAGE >= int(page.get("totalFound") or 0)  # short page = last


def _detail(client: HttpClient, slug: str, posting_id: str) -> dict[str, Any] | None:
    try:
        data = client.get_json(f"{URL.format(slug=slug)}/{posting_id}")
    except SourceError:
        return None
    return data if isinstance(data, dict) else None


def _one(client: HttpClient, board: str, config: SourceConfig) -> list[Job]:
    """Pages until the board ends, `config.max_jobs` RELEVANT postings were seen or MAX_SCAN postings were listed
    (the last two set config.truncated). Details only for the first DETAIL_CAP relevant postings; irrelevant ones
    are returned without description (they only re-verify stored rows)."""
    try:
        company, filters = parse_board(board)
    except ValueError as exc:
        raise SourceError(str(exc)) from exc
    jobs: list[Job] = []
    relevant = offset = 0
    while True:
        items, last = _page(client, company, filters, offset)
        for item in items:
            job = parse_posting(item, company)
            if config.relevant(job):
                if relevant >= config.max_jobs:
                    config.truncated = True
                    continue
                detail = _detail(client, company, item["id"]) if relevant < DETAIL_CAP else None
                job = parse_posting(item, company, detail) if detail else job
                relevant += 1
            jobs.append(job)
        offset += PAGE
        if last:
            return jobs
        if relevant >= config.max_jobs or offset >= MAX_SCAN:
            config.truncated = True
            return jobs


def fetch(client: HttpClient, config: SourceConfig) -> list[Job]:
    return fetch_boards(client, config, lambda c, board: _one(c, board, config))
