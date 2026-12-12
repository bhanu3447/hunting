"""Deterministic match engine — implements KB.md §4 exactly. Pure functions; the only IO is reading
shared/match_rules.json. The TypeScript port (frontend/src/lib/match.ts) must agree via
shared/match_vectors.json.

Parity notes (resolutions of spec details, mirror these in TS):
- T = "\n".join([title, description, " ".join(tags), " ".join(required_skills)]) (None -> "");
  then Unicode NFKC (2026-12-12: math-bold/italic letters such as "𝗝𝗮𝘃𝗮", fullwidth "Ｊａｖａ" and "𝟯" become
  plain ASCII; TS uses String.prototype.normalize('NFKC'), applied first), then tags `<[^>]*>` -> " ",
  entities &amp; &lt; &gt; &quot; &#39; &nbsp; decoded (only these),
  lowercase, every whitespace run -> " ", trimmed.
- Keyword hit: (?<![a-z0-9+#]) + escaped lowercase alias + (?![a-z0-9+#]) on T.
- "unknown" field = None, "" or "unknown". Experience regex uses [0-9] (ASCII digits); the first match
  fills min_experience if it is null and max_experience if it is null and the match has a max part.
- Skill normalization: strip + lowercase; if it equals a canonical key or one of its aliases -> canonical
  key, else the lowercased string. Empty strings dropped.
- Weights = prefs.weights if it is a non-empty object, else rules.weights; a key missing from custom
  weights counts as 0; sum order = rules.weights key order; total weight 0 -> score 0.
- Salary currencies compared case-insensitively. Role: target role substring test is on lowercase
  title; role_word test is a keyword hit on lowercase title. "Lowercase title" = NFKC(title).lower() everywhere
  (`title_text`), the same normalisation as T.
- Role order (2026-12-12): role_mismatch_keywords hit in title (keyword hit, file order, skipping any keyword that
  hits inside a lowercase target role) -> 0 + flag role_mismatch + score capped at role_mismatch_max_score; else
  seniority_keywords hit (same skip) and years_experience known and < seniority_min_years -> 20; else old rules.
  role_mismatch_unless (2026-12-12): each group's keywords are skipped when the title also hits one of the group's
  `unless` keywords (frontend/ui words vs backend / full stack), checked with the same keyword-hit rule.
"""
from __future__ import annotations

import json
import math
import re
import unicodedata
from functools import lru_cache
from pathlib import Path
from typing import Any

RULES_PATH = Path(__file__).resolve().parents[1] / "shared" / "match_rules.json"
COMPONENT_KEYS = ["skills", "experience", "remote", "role", "employment", "benefits", "salary"]
# Mirrors rules["ineligible_flags"] in shared/match_rules.json (a test keeps them equal). `contractor` (1099 / B2B /
# freelance payroll) is ineligible since 2026-12-12; TS must read the same list.
INELIGIBLE_FLAGS = {"india_ineligible", "excluded_keyword", "bad_employment", "experience_gap", "scam_signal",
                    "contractor"}
EXPERIENCE_RE = re.compile(
    r"([0-9]+(?:\.[0-9]+)?)\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*([0-9]+(?:\.[0-9]+)?))?\s*(?:years|yrs|year)"
)
_ENTITIES = {"&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " "}


@lru_cache(maxsize=4)
def load_rules(path: str | None = None) -> dict[str, Any]:
    return json.loads(Path(path or RULES_PATH).read_text(encoding="utf-8"))


@lru_cache(maxsize=8192)
def _pattern(alias: str) -> re.Pattern[str]:
    return re.compile(r"(?<![a-z0-9+#])" + re.escape(alias.lower()) + r"(?![a-z0-9+#])")


def hit(text: str, alias: str) -> bool:
    return bool(alias) and _pattern(alias).search(text) is not None


def any_hit(text: str, aliases: list[str]) -> bool:
    return any(hit(text, a) for a in aliases)


def strip_html(text: str) -> str:
    text = re.sub(r"<[^>]*>", " ", text)
    return re.sub(r"&(?:amp|lt|gt|quot|#39|nbsp);", lambda m: _ENTITIES[m.group(0)], text)


def clean_text(text: str) -> str:
    """NFKC, tags stripped, the 6 entities decoded, lowercase, whitespace collapsed (TS `cleanText`)."""
    return re.sub(r"\s+", " ", strip_html(unicodedata.normalize("NFKC", text)).lower()).strip()


def job_text(job: dict[str, Any]) -> str:
    parts = [job.get("title") or "", job.get("description") or "",
             " ".join(job.get("tags") or []), " ".join(job.get("required_skills") or [])]
    return clean_text("\n".join(parts))


def title_text(job: dict[str, Any]) -> str:
    """Lowercase title for the role rules: NFKC + lowercase (TS `titleText`)."""
    return unicodedata.normalize("NFKC", job.get("title") or "").lower()


def _unknown(value: Any) -> bool:
    return value is None or value == "" or value == "unknown"


def _num(value: Any) -> float | None:
    return None if value is None or value == "" else float(value)


def _first_hit(text: str, ordered: list[tuple[str, list[str]]]) -> str:
    return next((name for name, aliases in ordered if any_hit(text, aliases)), "unknown")


def enrich(job: dict[str, Any], rules: dict[str, Any] | None = None, text: str | None = None) -> dict[str, Any]:
    """Return a copy of `job` with unknown/null fields filled from T."""
    rules = rules or load_rules()
    t = job_text(job) if text is None else text
    out = dict(job)
    if _unknown(out.get("remote_status")):
        out["remote_status"] = _first_hit(t, [("onsite", rules["onsite_keywords"]),
                                              ("hybrid", rules["hybrid_keywords"]),
                                              ("remote", rules["remote_keywords"])])
    if _unknown(out.get("india_eligibility")):
        out["india_eligibility"] = _first_hit(t, [("ineligible", rules["india_ineligible_keywords"]),
                                                  ("eligible", rules["india_eligible_keywords"])])
    if _unknown(out.get("employment_type")):
        out["employment_type"] = _first_hit(t, list(rules["employment_keywords"].items()))
    if _unknown(out.get("payroll_type")):
        out["payroll_type"] = _first_hit(t, [("contractor", rules["contractor_keywords"]),
                                             ("eor", rules["eor_keywords"]),
                                             ("india_entity", rules["india_entity_keywords"])])
    mn, mx = _num(out.get("min_experience")), _num(out.get("max_experience"))
    m = EXPERIENCE_RE.search(t) if (mn is None or mx is None) else None
    if m:
        if mn is None:
            mn = float(m.group(1))
        if mx is None and m.group(2):
            mx = float(m.group(2))
    out["min_experience"], out["max_experience"] = mn, mx
    return out


def alias_map(rules: dict[str, Any]) -> dict[str, str]:
    amap: dict[str, str] = {}
    for canon, aliases in rules["skills"].items():
        amap.setdefault(canon.lower(), canon)
        for a in aliases:
            amap.setdefault(a.lower(), canon)
    return amap


def canonical_skill(skill: str, rules: dict[str, Any] | None = None, amap: dict[str, str] | None = None) -> str:
    key = skill.strip().lower()
    return (amap or alias_map(rules or load_rules())).get(key, key)


def _status(score: float) -> str:
    return "match" if score >= 80 else ("partial" if score >= 40 else "mismatch")


def _c(score: float, detail: str, status: str | None = None) -> dict[str, Any]:
    return {"score": score, "status": status or _status(score), "detail": detail}


def _skills(t: str, job: dict, profile: dict, rules: dict) -> tuple[dict, list[str], list[str]]:
    j = {canon for canon, aliases in rules["skills"].items() if any_hit(t, aliases)}
    amap = alias_map(rules)
    j |= {canonical_skill(s, amap=amap) for s in job.get("required_skills") or [] if s and s.strip()}
    c = {canonical_skill(s, amap=amap) for s in profile.get("skills") or [] if s and s.strip()}
    c |= {imp for s in list(c) for imp in rules.get("implies", {}).get(s, [])}
    matched, missing = sorted(j & c), sorted(j - c)
    if not j:
        return _c(50, "No recognizable skills in the posting", "unknown"), matched, missing
    score = 100 * len(matched) / len(j)
    return _c(score, f"{len(matched)} of {len(j)} job skills match your profile"), matched, missing


def _experience(job: dict, profile: dict) -> dict:
    cand = _num(profile.get("years_experience"))
    mn, mx = _num(job.get("min_experience")), _num(job.get("max_experience"))
    if cand is None:
        return _c(50, "Your years of experience are not set", "unknown")
    if mn is None:
        return _c(50, "Required experience not stated", "unknown")
    rng = f"{mn:g}" + (f"-{mx:g}" if mx is not None else "+") + " years"
    if cand < mn:
        return _c(max(0.0, 100 - 25 * (mn - cand)), f"Asks {rng}; you have {cand:g}")
    if mx is None or cand <= mx + 1:
        return _c(100, f"Asks {rng}; you have {cand:g}")
    return _c(70, f"Asks {rng}; you have {cand:g} (overqualified)")


def _remote(job: dict, prefs: dict) -> dict:
    if job["india_eligibility"] == "ineligible":
        return _c(0, "Not open to candidates in India")
    mode = job["remote_status"]
    if mode == "unknown":
        return _c(50, "Work mode not stated", "unknown")
    if mode in (prefs.get("work_modes") or []):
        if job["india_eligibility"] == "eligible":
            return _c(100, f"{mode.capitalize()} and open to India")
        return _c(80, f"{mode.capitalize()}; India eligibility not stated")
    return _c(20, f"{mode.capitalize()} is not one of your work modes")


def _role_mismatch(title: str, prefs: dict, rules: dict, key: str) -> str | None:
    """First rules[key] keyword hit in the (lowercase) title that no target role contains, else None.
    A keyword inside one of the user's own target roles (e.g. target "Data Engineer") never counts."""
    targets = [r.strip().lower() for r in prefs.get("target_roles") or [] if r.strip()]
    skip = _unless_skipped(title, rules) if key == "role_mismatch_keywords" else set()
    return next((k for k in rules.get(key, [])
                 if k not in skip and hit(title, k) and not any(hit(r, k) for r in targets)), None)


def _unless_skipped(title: str, rules: dict) -> set[str]:
    """role_mismatch_unless groups: their keywords do not count when the title also hits one of the group's
    `unless` keywords (e.g. "Backend/Frontend Engineer", "Full Stack Frontend Developer" are not frontend-only)."""
    return {k for g in rules.get("role_mismatch_unless", []) if any_hit(title, g["unless"]) for k in g["keywords"]}


def _role(job: dict, prefs: dict, profile: dict, matched: list[str], rules: dict) -> dict:
    title = title_text(job)
    off = _role_mismatch(title, prefs, rules, "role_mismatch_keywords")
    if off:
        return _c(0, f'Title is a "{off}" role, not one of your target roles')
    cand, senior = _num(profile.get("years_experience")), _role_mismatch(title, prefs, rules, "seniority_keywords")
    need = rules.get("seniority_min_years", 0)
    if senior and cand is not None and cand < need:
        return _c(20, f'"{senior.capitalize()}" title usually needs {need}+ years; you have {cand:g}')
    if any(r.strip() and r.strip().lower() in title for r in prefs.get("target_roles") or []):
        return _c(100, "Title matches a target role")
    if any_hit(title, rules["role_words"]) and matched:
        return _c(60, "Developer/engineer role with overlapping skills")
    return _c(30, "Title does not match your target roles")


def _employment(job: dict, prefs: dict, rules: dict) -> dict:
    emp, pay = job["employment_type"], job["payroll_type"]
    if pay == "contractor" or emp in rules["bad_employment"]:
        return _c(0, "Contractor / internship / freelance engagement")
    if emp in (prefs.get("employment_types") or []):
        return _c(100, f"Employment type {emp} matches")
    if emp == "unknown":
        if pay in ("eor", "india_entity"):
            return _c(70, f"Employment type not stated; payroll via {pay}", "unknown")
        return _c(50, "Employment type not stated", "unknown")
    return _c(40, f"Employment type {emp} is not one you prefer")


def _benefits(t: str, rules: dict) -> dict:
    groups = [g for g, aliases in rules["benefit_keywords"].items() if any_hit(t, aliases)]
    if not groups:
        return _c(50, "No benefits mentioned", "unknown")
    return _c(min(100, 60 + 10 * len(groups)), "Mentions " + ", ".join(groups))


def _salary(job: dict, prefs: dict) -> dict:
    want = _num(prefs.get("salary_min"))
    smin, smax = _num(job.get("salary_min")), _num(job.get("salary_max"))
    jc, pc = job.get("salary_currency"), prefs.get("salary_currency")
    if want is None or (smin is None and smax is None) or (jc and pc and str(jc).upper() != str(pc).upper()):
        return _c(50, "Salary not comparable (missing or different currency)", "unknown")
    top = smax if smax is not None else smin
    if top >= want:
        return _c(100, "Salary range reaches your minimum")
    return _c(30, "Salary range is below your minimum")


def _flags(t: str, job: dict, profile: dict, prefs: dict, rules: dict) -> list[str]:
    cand, mn = _num(profile.get("years_experience")), _num(job.get("min_experience"))
    checks = {
        "india_ineligible": job["india_eligibility"] == "ineligible",
        "excluded_keyword": any(hit(t, k.strip().lower()) for k in prefs.get("excluded_keywords") or [] if k.strip()),
        "bad_employment": job["employment_type"] in rules["bad_employment"],
        "experience_gap": cand is not None and mn is not None and mn >= cand + 3,
        "short_notice": any_hit(t, rules["short_notice_patterns"]),
        "scam_signal": any_hit(t, rules["scam_keywords"]),
        "contractor": job["payroll_type"] == "contractor",
        "role_mismatch": _role_mismatch(title_text(job), prefs, rules, "role_mismatch_keywords")
        is not None,
    }
    return sorted(name for name, on in checks.items() if on)


def score_of(components: dict[str, dict], prefs: dict, rules: dict) -> int:
    weights = prefs.get("weights") or rules["weights"]
    total = acc = 0.0
    for key in rules["weights"]:
        w = float(weights.get(key, 0) or 0)
        total += w
        acc += w * components[key]["score"]
    return 0 if total <= 0 else math.floor(acc / total + 0.5)


def category_of(score: int, rules: dict) -> str:
    return next(c["id"] for c in rules["categories"] if score >= c["min"])


_FLAG_TEXT = {
    "india_ineligible": "Not open to candidates based in India",
    "excluded_keyword": "Contains one of your excluded keywords",
    "bad_employment": "Internship / freelance engagement",
    "experience_gap": "Requires 3+ more years than you have",
    "short_notice": "Asks for immediate / short-notice joiners",
    "scam_signal": "Mentions fees or deposits (possible scam)",
    "contractor": "Contractor engagement (no employee benefits)",
    "role_mismatch": "Not a developer role you target (score capped at Low)",
}


def _reasons(comps: dict, flags: list[str], matched: list[str]) -> tuple[list[str], list[str]]:
    apply = [f"Skills you have: {', '.join(matched)}"] if matched else []
    apply += [c["detail"] for k, c in comps.items() if k != "skills" and c["status"] == "match"]
    avoid = [_FLAG_TEXT[f] for f in flags]
    avoid += [c["detail"] for c in comps.values() if c["status"] == "mismatch" and c["detail"] not in avoid]
    return apply, avoid


def _next_action(score: int, ineligible: bool, flags: list[str]) -> str:
    if ineligible:
        return "Skip: " + _FLAG_TEXT[next(f for f in flags if f in INELIGIBLE_FLAGS)]
    note = " Confirm the notice-period requirement first." if "short_notice" in flags else ""
    if score >= 85:
        return "Apply now: tailor your resume to the matched skills." + note
    if score >= 70:
        return "Shortlist: review the missing skills, then apply." + note
    if score >= 50:
        return "Review the details (unknowns) before deciding." + note
    return "Low priority: apply only if the company interests you." + note


def match(job: dict[str, Any], profile: dict[str, Any], prefs: dict[str, Any],
          rules: dict[str, Any] | None = None) -> dict[str, Any]:
    """Enrich + score one job. Returns {enriched, score, category, ineligible, flags, matched_skills,
    missing_skills, components, breakdown}; `breakdown` is what goes into job_matches.breakdown."""
    rules = rules or load_rules()
    t = job_text(job)
    e = enrich(job, rules, t)
    skills, matched, missing = _skills(t, e, profile, rules)
    comps = {
        "skills": skills,
        "experience": _experience(e, profile),
        "remote": _remote(e, prefs),
        "role": _role(e, prefs, profile, matched, rules),
        "employment": _employment(e, prefs, rules),
        "benefits": _benefits(t, rules),
        "salary": _salary(e, prefs),
    }
    flags = _flags(t, e, profile, prefs, rules)
    score = score_of(comps, prefs, rules)
    if "role_mismatch" in flags:  # e.g. "Manager, Software Engineering": never above Low, whatever the skills
        score = min(score, int(rules["role_mismatch_max_score"]))
    ineligible = any(f in INELIGIBLE_FLAGS for f in flags)
    apply, avoid = _reasons(comps, flags, matched)
    breakdown = {"components": comps, "matched_skills": matched, "missing_skills": missing, "flags": flags,
                 "reasons_apply": apply, "reasons_avoid": avoid, "next_action": _next_action(score, ineligible, flags)}
    return {"enriched": e, "score": score, "category": category_of(score, rules), "ineligible": ineligible,
            "flags": flags, "matched_skills": matched, "missing_skills": missing, "components": comps,
            "breakdown": breakdown}
