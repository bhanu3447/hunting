"""Rule-based job description analysis (no AI). Shares skill aliases with shared/match_rules.json."""

from __future__ import annotations

import html
import json
import re
from functools import lru_cache
from pathlib import Path

RULES_PATH = Path(__file__).resolve().parents[1] / "shared" / "match_rules.json"

# Tech nouns not in match_rules.json skills (lowercase; matched with the same boundaries).
EXTRA_TECH = [
    "graphql", "grpc", "terraform", "ansible", "azure", "gcp", "google cloud", "linux", "unix", "bash",
    "rabbitmq", "activemq", "elasticsearch", "opensearch", "kibana", "grafana", "prometheus", "splunk",
    "rust", "c++", "c#", ".net", "scala", "php", "ruby", "rails", "django", "flask", "fastapi", "spark",
    "hadoop", "airflow", "snowflake", "dynamodb", "cassandra", "nginx", "maven", "gradle", "swagger",
    "openapi", "oauth", "jwt", "websocket", "websockets", "sonarqube", "selenium", "cypress", "vue",
    "svelte", "next.js", "nestjs", "tomcat", "jboss", "camunda", "keycloak", "soap", "xml", "json",
    "jira", "helm", "openshift", "lambda", "s3", "ec2", "gcp", "bigquery", "agile", "scrum", "tdd",
]

_HEADINGS = {
    "preferred": ["nice to have", "nice-to-have", "good to have", "preferred", "bonus", "pluses", "plus points",
                  "desirable", "would be great"],
    "required": ["requirements", "required", "must have", "must-have", "qualifications", "what you need",
                 "what we're looking for", "what we are looking for", "you have", "you bring", "skills",
                 "who you are", "mandatory", "requirement"],
    "responsibilities": ["responsibilities", "what you'll do", "what you will do", "your role", "the role",
                         "duties", "you will", "day to day", "day-to-day", "key responsibilities"],
}
_INLINE_PREFERRED = re.compile(r"\b(nice to have|good to have|is a plus|are a plus|a plus|preferred|bonus)\b")
_YEARS = re.compile(r"(\d+(?:\.\d+)?)\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(?:years|yrs|year)")
_BULLET = re.compile(r"^\s*(?:[-*•·●▪◦]|\d+[.)])\s*")


@lru_cache(maxsize=1)
def rules() -> dict:
    return json.loads(RULES_PATH.read_text(encoding="utf-8"))


@lru_cache(maxsize=4096)
def _pat(alias: str) -> re.Pattern[str]:
    return re.compile(r"(?<![a-z0-9+#])" + re.escape(alias) + r"(?![a-z0-9+#])")


def has_term(text_lower: str, term: str) -> bool:
    return _pat(term.lower()).search(text_lower) is not None


def _first_pos(text_lower: str, aliases: list[str]) -> int:
    best = -1
    for a in aliases:
        m = _pat(a.lower()).search(text_lower)
        if m and (best < 0 or m.start() < best):
            best = m.start()
    return best


def find_terms(text: str) -> list[str]:
    """Canonical skills + EXTRA_TECH terms present in text, in order of first appearance."""
    t = text.lower()
    hits: list[tuple[int, str]] = []
    for canon, aliases in rules()["skills"].items():
        p = _first_pos(t, aliases)
        if p >= 0:
            hits.append((p, canon))
    seen = {c for _, c in hits}
    for term in dict.fromkeys(EXTRA_TECH):
        if term not in seen:
            p = _first_pos(t, [term])
            if p >= 0:
                hits.append((p, term))
    return [c for _, c in sorted(hits)]


def canonical_skill(name: str) -> str:
    """Alias -> canonical skill (match_rules.json); else lowercase trimmed."""
    n = " ".join(str(name).lower().split())
    for canon, aliases in rules()["skills"].items():
        if n == canon or n in aliases:
            return canon
    return n


def strip_html(text: str) -> str:
    text = re.sub(r"<\s*(br|/p|/li|/h\d|/div)\s*/?>", "\n", text or "", flags=re.I)
    text = re.sub(r"<\s*li[^>]*>", "\n- ", text, flags=re.I)
    return html.unescape(re.sub(r"<[^>]+>", " ", text))


def job_text(job: dict) -> str:
    parts = [job.get("title") or "", strip_html(job.get("description") or "")]
    for k in ("tags", "required_skills"):
        v = job.get(k)
        if isinstance(v, list):
            parts.append(", ".join(map(str, v)))
        elif v:
            parts.append(str(v))
    return "\n".join(parts)


def _heading(line: str) -> str | None:
    raw = line.strip().lstrip("#").strip()
    colon = raw.endswith(":")
    s = raw.lower().rstrip(":").strip()
    if not s or len(s) > 60 or (_BULLET.match(line) and not colon):
        return None
    short = len(s.split()) <= 4
    for section, words in _HEADINGS.items():
        for w in words:
            if s == w or (short and s.startswith(w)) or (colon and w in s):
                return section
    return None


def _seniority(title: str, years_min: float | None) -> str:
    t = title.lower()
    if re.search(r"\b(senior|sr\.?|lead|staff|principal|architect)\b", t):
        return "senior"
    if re.search(r"\b(junior|jr\.?|entry|graduate|fresher|intern|trainee|associate)\b", t):
        return "junior"
    if re.search(r"\b(mid|intermediate|ii)\b", t):
        return "mid"
    if years_min is None:
        return "unknown"
    return "senior" if years_min >= 5 else "mid" if years_min >= 2 else "junior"


def _num(s: str | None) -> float | int | None:
    if s is None:
        return None
    f = float(s)
    return int(f) if f.is_integer() else f


def analyze_jd(job: dict) -> dict:
    """{keywords, required, preferred, responsibilities, seniority, years:{min,max}}."""
    desc = strip_html(job.get("description") or "")
    section = None
    req_text, pref_text, other_text = [], [], [job.get("title") or ""]
    responsibilities: list[str] = []
    for raw in desc.splitlines():
        if not raw.strip():
            continue
        h = _heading(raw)
        if h:
            section = h
            continue
        line = _BULLET.sub("", raw).strip()
        if section == "preferred" or _INLINE_PREFERRED.search(line.lower()):
            pref_text.append(line)
        elif section == "required":
            req_text.append(line)
        else:
            other_text.append(line)
            if section == "responsibilities" and len(line) > 3:
                responsibilities.append(line)
    for k in ("required_skills", "tags"):
        v = job.get(k)
        if v:
            (req_text if k == "required_skills" else other_text).append(
                ", ".join(map(str, v)) if isinstance(v, list) else str(v)
            )
    keywords = find_terms(job_text(job))
    preferred_only = set(find_terms("\n".join(pref_text))) - set(find_terms("\n".join(req_text + other_text)))
    required = [k for k in keywords if k not in preferred_only]
    preferred = [k for k in keywords if k in preferred_only]
    m = _YEARS.search(job_text(job).lower())
    years = {"min": _num(m.group(1)) if m else None, "max": _num(m.group(2)) if m else None}
    return {
        "keywords": keywords,
        "required": required,
        "preferred": preferred,
        "responsibilities": responsibilities[:15],
        "seniority": _seniority(job.get("title") or "", years["min"]),
        "years": years,
    }
