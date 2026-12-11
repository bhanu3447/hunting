"""Application package + approval workflow (brief §11, §12; migration 0003).

* ``build_package`` assembles what the user needs to apply: candidate info, screening answers (never
  guessed, sensitive ones always unanswered), apply link, detected ATS and a checklist. It needs an
  approved, validated resume version and refuses a job that already has a submitted application.
* ``fetch_questions`` reads Greenhouse's public questions for a job (other ATSs → None).
* ``transition`` returns the PATCH for a status change and enforces: approval only by the user;
  ``application_submitted`` only with confirmation text or a user-confirmed date (DB constraint
  ``submitted_needs_confirmation``).
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime
from urllib.parse import parse_qs, urlparse

from applications.answers import answer_for, answers_index
from job_sources.normalize import norm, norm_company

STATUSES = (
    "discovered", "shortlisted", "saved", "resume_generated", "awaiting_approval", "ready_to_apply",
    "application_submitted", "recruiter_contacted", "screening_scheduled", "technical_interview",
    "managerial_interview", "hr_interview", "on_hold", "rejected", "offer_received", "offer_accepted",
    "withdrawn", "expired",
)
# Statuses that mean the application already went out.
SUBMITTED_STATUSES = frozenset(STATUSES[STATUSES.index("application_submitted"):]) - {"withdrawn", "expired"}
SUBMITTED_VIA = ("manual", "prefill_assisted")

CHECKLIST = (
    ("approve_resume", "Approve the tailored resume version"),
    ("review_answers", "Review screening answers and fill the unanswered ones yourself"),
    ("open_link", "Open the official application link"),
    ("attach_pdf", "Attach the approved resume PDF"),
    ("submit_yourself", "Review the form and submit it yourself"),
    ("record_confirmation", "Record the confirmation number/message or the submission date"),
)

# Asked when the ATS gives no question list: common screening questions to review up front.
DEFAULT_QUESTIONS = (
    "What is your notice period?",
    "Total years of experience",
    "Are you authorized to work in India?",
    "Are you willing to relocate?",
    "Are you comfortable working remotely?",
    "LinkedIn profile URL",
    "GitHub profile URL",
    "What is your current CTC?",
    "What is your expected CTC?",
    "When is your earliest start date?",
)

GREENHOUSE_API = "https://boards-api.greenhouse.io/v1/boards/{slug}/jobs/{job_id}?questions=true"


class PrepareError(ValueError):
    pass


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


# ------------------------------------------------------------------ ATS detection


def detect_ats(url: str | None) -> str:
    """greenhouse | lever | ashby | other, from the apply URL host (or a Greenhouse ``gh_jid``)."""
    parsed = urlparse(url or "")
    host = (parsed.hostname or "").lower()
    if host == "greenhouse.io" or host.endswith(".greenhouse.io") or "gh_jid" in parse_qs(parsed.query):
        return "greenhouse"
    if host == "lever.co" or host.endswith(".lever.co"):
        return "lever"
    if host == "ashbyhq.com" or host.endswith(".ashbyhq.com"):
        return "ashby"
    return "other"


def greenhouse_ids(job: dict) -> tuple[str, str] | None:
    """(board slug, job id) for a Greenhouse job, from its URL (``/<slug>/jobs/<id>`` or embed
    ``?for=<slug>&token=<id>``) with ``source_job_id`` as the id fallback."""
    url = job.get("apply_url") or job.get("job_url") or ""
    parsed = urlparse(url)
    if detect_ats(url) != "greenhouse" or not (parsed.hostname or "").endswith("greenhouse.io"):
        return None
    m = re.match(r"^/([^/]+)/jobs/(\d+)", parsed.path)
    if m:
        return m.group(1), m.group(2)
    q = parse_qs(parsed.query)
    if q.get("for") and (q.get("token") or job.get("source_job_id")):
        return q["for"][0], (q.get("token") or [str(job.get("source_job_id"))])[0]
    return None


# ------------------------------------------------------------------ questions


def _field_info(fields) -> list[dict]:
    return [{"name": f.get("name"), "type": f.get("type")} for f in fields or [] if isinstance(f, dict)]


def _question(label, required=False, fields=None, group="custom") -> dict | None:
    text = " ".join(str(label or "").split())
    if not text:
        return None
    return {"label": text, "required": bool(required), "group": group, "fields": _field_info(fields)}


def parse_greenhouse_questions(payload: dict) -> list[dict]:
    """``questions`` + ``location_questions`` + ``compliance`` + ``demographic_questions`` →
    ``[{label, required, group, fields}]`` (identity/resume fields included; answering decides later)."""
    out: list[dict | None] = []
    for q in payload.get("questions") or []:
        out.append(_question(q.get("label"), q.get("required"), q.get("fields")))
    for q in payload.get("location_questions") or []:
        out.append(_question(q.get("label"), q.get("required"), q.get("fields"), "location"))
    for block in payload.get("compliance") or []:
        for q in (block or {}).get("questions") or []:
            out.append(_question(q.get("label"), q.get("required"), q.get("fields"), "compliance"))
    demo = payload.get("demographic_questions") or {}
    for q in demo.get("questions") or [] if isinstance(demo, dict) else []:
        out.append(_question(q.get("label"), q.get("required"), None, "demographic"))
    return [q for q in out if q]


def fetch_questions(job: dict, client) -> list[dict] | None:
    """Greenhouse public application questions; None for other ATSs or when the API fails.
    ``client`` is an ``httpx.Client`` (tests pass one with ``MockTransport``)."""
    ids = greenhouse_ids(job)
    if not ids:
        return None
    try:
        resp = client.get(GREENHOUSE_API.format(slug=ids[0], job_id=ids[1]))
        if resp.status_code != 200:
            return None
        return parse_greenhouse_questions(resp.json())
    except Exception:  # network / JSON errors: fall back to the default question list
        return None


# Greenhouse identity fields are filled from ``candidate``; they are not screening questions.
_IDENTITY = re.compile(r"^(first name|last name|preferred (first )?name|e-?mail|phone|resume/?cv|resume|cv|"
                       r"cover letter)\b", re.I)


def _question_texts(questions) -> list[str]:
    if questions is None:
        return list(DEFAULT_QUESTIONS)
    texts = [q.get("label") if isinstance(q, dict) else q for q in questions]
    return [t for t in texts if t and not _IDENTITY.match(t.strip())]


# ------------------------------------------------------------------ package


def require_approved(version: dict | None) -> dict:
    if not version:
        raise PrepareError("an approved resume version is required")
    if version.get("status") != "approved":
        raise PrepareError("resume version is not approved: approve it first")
    if not (version.get("validation") or {}).get("ok"):
        raise PrepareError("resume version failed validation: it cannot be used")
    return version


def is_submitted(app: dict) -> bool:
    return (app.get("status") in SUBMITTED_STATUSES or bool(app.get("submitted_confirmed_at"))
            or bool(app.get("applied_at")))


def _company_title(app: dict) -> tuple[str, str]:
    return (norm_company(app.get("company_name") or app.get("company")),
            norm(app.get("job_title") or app.get("title")))


def _same_job(a: dict, b: dict) -> bool:
    if a.get("job_id") and b.get("job_id"):
        return a["job_id"] == b["job_id"]
    url_a, url_b = a.get("job_url"), b.get("job_url")
    if url_a and url_a == url_b:
        return True
    # hand-imported rows (no job_id / same URL): same normalised company + title is the same job
    (company_a, title_a), (company_b, title_b) = _company_title(a), _company_title(b)
    return bool(company_a and title_a) and (company_a, title_a) == (company_b, title_b)


def check_duplicate(application: dict, others: list[dict] | None) -> None:
    """Refuse when another application for the same job (same job_id, same URL, or same normalised
    company + title) was already submitted."""
    for other in others or []:
        if other.get("id") != application.get("id") and _same_job(application, other) and is_submitted(other):
            raise PrepareError(f"duplicate: application {other.get('id')} for this job is already submitted")


def candidate_info(profile: dict | None, version: dict) -> dict:
    p = profile or {}
    content = version.get("content") or {}
    contact = content.get("contact") or {}
    links = [str(u) for u in contact.get("links") or []]

    def link(needle: str) -> str | None:
        return p.get(f"{needle}_url") or next((u for u in links if needle in u.lower()), None)

    return {
        "full_name": p.get("full_name") or content.get("name"),
        "email": p.get("email") or contact.get("email"),
        "phone": p.get("phone") or contact.get("phone"),
        "location": p.get("location") or contact.get("location"),
        "headline": p.get("headline") or content.get("headline"),
        "years_experience": p.get("years_experience"),
        "notice_period_days": p.get("notice_period_days"),
        "linkedin_url": link("linkedin"),
        "github_url": link("github"),
    }


def build_package(application: dict, job: dict | None, profile: dict | None, approved_version: dict | None,
                  answers: list[dict] | dict | None, questions=None, others: list[dict] | None = None) -> dict:
    """Package JSON for ``applications.package`` (shape: migration 0003 comment)."""
    version = require_approved(approved_version)
    job = job or {}
    if version.get("job_id") and job.get("id") and version["job_id"] != job["id"]:
        raise PrepareError("approved resume version belongs to a different job")
    check_duplicate(application, others)
    if is_submitted(application):
        raise PrepareError("this application is already submitted")

    by_key = answers if isinstance(answers, dict) else answers_index(answers)
    candidate = candidate_info(profile, version)
    facts = {**(profile or {}), "linkedin_url": candidate["linkedin_url"], "github_url": candidate["github_url"]}
    answered = [answer_for(q, by_key, facts) for q in _question_texts(questions)]
    apply_url = job.get("apply_url") or application.get("job_url")
    return {
        "application_id": application.get("id"),
        "job": {"id": job.get("id") or application.get("job_id"),
                "title": job.get("title") or application.get("job_title"),
                "company": job.get("company_name") or application.get("company_name")},
        "candidate": candidate,
        "answers": [{k: a[k] for k in ("question", "key", "answer", "source", "sensitive")} for a in answered],
        "unanswered": [a["question"] for a in answered if a["answer"] is None],
        "apply_url": apply_url,
        "ats": detect_ats(apply_url),
        "resume_version_id": version.get("id"),
        "resume_pdf_path": version.get("pdf_path"),
        "cover_letter": version.get("cover_letter"),
        "questions_source": "greenhouse" if questions is not None else "default",
        "checklist": [{"id": cid, "item": text, "done": cid == "approve_resume"} for cid, text in CHECKLIST],
        "prepared_at": utc_now(),
    }


# ------------------------------------------------------------------ transitions


def _as_date(value) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value).strip())
    except ValueError as exc:
        raise PrepareError(f"invalid date {value!r} (use YYYY-MM-DD)") from exc


def _submitted_patch(application: dict, confirmation, confirmed_date, submitted_via: str) -> dict:
    text = (confirmation or "").strip()
    when = _as_date(confirmed_date)
    if not text and when is None:
        raise PrepareError("application_submitted needs a confirmation message/number or a user-confirmed date")
    if submitted_via not in SUBMITTED_VIA:
        raise PrepareError(f"submitted_via must be one of {SUBMITTED_VIA}")
    if submitted_via == "prefill_assisted" and application.get("approval_status") != "approved":
        raise PrepareError("prefill-assisted submission needs an approved package")
    confirmed_at = (datetime(when.year, when.month, when.day, tzinfo=UTC).isoformat() if when and not text
                    else utc_now())
    return {"submitted_via": submitted_via, "submitted_confirmed_at": confirmed_at,
            "applied_at": (when or datetime.now(UTC).date()).isoformat(),
            **({"confirmation": text} if text else {})}


def transition(application: dict, to_status: str, confirmation: str | None = None, confirmed_date=None, *,
               actor: str = "user", submitted_via: str = "manual") -> dict:
    """PATCH body for moving ``application`` to ``to_status``. Raises ``PrepareError`` when not allowed."""
    if to_status not in STATUSES:
        raise PrepareError(f"unknown status {to_status!r}")
    if actor not in ("user", "automation"):
        raise PrepareError(f"unknown actor {actor!r}")
    patch: dict = {"status": to_status}
    if to_status == "awaiting_approval":
        if not application.get("package"):
            raise PrepareError("build the application package before asking for approval")
        patch["approval_status"] = "awaiting"
    elif to_status == "ready_to_apply":
        if actor != "user":
            raise PrepareError("only the user can approve an application")
        if not application.get("package") or not application.get("resume_version_id"):
            raise PrepareError("approval needs a package and an approved resume version")
        patch.update(approval_status="approved", approved_at=utc_now())
    elif to_status == "application_submitted":
        if actor != "user":
            raise PrepareError("only the user can confirm a submission")
        patch.update(_submitted_patch(application, confirmation, confirmed_date, submitted_via))
    return patch


def satisfies_constraint(row: dict) -> bool:
    """Mirror of DB ``submitted_needs_confirmation``."""
    return (row.get("status") != "application_submitted" or row.get("submitted_confirmed_at") is not None
            or row.get("applied_at") is not None)
