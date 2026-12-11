"""Benefit statuses from job texts (never assumed) + recruiter questions (brief §8)."""
from __future__ import annotations

import re

from matching.engine import any_hit, job_text, load_rules

AVAILABLE, UNAVAILABLE = "confirmed_available", "confirmed_unavailable"
NOT_DISCLOSED, HR = "not_disclosed", "requires_hr_confirmation"
GROUPS = ["pf", "health_insurance", "paid_leave", "gratuity", "laptop", "notice_protection"]
EXTRA_ALIASES = {"notice_protection": ["notice period buyout", "notice buyout", "buyout of notice period",
                                       "notice period reimbursement"]}
STATUTORY = {"pf", "gratuity"}  # Indian statutory benefits: need an Indian payroll entity
_B = r"(?<![a-z0-9+#])"
_E = r"(?![a-z0-9+#])"
_NEG_BEFORE = r"(?:no|without|not eligible for|does not offer|doesn't offer|do not offer|don't offer|not offering)"
_NEG_AFTER = r"(?:is |are )?(?:not (?:provided|offered|available|included|applicable)|unavailable)"
NO_BENEFITS = ["no benefits", "benefits are not provided", "benefits not provided", "without benefits"]

QUESTIONS = {
    "pf": "Is Provident Fund (EPF) contributed, and through which legal entity?",
    "health_insurance": "Is health/medical insurance provided, and does it cover family members?",
    "paid_leave": "How many paid leave days (annual, sick, casual) are provided per year?",
    "gratuity": "Is gratuity applicable under the Payment of Gratuity Act for this role?",
    "laptop": "Is a laptop/work equipment provided, or is it bring-your-own-device?",
    "notice_protection": "Will the company buy out or reimburse my current notice period?",
}
PAYROLL_Q = {
    "india_entity": "Confirm the offer is on the company's Indian payroll entity (full-time employee, not contract).",
    "eor": "Which Employer of Record (EOR) will employ me in India, and which statutory benefits do they provide?",
    "contractor": "Is this a contractor role? If so, is there a path to full-time employment with benefits?",
}
PAYROLL_DEFAULT = "Will I be employed on an Indian payroll entity, through an EOR, or as a contractor?"
NOTICE_Q = "Is notice-period buyout offered, and what joining timeline do you need?"


def _aliases(group: str) -> list[str]:
    return list(load_rules()["benefit_keywords"].get(group, [])) + EXTRA_ALIASES.get(group, [])


def _negated(text: str, aliases: list[str]) -> bool:
    for alias in aliases:
        a = re.escape(alias)
        if re.search(_B + _NEG_BEFORE + r"\s+(?:any\s+)?" + a + _E, text) or re.search(_B + a + _E + r"\s+"
                                                                                     + _NEG_AFTER, text):
            return True
    return False


def payroll_of(jobs: list[dict]) -> str:
    """india_entity if any posting says so; else the first known payroll type; else unknown."""
    kinds = [j.get("payroll_type") or "unknown" for j in jobs]
    if "india_entity" in kinds:
        return "india_entity"
    return next((k for k in kinds if k != "unknown"), "unknown")


def benefit_statuses(jobs: list[dict]) -> dict[str, str]:
    texts = [job_text(j) for j in jobs]
    none_at_all = any(any_hit(t, NO_BENEFITS) for t in texts)
    out: dict[str, str] = {}
    for group in GROUPS:
        aliases = _aliases(group)
        if none_at_all or any(_negated(t, aliases) for t in texts):
            out[group] = UNAVAILABLE
        elif any(any_hit(t, aliases) for t in texts):
            out[group] = AVAILABLE
        else:
            out[group] = NOT_DISCLOSED
    if payroll_of(jobs) != "india_entity":
        for group in STATUTORY:
            if out[group] != UNAVAILABLE:
                out[group] = HR
    return out


def recruiter_questions(benefits: dict[str, str], payroll: str) -> list[str]:
    qs = [QUESTIONS[g] for g in GROUPS if benefits.get(g) in (NOT_DISCLOSED, HR) and g != "notice_protection"]
    qs.append(PAYROLL_Q.get(payroll, PAYROLL_DEFAULT))
    qs.append(NOTICE_Q)
    return qs
