"""Rule-based cover letter built only from master-resume facts (no AI, no invented claims).

Output: greeting line, three short paragraphs, sign-off; paragraphs separated by blank lines.
Skills named in the letter are always the master's own skill strings.
"""

from __future__ import annotations

import re


def _s(value) -> str:
    return " ".join(str(value or "").split())


def _strings(value) -> list[str]:
    """Flatten analysis values (str | list[str] | list[{name|keyword|skill}]) into strings."""
    if isinstance(value, str):
        return [value]
    out: list[str] = []
    for item in value or []:
        if isinstance(item, dict):
            item = item.get("name") or item.get("keyword") or item.get("skill") or ""
        if isinstance(item, str) and item.strip():
            out.append(item)
    return out


def _has_term(text: str, term: str) -> bool:
    term = term.lower().strip()
    if not term:
        return False
    return re.search(r"(?<![a-z0-9+#])" + re.escape(term) + r"(?![a-z0-9+#])", text) is not None


def matched_skills(master: dict, job: dict, analysis: dict | None) -> list[str]:
    """Master skills that the JD asks for (analysis keywords or JD text), in master order."""
    analysis = analysis or {}
    wanted = []
    for key in ("keywords", "required", "preferred", "required_skills", "preferred_skills"):
        wanted += _strings(analysis.get(key))
    wanted += _strings(job.get("required_skills"))
    wanted += _strings(job.get("tags"))
    wanted_lc = {w.lower().strip() for w in wanted}
    jd_text = " ".join([_s(job.get("title")), _s(job.get("description"))]).lower()
    out = []
    for skill in _strings(master.get("skills")):
        if skill.lower().strip() in wanted_lc or _has_term(jd_text, skill):
            out.append(_s(skill))
    return out


def _sentence(text: str) -> str:
    text = _s(text)
    match = re.match(r"(.+?[.!?])(\s|$)", text)
    first = match.group(1) if match else text
    return first if first.endswith((".", "!", "?")) else first + "."


def _join(items: list[str]) -> str:
    if len(items) <= 2:
        return " and ".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def _opening(master: dict, title: str, company: str) -> str:
    target = f"the {title} role" if title else "this role"
    at = f" at {company}" if company else ""
    para = f"I am writing to apply for {target}{at}."
    summary = _s(master.get("summary"))
    if summary:
        para += " " + _sentence(summary)
    return para


def _evidence(master: dict, skills: list[str]) -> str:
    chosen = skills[:6] or [_s(s) for s in _strings(master.get("skills"))[:5]]
    parts = []
    if chosen:
        lead = "The skills from my background that match this role are" if skills else "My core skills are"
        parts.append(f"{lead} {_join(chosen)}.")
    jobs = [j for j in master.get("experience") or [] if isinstance(j, dict)]
    if jobs:
        latest = jobs[0]
        bullets = [_s(b).rstrip(".") for b in latest.get("bullets") or [] if _s(b)]
        role = " at ".join(p for p in (_s(latest.get("title")), _s(latest.get("company"))) if p)
        if role and bullets:
            first = bullets[0]
            if len(first) > 1 and first[1].islower():  # "Built x" -> "built x", keep "REST ..." as is
                first = first[0].lower() + first[1:]
            parts.append(f"As {role}, my work included: {first}.")
        elif role:
            parts.append(f"I currently work as {role}.")
    return " ".join(parts)


def _closing(company: str) -> str:
    whose = f"{company}'s" if company else "your"
    return (f"I would welcome the chance to discuss how my experience fits {whose} needs. "
            "Thank you for your time and consideration.")


def cover_letter_rules(master: dict, job: dict, analysis: dict | None = None) -> str:
    job = job or {}
    company = _s(job.get("company_name") or job.get("company"))
    title = _s(job.get("title"))
    greeting = f"Dear Hiring Team at {company}," if company else "Dear Hiring Team,"
    paras = [_opening(master, title, company), _evidence(master, matched_skills(master, job, analysis)),
             _closing(company)]
    sign = "Regards,\n" + _s(master.get("name")) if _s(master.get("name")) else "Regards,"
    return "\n\n".join([greeting, *[p for p in paras if p], sign])
