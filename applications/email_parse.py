"""Recruiter / ATS email parsing + rule-based classification (stdlib only).

Email content is UNTRUSTED: it is only parsed as data (never executed, never sent to AI as instructions),
stored as a short masked excerpt, and only *suggests* an application status (the user applies it).

- ``parse_eml(bytes)`` / ``parse_text(str)`` -> ``{message_id, received_at, from_domain, subject, body_text}``
- ``classify(msg)`` -> ``(classification, confidence)``; classes = email_events.classification
- ``match_application(msg, applications)`` -> application id or None
- ``suggested_status(classification)`` -> applications.status or None
- ``excerpt(text)`` -> <= 500 chars, e-mail addresses and phone numbers masked
"""
from __future__ import annotations

import hashlib
import re
from datetime import UTC, datetime
from difflib import SequenceMatcher
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import parseaddr, parsedate_to_datetime
from typing import Any

from job_sources.normalize import norm, norm_company
from job_sources.text import html_to_text

MAX_EML_BYTES = 5 * 1024 * 1024
MAX_BODY_CHARS = 50_000
EXCERPT_CHARS = 500
CLASSES = ("application_confirmation", "rejection", "interview_invite", "recruiter_outreach", "offer", "other")
# Tie-break order when two classes score the same (most decisive first).
_PRIORITY = ("offer", "rejection", "interview_invite", "application_confirmation", "recruiter_outreach")

_R = re.compile
_PATTERNS: dict[str, list[tuple[re.Pattern[str], int]]] = {
    "offer": [
        (_R(r"pleased to (?:extend|offer|make)\b"), 3), (_R(r"\boffer letter\b"), 3),
        (_R(r"\boffer of employment\b"), 3), (_R(r"\bextend (?:you )?(?:an|the|a formal) offer\b"), 3),
        (_R(r"\bjob offer\b"), 2), (_R(r"\b(?:joining date|date of joining)\b"), 1), (_R(r"\bctc\b"), 1),
    ],
    "rejection": [
        (_R(r"\bunfortunately\b"), 1), (_R(r"\bregret to inform\b"), 2),
        (_R(r"\b(?:not|won't|will not) be (?:moving|progressing|proceeding) forward\b"), 2),
        (_R(r"\bnot (?:moving|progressing) forward\b"), 2),
        (_R(r"\b(?:decided|chosen) to (?:move|proceed|go) forward with other candidates?\b"), 3),
        (_R(r"\bpursue other candidates\b"), 3), (_R(r"\bnot been selected\b"), 3),
        (_R(r"\bposition has (?:been|now been) filled\b"), 2),
        (_R(r"\bnot (?:be )?(?:a|the right) (?:fit|match)\b"), 1),
        (_R(r"\b(?:will not|won't|decided not to) (?:proceed|move forward) with your application\b"), 3),
    ],
    "interview_invite": [
        (_R(r"\binterviews?\b"), 2), (_R(r"\b(?:schedule|book) (?:a|an|the|your) (?:call|chat|time|slot)\b"), 1),
        (_R(r"\b(?:next|technical|first|hr|final) round\b"), 1), (_R(r"\bshare your availability\b"), 1),
        (_R(r"\binvite you\b"), 1),
    ],
    "application_confirmation": [
        (_R(r"\bthank you for (?:applying|your application|your interest)\b"), 2),
        (_R(r"\bthanks for applying\b"), 2),
        (_R(r"\b(?:we(?:'ve| have)|we) received your application\b"), 2),
        (_R(r"\byour application (?:has been|was) (?:received|submitted)\b"), 2),
        (_R(r"\bapplication (?:received|submitted)\b"), 1), (_R(r"\bsuccessfully (?:applied|submitted)\b"), 2),
    ],
    "recruiter_outreach": [
        (_R(r"\bcame across your (?:profile|resume|cv)\b"), 3), (_R(r"\b(?:i am|i'm) a (?:technical )?recruiter\b"), 2),
        (_R(r"\btalent acquisition\b"), 1), (_R(r"\b(?:are you|would you be) (?:open|interested)\b"), 2),
        (_R(r"\bexciting (?:opportunity|role)\b"), 1),
        (_R(r"\byour (?:profile|background|experience) (?:matches|fits|aligns)\b"), 2),
        (_R(r"\bshare your (?:updated )?(?:resume|cv)\b"), 1),
    ],
}
# Interview evidence: a meeting link / calendar invite, or a concrete date / time.
_MEETING = _R(r"meet\.google\.com|zoom\.us/|teams\.microsoft\.com|teams\.live\.com|calendly\.com|webex\.com|"
              r"\bcalendar invite\b|\binvite\.ics\b|\bgoogle meet\b|\bmicrosoft teams\b|\bzoom (?:call|meeting|link)\b")
_DATETIME = _R(r"\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\b\d{1,2}:\d{2}\b|"
               r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}\b|"
               r"\b\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b\d{4}-\d{2}-\d{2}\b|"
               r"\b(?:ist|utc|gmt)\b")
_STATUS = {"application_confirmation": "application_submitted", "rejection": "rejected",
           "interview_invite": "screening_scheduled", "recruiter_outreach": "recruiter_contacted",
           "offer": "offer_received"}
_EMAIL = _R(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_PHONE = _R(r"(?<![\w/])\+?\d[\d\s().-]{7,}\d(?![\w/])")
_HEADER = _R(r"^(from|to|cc|subject|date|sent|message-id)\s*:\s*(.*)$", re.I)
# ATS / mail providers whose domain says nothing about the employer.
_GENERIC_DOMAINS = {"greenhouse", "greenhouse-mail", "lever", "hire", "ashbyhq", "workablemail", "workable",
                    "smartrecruiters", "myworkday", "myworkdayjobs", "icims", "gmail", "googlemail", "outlook",
                    "hotmail", "yahoo", "linkedin", "naukri", "mail", "email", "noreply", "no-reply", "jobs",
                    "careers", "talent", "notifications", "co", "com", "io", "in", "org", "net"}


# ---------------------------------------------------------------- parsing

def _iso(value: str | None) -> str | None:
    if not value:
        return None
    try:
        dt = parsedate_to_datetime(value)
    except (TypeError, ValueError, IndexError):
        try:
            dt = datetime.fromisoformat(value.strip())
        except ValueError:
            return None
    if dt is None:
        return None
    return (dt if dt.tzinfo else dt.replace(tzinfo=UTC)).astimezone(UTC).isoformat()


def _domain(from_header: str | None) -> str | None:
    addr = parseaddr(from_header or "")[1]
    return addr.rsplit("@", 1)[1].strip().lower().strip(">") if "@" in addr else None


def _synthetic_id(*parts: str | None) -> str:
    digest = hashlib.sha256("\x1f".join(p or "" for p in parts).encode("utf-8")).hexdigest()[:32]
    return f"<sha256-{digest}@hunting.local>"


def _body(msg: EmailMessage) -> str:
    part = msg.get_body(preferencelist=("plain", "html"))
    if part is None:
        return ""
    try:
        content = part.get_content()
    except (LookupError, ValueError):  # unknown charset / broken encoding
        payload = part.get_payload(decode=True) or b""
        content = payload.decode("utf-8", errors="replace")
    if not isinstance(content, str):
        return ""
    return html_to_text(content) if part.get_content_type() == "text/html" else content.strip()


def _result(message_id, received_at, from_header, subject, body) -> dict[str, Any]:
    subject = re.sub(r"\s+", " ", subject or "").strip()[:500]
    body = (body or "")[:MAX_BODY_CHARS]
    mid = (message_id or "").strip() or _synthetic_id(from_header, subject, received_at, body[:2000])
    return {"message_id": mid[:500], "received_at": _iso(received_at), "from_domain": _domain(from_header),
            "subject": subject, "body_text": body}


def parse_eml(data: bytes) -> dict[str, Any]:
    """Parse an RFC 822 message (.eml / IMAP BODY[]). Prefers text/plain, else HTML -> text."""
    msg = BytesParser(policy=policy.default).parsebytes(bytes(data[:MAX_EML_BYTES]))
    return _result(str(msg.get("Message-ID") or ""), str(msg.get("Date") or "") or None,
                   str(msg.get("From") or ""), str(msg.get("Subject") or ""), _body(msg))


def parse_text(text: str) -> dict[str, Any]:
    """Parse pasted email text. Leading `From:/Subject:/Date:/Message-ID:` lines are read as headers;
    the rest is the body (HTML is converted to text). Pastes without a Message-ID get a content hash id."""
    headers: dict[str, str] = {}
    lines = (text or "")[:MAX_BODY_CHARS].replace("\r\n", "\n").split("\n")
    i = 0
    while i < len(lines):
        m = _HEADER.match(lines[i].strip())
        if m:
            headers.setdefault(m.group(1).lower(), m.group(2).strip())
        elif lines[i].strip() or headers:
            break
        i += 1
    body = "\n".join(lines[i:]).strip()
    if re.search(r"<(?:html|body|p|div|br|table)\b", body, re.I):
        body = html_to_text(body)
    return _result(headers.get("message-id"), headers.get("date") or headers.get("sent"),
                   headers.get("from"), headers.get("subject"), body)


# ---------------------------------------------------------------- classification

def _text(msg: dict[str, Any]) -> str:
    return f"{msg.get('subject') or ''}\n{msg.get('body_text') or ''}".lower().replace("’", "'")


def _scores(text: str) -> dict[str, int]:
    scores = {cls: sum(w for rx, w in pats if rx.search(text)) for cls, pats in _PATTERNS.items()}
    meeting, when = bool(_MEETING.search(text)), bool(_DATETIME.search(text))
    if scores["interview_invite"] or meeting:
        scores["interview_invite"] += 2 * meeting + (1 if when else 0)
    if scores["interview_invite"] and not (meeting or when):
        scores["interview_invite"] -= 1  # "interview" alone (e.g. "after your interviews") is weak evidence
    return scores


def classify(msg: dict[str, Any]) -> tuple[str, float]:
    """Rule-based class + confidence in [0.35, 0.95]. Nothing convincing -> ('other', 0.3)."""
    scores = _scores(_text(msg))
    best = max(_PRIORITY, key=lambda c: (scores[c], -_PRIORITY.index(c)))
    if scores[best] < 2:
        return "other", 0.3
    runner_up = max(s for c, s in scores.items() if c != best)
    conf = 0.45 + 0.1 * scores[best] - 0.05 * runner_up
    return best, round(min(0.95, max(0.35, conf)), 2)


def suggested_status(classification: str) -> str | None:
    return _STATUS.get(classification)


# ---------------------------------------------------------------- matching

def _domain_labels(domain: str | None) -> set[str]:
    return {p for p in re.split(r"[.\-]", (domain or "").lower()) if p and p not in _GENERIC_DOMAINS}


def _app_score(app: dict[str, Any], text: str, labels: set[str], subject: str) -> float:
    company = norm_company(app.get("company_name"))
    if not company:
        return 0.0
    score = 0.0
    if re.search(rf"(?<![a-z0-9]){re.escape(company)}(?![a-z0-9])", text):
        score += 0.6
    first = company.split()[0]
    if company.replace(" ", "") in labels or (len(first) > 3 and first in labels):
        score += 0.5
    title = norm(app.get("job_title"))
    if title and title in text:
        score += 0.4
    elif title:
        score += 0.3 * SequenceMatcher(None, title, subject).ratio()
    return score


def match_application(msg: dict[str, Any], applications: list[dict[str, Any]]) -> str | None:
    """Best application by company name in text, sender domain and title similarity. None when nothing
    reaches the threshold or two applications tie (ambiguous: the user links it)."""
    text = norm(f"{msg.get('subject') or ''} {msg.get('body_text') or ''}")
    subject = norm(msg.get("subject"))
    labels = _domain_labels(msg.get("from_domain"))
    ranked = sorted(((_app_score(a, text, labels, subject), str(a.get("id"))) for a in applications if a.get("id")),
                    reverse=True)
    if not ranked or ranked[0][0] < 0.5:
        return None
    if len(ranked) > 1 and abs(ranked[0][0] - ranked[1][0]) < 1e-9:
        return None
    return ranked[0][1]


# ---------------------------------------------------------------- excerpt

def mask(text: str) -> str:
    text = _EMAIL.sub("[email]", text or "")
    return _PHONE.sub(lambda m: "[phone]" if len(re.sub(r"\D", "", m.group())) >= 10 else m.group(), text)


def excerpt(text: str, limit: int = EXCERPT_CHARS) -> str:
    """Plain-text excerpt, whitespace collapsed, e-mails/phones masked, at most `limit` chars."""
    flat = re.sub(r"\s+", " ", mask(text or "")).strip()
    return flat if len(flat) <= limit else flat[: limit - 1].rstrip() + "…"


def to_event(msg: dict[str, Any], user_id: str, applications: list[dict[str, Any]]) -> dict[str, Any]:
    """email_events row. Never touches application status: `applied` stays false until the user accepts."""
    cls, conf = classify(msg)
    return {"user_id": user_id, "message_id": msg["message_id"], "received_at": msg.get("received_at"),
            "from_domain": msg.get("from_domain"), "subject": mask(msg.get("subject") or "")[:300],
            "classification": cls, "confidence": conf, "application_id": match_application(msg, applications),
            "excerpt": excerpt(msg.get("body_text") or ""), "applied": False}
