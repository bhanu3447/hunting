"""No-fabrication guard: a tailored resume may reorder/reword master facts, never add new ones."""

from __future__ import annotations

import re
from typing import Any

from pydantic import BaseModel, ValidationError

from resume.analyze import canonical_skill, find_terms, rules


def _with_implied(skills: set[str]) -> set[str]:
    """Add skills implied by match_rules.json \"implies\" (e.g. spring boot -> spring)."""
    implies = rules().get("implies") or {}
    out = set(skills)
    for s in skills:
        out.update(canonical_skill(x) for x in implies.get(s, []))
    return out


class _Exp(BaseModel):
    company: str
    title: str
    start: str
    end: str | None = None
    location: str | None = None
    bullets: list[str]


class _Proj(BaseModel):
    name: str
    tech: list[str] = []
    bullets: list[str]


class _Edu(BaseModel):
    degree: str | None = None
    institution: str | None = None
    year: str | None = None
    grade: str | None = None


class StructuredResume(BaseModel):
    """Shape check for shared/resume.schema.json."""

    name: str
    headline: str | None = None
    contact: dict[str, Any]
    summary: str
    skills: list[str]
    experience: list[_Exp]
    projects: list[_Proj] = []
    education: list[_Edu] = []
    certifications: list[str] = []


_NUM = re.compile(r"(?<![a-z0-9.])\d+(?:[.,]\d+)*(?:\s?%)?", re.I)


def _norm(s: Any) -> str:
    return " ".join(str(s or "").lower().split())


def all_strings(obj: Any) -> list[str]:
    if isinstance(obj, str):
        return [obj]
    if isinstance(obj, dict):
        return [s for v in obj.values() for s in all_strings(v)]
    if isinstance(obj, list):
        return [s for v in obj for s in all_strings(v)]
    return []


def _numbers(text: str) -> set[str]:
    return {m.group(0).replace(" ", "").replace(",", "") for m in _NUM.finditer(text)}


def _prose(r: dict) -> list[str]:
    out = [r.get("headline") or "", r.get("summary") or ""]
    for item in (r.get("experience") or []) + (r.get("projects") or []):
        out += [str(b) for b in item.get("bullets") or []]
    return out


def number_violations(master_text: str, texts: list[str], where: str = "text") -> list[str]:
    allowed = _numbers(master_text)
    allowed |= {n.rstrip("%") for n in allowed}
    found = sorted({n for t in texts for n in _numbers(t)} - allowed)
    return [f"invented number in {where}: {n}" for n in found]


def term_violations(master_text: str, texts: list[str], where: str = "text") -> list[str]:
    known = set(find_terms(master_text))
    new = [t for t in dict.fromkeys(find_terms("\n".join(texts))) if t not in known]
    return [f"new skill/technology mentioned in {where}: {t}" for t in new]


def _check_experience(m: list[dict], t: list[dict]) -> list[str]:
    v: list[str] = []
    if len(m) != len(t):
        v.append(f"experience count changed: {len(m)} -> {len(t)}")
    master_companies = {_norm(e.get("company")) for e in m}
    for e in t:
        if _norm(e.get("company")) not in master_companies:
            v.append(f"new employer: {e.get('company')}")
    for me, te in zip(m, t, strict=False):
        if _norm(me.get("company")) != _norm(te.get("company")):
            if _norm(te.get("company")) in master_companies:
                v.append(f"employer order changed at {te.get('company')}")
            continue
        if _norm(me.get("title")) != _norm(te.get("title")):
            v.append(f"title changed at {me.get('company')}: {te.get('title')}")
        for k in ("start", "end"):
            if _norm(me.get(k)) != _norm(te.get(k)):
                v.append(f"changed dates at {me.get('company')}: {k} {me.get(k)} -> {te.get(k)}")
    return v


def _check_lists(master: dict, t: dict) -> list[str]:
    v: list[str] = []
    m_skills = _with_implied({canonical_skill(s) for s in master.get("skills") or []})
    for s in t.get("skills") or []:
        if canonical_skill(s) not in m_skills:
            v.append(f"new skill: {s}")
    m_proj = {_norm(p.get("name")): p for p in master.get("projects") or []}
    for p in t.get("projects") or []:
        mp = m_proj.get(_norm(p.get("name")))
        if mp is None:
            v.append(f"new project: {p.get('name')}")
            continue
        ok_tech = _with_implied({canonical_skill(x) for x in mp.get("tech") or []}) | m_skills
        v += [f"new tech in project {p.get('name')}: {x}" for x in p.get("tech") or []
              if canonical_skill(x) not in ok_tech]
    m_edu = {tuple(_norm(e.get(k)) for k in ("degree", "institution", "year")) for e in master.get("education") or []}
    for e in t.get("education") or []:
        if tuple(_norm(e.get(k)) for k in ("degree", "institution", "year")) not in m_edu:
            v.append(f"new/changed education: {e.get('degree')} {e.get('institution')}")
    m_certs = {_norm(c) for c in master.get("certifications") or []}
    v += [f"new certification: {c}" for c in t.get("certifications") or [] if _norm(c) not in m_certs]
    return v


def validate(master: dict, tailored: dict) -> dict:
    """{ok, violations:[str]}. Empty violations == safe to show for approval."""
    if not isinstance(tailored, dict):
        return {"ok": False, "violations": ["tailored resume is not a JSON object"]}
    try:
        StructuredResume.model_validate(tailored)
    except ValidationError as e:
        errs = [f"schema: {'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors()[:10]]
        return {"ok": False, "violations": errs}
    v: list[str] = []
    if _norm(master.get("name")) != _norm(tailored.get("name")):
        v.append("name changed")
    m_contact, t_contact = master.get("contact") or {}, tailored.get("contact") or {}
    for k in sorted(set(m_contact) | set(t_contact)):
        if all_strings(m_contact.get(k)) != all_strings(t_contact.get(k)):
            v.append(f"contact changed: {k}")
    v += _check_experience(master.get("experience") or [], tailored.get("experience") or [])
    v += _check_lists(master, tailored)
    master_text = "\n".join(all_strings(master))
    v += number_violations(master_text, _prose(tailored), "summary/bullets")
    v += term_violations(master_text, _prose(tailored), "summary/bullets")
    return {"ok": not v, "violations": v}


def validate_cover_letter(master: dict, letter: str) -> list[str]:
    """Cover letters may not introduce numbers or technologies absent from the master resume."""
    master_text = "\n".join(all_strings(master))
    return number_violations(master_text, [letter], "cover letter") + term_violations(
        master_text, [letter], "cover letter"
    )
