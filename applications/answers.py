"""Screening-question normalisation and safe answering (brief §11).

``question_key`` maps free-text questions to stable keys (``candidate_answers.question_key``).
``answer_for`` only returns an answer the user saved, or a plain profile fact. Sensitive keys (salary,
EEO, legal declarations, criminal record, visa) are NEVER auto-answered, even when a saved answer
exists: they always come back ``answer=None`` and end up in the package's ``unanswered`` list.
Unknown questions are never guessed either.
"""

from __future__ import annotations

import re

# (key, pattern) in priority order: the first match wins, so specific keys come before generic ones.
_RULES: list[tuple[str, str]] = [
    ("criminal_record", r"criminal|convicted|conviction|felony|offen[cs]e|background check"),
    ("visa_sponsorship", r"sponsor|visa|h-?1b"),
    ("eeo_gender", r"\bgender\b|\bsex\b|pronoun"),
    ("eeo_disability", r"disab"),
    ("eeo_veteran", r"veteran|military|armed forces"),
    ("eeo_race", r"\brace\b|ethnic|hispanic|latin[oax]"),
    ("legal_declaration", r"i (?:hereby )?(?:certify|declare|agree|acknowledge|consent)|declaration|"
                          r"terms (?:and|&) conditions|privacy (?:policy|notice)|attest|non-?compete"),
    ("expected_ctc", r"expected (?:ctc|salary|compensation|pay)|salary expectation|desired (?:salary|pay)|"
                     r"compensation expectation"),
    ("current_ctc", r"current (?:ctc|salary|compensation|pay)|present (?:ctc|salary)"),
    ("salary", r"\bctc\b|salary|compensation|\bpay\b"),
    ("notice_period", r"notice period|notice"),
    ("relevant_experience", r"relevant experience|experience (?:in|with) "),
    ("total_experience", r"(?:total|overall)? ?(?:years of |work |professional )?experience|how many years"),
    ("work_authorization_india", r"authori[sz]ed to work|work authori[sz]ation|right to work|eligible to work|"
                                 r"legally (?:allowed|permitted) to work"),
    ("relocation", r"relocat"),
    ("remote_ok", r"remote|work from home|\bwfh\b"),
    ("linkedin_url", r"linked ?in"),
    ("github_url", r"github"),
    ("earliest_start", r"earliest (?:start|joining)|start date|when can you (?:start|join)|date of joining|"
                       r"available to (?:start|join)"),
    ("how_did_you_hear", r"how did you (?:hear|find|learn)|where did you (?:hear|find)|"
                         r"referr?al source|source of (?:this )?(?:application|referral)"),
]
_COMPILED = [(key, re.compile(pat)) for key, pat in _RULES]

SENSITIVE_KEYS = frozenset({
    "current_ctc", "expected_ctc", "salary",
    "eeo_gender", "eeo_disability", "eeo_veteran", "eeo_race",
    "legal_declaration", "criminal_record", "visa_sponsorship",
})

SOURCES = ("saved", "profile", "none")


def question_key(text: str | None) -> str | None:
    """Normalized key for a screening question, or None when not recognised."""
    t = " ".join((text or "").lower().replace("’", "'").split())
    if not t:
        return None
    return next((key for key, rx in _COMPILED if rx.search(t)), None)


def is_sensitive(key: str | None) -> bool:
    return key in SENSITIVE_KEYS


def _link(profile: dict, needle: str) -> str | None:
    """A profile link containing ``needle`` (profile keys first, then resume contact links)."""
    direct = profile.get(f"{needle}_url")
    if direct:
        return str(direct)
    links = list(profile.get("links") or []) + list((profile.get("contact") or {}).get("links") or [])
    return next((str(u) for u in links if needle in str(u).lower()), None)


def profile_answer(key: str | None, profile: dict | None) -> str | None:
    """Plain facts from the candidate profile only (no inference beyond formatting)."""
    p = profile or {}
    if key == "notice_period" and p.get("notice_period_days") is not None:
        return f"{int(p['notice_period_days'])} days"
    if key == "total_experience" and p.get("years_experience") is not None:
        return f"{float(p['years_experience']):g} years"
    if key == "linkedin_url":
        return _link(p, "linkedin")
    if key == "github_url":
        return _link(p, "github")
    return None


def answer_for(question: str, answers_by_key: dict | None, profile: dict | None) -> dict:
    """``{question, key, answer, source, sensitive}``; sensitive / unknown → answer None, source none."""
    key = question_key(question)
    sensitive = is_sensitive(key)
    out = {"question": question, "key": key, "answer": None, "source": "none", "sensitive": sensitive}
    if key is None or sensitive:
        return out
    saved = (answers_by_key or {}).get(key)
    saved_text = saved.get("answer") if isinstance(saved, dict) else saved
    if isinstance(saved, dict) and saved.get("sensitive"):
        out["sensitive"] = True
        return out
    if saved_text:
        return {**out, "answer": str(saved_text), "source": "saved"}
    from_profile = profile_answer(key, profile)
    if from_profile:
        return {**out, "answer": from_profile, "source": "profile"}
    return out


def answers_index(rows: list[dict] | None) -> dict:
    """``candidate_answers`` rows → ``{question_key: row}``."""
    return {r["question_key"]: r for r in rows or [] if r.get("question_key")}
