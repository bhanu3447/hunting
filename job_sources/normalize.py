"""Normalization helpers shared by all adapters: dedup key, employment mapping, location hints."""
from __future__ import annotations

import hashlib
import re
import unicodedata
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


@dataclass
class SourceConfig:
    """Per-run settings for one adapter. `boards` = slugs for Greenhouse/Lever/Ashby.
    Adapters append non-fatal per-board errors to `errors`."""

    boards: list[str] = field(default_factory=list)
    max_jobs: int = 200
    errors: list[str] = field(default_factory=list)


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


def apply_location_hints(raw: RawJob) -> RawJob:
    """Fill remote_status / india_eligibility from the location string when still unknown."""
    loc = (raw.location or "").lower()
    if not loc:
        return raw
    rules = load_rules()
    update: dict[str, Any] = {}
    if raw.india_eligibility == "unknown":
        if any_hit(loc, rules["india_ineligible_keywords"]):
            update["india_eligibility"] = "ineligible"
        elif any_hit(loc, _LOCATION_ELIGIBLE):
            update["india_eligibility"] = "eligible"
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
