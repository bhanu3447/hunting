"""Normalization helpers shared by all adapters: dedup key, employment mapping, location hints."""
from __future__ import annotations

import hashlib
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from job_sources.models import Job, RawJob
from matching.engine import any_hit, load_rules

MAX_DESCRIPTION = 20000
_LEGAL_SUFFIXES = {"inc", "ltd", "llc", "gmbh", "pvt", "private", "limited", "corp", "corporation", "co",
                   "plc", "ag", "bv", "sa", "llp"}
# Ingestion-only location hints (not part of the §4 parity spec, which reads only title/description/tags).
_LOCATION_ELIGIBLE = ["india", "apac", "asia", "worldwide", "anywhere", "global"]
# "<somewhere> only" (live Remote OK 2026-12-12: "Canada Only") restricts the job to that place.
_ONLY_PLACE = re.compile(r"\bonly\b", re.IGNORECASE)
# Title says the remote job is limited to a non-India region, e.g. "Senior Engineer (Java)- US Remote" or
# "Backend Engineer | US | Remote" (live We Work Remotely 2026-12-12, region "Anywhere in the World").
_REGION = r"(?:US|USA|U\.S\.|(?i:united states|canada|uk|europe|eu|emea|latam|americas))"
_TITLE_REGION_REMOTE = re.compile(rf"\b{_REGION}\s*[-\u2013|/,()]*\s*(?i:remote)\b"
                                  rf"|\b(?i:remote)\s*[-\u2013|/,():]*\s*{_REGION}\b")


@dataclass
class SourceConfig:
    """Per-run settings for one adapter. `boards` = board slugs (Greenhouse/Lever/Ashby/SmartRecruiters/Workable).
    `keep` = relevance test (pipeline prefilter; None = every job counts). `max_jobs` is a safety limit on RELEVANT
    jobs only (see `cap`). Adapters append non-fatal per-board errors to `errors` and set `truncated` when they did
    not return the whole listing (relevant cap hit or pages left unread): expiry must then skip that source."""

    boards: list[str] = field(default_factory=list)
    max_jobs: int = 200
    errors: list[str] = field(default_factory=list)
    keep: Callable[[Job], bool] | None = None
    truncated: bool = False

    def relevant(self, job: Job) -> bool:
        return self.keep is None or self.keep(job)


def cap(jobs: list[Job], config: SourceConfig) -> list[Job]:
    """Prefilter BEFORE the cap (2026-12-12): jobs failing `config.keep` are returned as well (they still prove the
    listing is live, so their stored rows get re-verified) but never count toward `max_jobs`; relevant jobs past
    `max_jobs` are dropped (input order kept) and `config.truncated` is set."""
    out: list[Job] = []
    seen = 0
    for job in jobs:
        if config.relevant(job):
            seen += 1
            if seen > config.max_jobs:
                config.truncated = True
                continue
        out.append(job)
    return out


def norm(value: str | None) -> str:
    """NFKC, lowercase, every run of non-letter/non-digit chars (incl. '_') -> one space, trimmed."""
    text = unicodedata.normalize("NFKC", value or "").lower()
    return " ".join(re.sub(r"[\W_]+", " ", text).split())


def norm_company(value: str | None) -> str:
    tokens = norm(value).split()
    while len(tokens) > 1 and tokens[-1] in _LEGAL_SUFFIXES:
        tokens.pop()
    return " ".join(tokens)


def dedup_key(company: str | None, title: str | None, location: str | None) -> str:
    """sha256 hex of norm_company(company)|norm(title)|norm(location)."""
    raw = f"{norm_company(company)}|{norm(title)}|{norm(location)}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def employment_from(label: str | None) -> str:
    """Map a source label ('Full-time', 'FullTime', 'full_time', 'Intern') to an employment_keywords key."""
    if not label:
        return "unknown"
    text = re.sub(r"([a-z])([A-Z])", r"\1-\2", label).replace("_", " ").lower()
    for key, aliases in load_rules()["employment_keywords"].items():
        if any_hit(text, aliases):
            return key
    return "unknown"


def _eligibility_hint(loc: str, title: str, rules: dict) -> str | None:
    """ineligible: location names a non-India place as the only one, or the title limits the remote job to a
    non-India region; eligible: location names India/APAC/anywhere. None = no hint."""
    india_ok = any_hit(loc, _LOCATION_ELIGIBLE)
    if any_hit(loc, rules["india_ineligible_keywords"]) or (_ONLY_PLACE.search(loc) and not india_ok):
        return "ineligible"
    if _TITLE_REGION_REMOTE.search(title or "") and not any_hit((title or "").lower(), _LOCATION_ELIGIBLE):
        return "ineligible"
    return "eligible" if india_ok else None


def apply_location_hints(raw: RawJob) -> RawJob:
    """Fill remote_status / india_eligibility from the location string (and a region-limited title) when
    still unknown."""
    loc = (raw.location or "").lower()
    rules = load_rules()
    update: dict[str, Any] = {}
    if raw.india_eligibility == "unknown":
        eligibility = _eligibility_hint(loc, raw.title, rules)
        if eligibility:
            update["india_eligibility"] = eligibility
    if raw.remote_status == "unknown":
        for status in ("onsite", "hybrid", "remote"):
            key = f"{status}_keywords"
            if any_hit(loc, rules[key]):
                update["remote_status"] = status
                break
    return raw.model_copy(update=update) if update else raw


def make_job(**fields: Any) -> Job:
    """Build a validated Job: trims text, caps description, applies location hints, computes dedup_key."""
    fields["company_name"] = (fields.get("company_name") or "").strip() or "Unknown company"
    fields["title"] = (fields.get("title") or "").strip() or "Untitled role"
    if fields.get("description"):
        fields["description"] = fields["description"][:MAX_DESCRIPTION]
    fields["tags"] = [str(t).strip() for t in fields.get("tags") or [] if str(t).strip()]
    for key in ("source_job_id",):
        if fields.get(key) is not None:
            fields[key] = str(fields[key])
    return Job.from_raw(apply_location_hints(RawJob(**fields)))


def from_unix(seconds: Any) -> datetime | None:
    try:
        return datetime.fromtimestamp(float(seconds), tz=UTC)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def positive(value: Any) -> float | None:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if num > 0 else None
