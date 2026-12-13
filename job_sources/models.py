"""Job models. Field names = columns of the `jobs` table (supabase/migrations/0001_phase1.sql)."""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

RemoteStatus = Literal["remote", "hybrid", "onsite", "unknown"]
IndiaEligibility = Literal["eligible", "ineligible", "unknown"]


class RawJob(BaseModel):
    """What an adapter extracts from one posting, before the dedup key is computed."""

    model_config = ConfigDict(extra="forbid")

    source: str
    source_job_id: str | None = None
    company_name: str
    company_website: str | None = None
    title: str
    description: str | None = None
    required_skills: list[str] = Field(default_factory=list)
    min_experience: float | None = None
    max_experience: float | None = None
    salary_min: float | None = None
    salary_max: float | None = None
    salary_currency: str | None = None
    location: str | None = None
    remote_status: RemoteStatus = "unknown"
    india_eligibility: IndiaEligibility = "unknown"
    employment_type: str = "unknown"
    payroll_type: str = "unknown"
    posted_at: datetime | None = None
    apply_url: str | None = None
    tags: list[str] = Field(default_factory=list)
    is_expired: bool = False

    @field_validator("posted_at")
    @classmethod
    def _utc_if_naive(cls, v: datetime | None) -> datetime | None:
        # Remotive sends publication_date without an offset (UTC); keep every source timezone-aware.
        return v.replace(tzinfo=UTC) if v is not None and v.tzinfo is None else v


class Job(RawJob):
    dedup_key: str

    @classmethod
    def from_raw(cls, raw: RawJob) -> Job:
        from job_sources.normalize import dedup_key

        return cls(**raw.model_dump(), dedup_key=dedup_key(raw.company_name, raw.title, raw.location))

    def as_dict(self) -> dict[str, Any]:
        """Plain JSON-able dict with jobs-table field names (input for matching.engine)."""
        return self.model_dump(mode="json")

    def to_row(self, user_id: str) -> dict[str, Any]:
        return {**self.as_dict(), "user_id": user_id}
