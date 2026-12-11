"""Resume tailoring: cache -> AI (budgeted) -> no-fabrication validation -> rules fallback."""

from __future__ import annotations

import copy
import json
import re

from ai.cache import cache_key
from ai.provider import AIProvider, QuotaExceeded, parse_json_text
from resume.analyze import canonical_skill, has_term, job_text, rules
from resume.prompts import PROMPT_VERSION, build_tailor_prompt
from resume.validate import all_strings, validate, validate_cover_letter

_YEARS_IN_SUMMARY = re.compile(r"(\d+(?:\.\d+)?\+?)\s*(?:years|yrs)", re.I)


def _aliases(term: str) -> list[str]:
    return rules()["skills"].get(term, [term])


def _hits(text: str, analysis: dict) -> int:
    t = text.lower()
    required = set(analysis.get("required") or [])
    score = 0
    for k in analysis.get("keywords") or []:
        if any(has_term(t, a) for a in _aliases(k)):
            score += 2 if k in required else 1
    return score


def _skill_rank(skill: str, analysis: dict) -> int:
    c = canonical_skill(skill)
    if c in (analysis.get("required") or []):
        return 2
    return 1 if c in (analysis.get("keywords") or []) else 0


def _summary(master: dict, ranked_skills: list[str], analysis: dict) -> str:
    """Rebuilt only from master facts: headline, years stated in the master summary, top matching skills."""
    headline = (master.get("headline") or "").strip()
    old = (master.get("summary") or "").strip()
    m = _YEARS_IN_SUMMARY.search(old)
    top = [s for s in ranked_skills if _skill_rank(s, analysis) > 0][:5]
    first = headline or "Professional"
    if m:
        first += f" with {m.group(1)} years of experience"
    parts = [first + "."]
    if top:
        parts.append("Relevant skills: " + ", ".join(top) + ".")
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", old) if s.strip()]
    sentences.sort(key=lambda s: -_hits(s, analysis))
    parts += sentences
    return " ".join(parts)


def tailor_rules(master: dict, analysis: dict) -> dict:
    """Deterministic tailoring: reorder skills/bullets/projects by JD relevance, rebuild summary. No new facts."""
    r = copy.deepcopy(master)
    skills = list(r.get("skills") or [])
    r["skills"] = sorted(skills, key=lambda s: -_skill_rank(s, analysis))
    for exp in r.get("experience") or []:
        exp["bullets"] = sorted(exp.get("bullets") or [], key=lambda b: -_hits(b, analysis))
    projects = r.get("projects") or []
    for p in projects:
        p["bullets"] = sorted(p.get("bullets") or [], key=lambda b: -_hits(b, analysis))
    if projects:
        r["projects"] = sorted(projects, key=lambda p: -_hits("\n".join(all_strings(p)), analysis))
    r["summary"] = _summary(master, r["skills"], analysis)
    return r


def keyword_coverage(tailored: dict, analysis: dict) -> dict:
    text = "\n".join(all_strings(tailored)).lower()
    kws = list(analysis.get("keywords") or [])
    covered = [k for k in kws if any(has_term(text, a) for a in _aliases(k))]
    missing = [k for k in kws if k not in covered]
    pct = round(100 * len(covered) / len(kws)) if kws else 0
    return {"covered": covered, "missing": missing, "pct": pct}


def _unpack(result: dict) -> tuple[dict, str | None]:
    if isinstance(result.get("resume"), dict):
        letter = result.get("cover_letter")
        return result["resume"], letter if isinstance(letter, str) and letter.strip() else None
    return result, None


def _letter(master: dict, letter: str | None, notes: list[str]) -> str | None:
    if letter is None:
        return None
    bad = validate_cover_letter(master, letter)
    if bad:
        notes.append("AI cover letter rejected (" + "; ".join(bad) + "); use rules letter")
        return None
    return letter


def _out(master: dict, content: dict, analysis: dict | None, **kw) -> dict:
    res = {
        "content": content,
        "cover_letter": None,
        "generator": "rules",
        "ai_model": None,
        "validation": validate(master, content),
        "keyword_coverage": keyword_coverage(content, analysis) if analysis is not None else None,
        "notes": [],
        "quota_paused": False,
    }
    res.update(kw)
    return res


def _call_ai(provider: AIProvider, guard, prompt: str, notes: list[str]) -> tuple[dict | None, bool]:
    """Returns (result or None, quota_paused)."""
    if guard is not None and not guard.check():
        notes.append("AI request budget reached (daily/monthly): paused, used rules")
        return None, True
    try:
        result, usage = provider.generate_json("tailor", prompt)
    except QuotaExceeded:
        if guard is not None:
            guard.record({})
        notes.append("AI provider quota exhausted (429): paused, used rules")
        return None, True
    except Exception as e:  # any provider failure falls back to rules
        notes.append(f"AI error ({type(e).__name__}): used rules")
        return None, False
    if guard is not None:
        guard.record(usage)
    return result, False


def tailor(master: dict, job: dict, analysis: dict, provider: AIProvider | None = None, guard=None,
           cache=None, user_id: str | None = None) -> dict:
    notes: list[str] = []
    rules_content = tailor_rules(master, analysis)
    if provider is None:
        return _out(master, rules_content, analysis, notes=["AI disabled or no API key: used rules"])
    key = cache_key("tailor", provider.model, job_text(job), master, PROMPT_VERSION)
    result = cache.get(user_id, key) if cache is not None else None
    paused = False
    if result is not None:
        notes.append("AI result from cache (no request used)")
    else:
        result, paused = _call_ai(provider, guard, build_tailor_prompt(master, job, analysis), notes)
    if result is None:
        return _out(master, rules_content, analysis, notes=notes, quota_paused=paused)
    content, letter = _unpack(result)
    validation = validate(master, content)
    if not validation["ok"]:
        notes.append("AI output rejected by no-fabrication validator: " + "; ".join(validation["violations"]))
        return _out(master, rules_content, analysis, notes=notes)
    if cache is not None:
        cache.put(user_id, key, result)
    letter = _letter(master, letter, notes)
    return _out(master, content, analysis, generator="ai", ai_model=provider.model, validation=validation,
                cover_letter=letter, notes=notes)


def apply_manual_result(master: dict, pasted_json_text: str, analysis: dict | None = None) -> dict:
    """Parse + validate AI output the user pasted from the manual prompt export (generator 'manual').
    On parse failure returns the master unchanged with ok=False; on violations returns the pasted content
    with ok=False so the user sees why (DB constraint blocks approving it)."""
    notes: list[str] = []
    try:
        content, letter = _unpack(parse_json_text(pasted_json_text))
    except (ValueError, json.JSONDecodeError) as e:
        out = _out(master, copy.deepcopy(master), analysis, generator="manual",
                   notes=[f"could not parse pasted JSON: {type(e).__name__}"])
        out["validation"] = {"ok": False, "violations": ["pasted text is not a valid JSON object"]}
        return out
    out = _out(master, content, analysis, generator="manual", notes=notes)
    if not out["validation"]["ok"]:
        notes.append("pasted resume has fabrication/schema violations: fix them or regenerate")
    out["cover_letter"] = _letter(master, letter, notes)
    return out


__all__ = ["apply_manual_result", "keyword_coverage", "tailor", "tailor_rules"]
