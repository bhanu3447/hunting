"""Generate shared/match_vectors.json (Python/TS parity cases). Run: python -m matching.gen_vectors
Inputs are plain dicts with jobs-table / candidate_profiles / job_preferences field names.
Component scores are raw floats: compare with a tolerance of 1e-9."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from matching.engine import match

OUT = Path(__file__).resolve().parents[1] / "shared" / "match_vectors.json"
ENRICHED_KEYS = ["remote_status", "india_eligibility", "employment_type", "payroll_type",
                 "min_experience", "max_experience"]

JOB_DEFAULTS: dict[str, Any] = {
    "source": "manual", "source_job_id": None, "company_name": "Acme", "company_website": None,
    "title": "Java Developer", "description": "", "required_skills": [], "min_experience": None,
    "max_experience": None, "salary_min": None, "salary_max": None, "salary_currency": None,
    "location": None, "remote_status": "unknown", "india_eligibility": "unknown",
    "employment_type": "unknown", "payroll_type": "unknown", "posted_at": None, "apply_url": None,
    "tags": [], "is_expired": False,
}
PROFILE = {"skills": ["Java", "Spring Boot", "Microservices", "REST", "SQL", "Angular", "Git", "Kafka"],
           "years_experience": 3, "notice_period_days": 30}
PREFS: dict[str, Any] = {
    "target_roles": ["Java Developer", "Backend Engineer"], "min_experience": 2, "max_experience": 5,
    "work_modes": ["remote"], "employment_types": ["full_time", "permanent"], "locations": ["India"],
    "salary_min": None, "salary_currency": None, "excluded_keywords": [], "weights": None,
}


def case(name: str, job: dict | None = None, profile: dict | None = None, prefs: dict | None = None) -> dict:
    return {"name": name, "job": {**JOB_DEFAULTS, **(job or {})},
            "profile": {**PROFILE, **(profile or {})}, "prefs": {**PREFS, **(prefs or {})}}


CASES = [
    case("us_based_applicants_only_ineligible", {"title": "Java Developer", "location": "Remote",
         "description": "US based applicants only. $123,696-$254,667 USD. Java, Spring Boot."}),
    case("perfect_remote_india_java", {
        "title": "Senior Java Developer",
        "description": "Fully remote, open to candidates in India via our Indian payroll entity. Full-time. "
                       "2-5 years of experience with Java, Spring Boot, microservices, REST APIs and Kafka. "
                       "Benefits: provident fund, health insurance, paid leave, laptop.",
        "tags": ["java", "spring boot"]}),
    case("javascript_not_java_boundary", {
        "title": "JavaScript Developer",
        "description": "Remote. Build UIs with JavaScript and React; write tests. Node.js nice to have. 3+ years.",
        "tags": ["javascript"]}),
    case("us_only", {
        "title": "Backend Engineer (Java)",
        "description": "Remote, US only. Must be authorized to work in the US. "
                       "Java, Spring, SQL. 3-6 years. Full-time."}),
    case("contractor_1099", {
        "title": "Java Developer",
        "description": "Remote 1099 contract role. Java, Spring Boot, REST. 2+ years."}),
    case("internship", {
        "title": "Software Engineering Intern",
        "description": "Remote internship for students. Java and SQL basics. Stipend."}),
    case("experience_gap", {
        "title": "Principal Java Engineer",
        "description": "Remote (India). 8+ years building Java microservices with Kafka. Full-time permanent role."}),
    case("short_notice", {
        "title": "Java Developer",
        "description": "Remote, India. Immediate joiners only. Java, Spring Boot, SQL. 2 to 4 yrs. Full time."}),
    case("scam_fee", {
        "title": "Java Developer - Work From Home",
        "description": "Work from home. Pay a registration fee of 2000 INR to get started. Java."}),
    case("unknown_everything", {"title": "Team Member", "description": "Join our growing team."},
         profile={"skills": [], "years_experience": None, "notice_period_days": None}),
    case("hybrid_when_only_remote_wanted", {
        "title": "Java Developer", "location": "Bengaluru",
        "description": "Hybrid role in Bengaluru, India. Java, Spring Boot, Angular. 3-5 years. Permanent."}),
    case("custom_weights", {
        "title": "Java Developer",
        "description": "Remote. Java, Spring Boot, Kafka, Kubernetes, Docker. 4-6 years. Full-time."},
         prefs={"weights": {"skills": 50, "experience": 10, "remote": 30, "role": 10,
                            "employment": 0, "benefits": 0, "salary": 0}}),
    case("salary_below_pref", {
        "title": "Java Developer", "salary_min": 800000, "salary_max": 1200000, "salary_currency": "INR",
        "description": "Remote, India. Java, Spring Boot, SQL. 2-4 years. Full-time."},
         prefs={"salary_min": 1500000, "salary_currency": "INR"}),
    case("salary_above_pref", {
        "title": "Java Developer", "salary_min": 1800000, "salary_max": None, "salary_currency": "inr",
        "description": "Remote, India. Java, Spring Boot, SQL. 2-4 years. Full-time."},
         prefs={"salary_min": 1500000, "salary_currency": "INR"}),
    case("salary_currency_differs", {
        "title": "Java Developer", "salary_min": 90000, "salary_max": 120000, "salary_currency": "USD",
        "description": "Remote, India. Java. 2-4 years. Full-time."},
         prefs={"salary_min": 1500000, "salary_currency": "INR"}),
    case("excluded_keyword", {
        "title": "Java Developer",
        "description": "Remote. Java backend for our crypto exchange. 2-5 years. Full-time."},
         prefs={"excluded_keywords": ["Crypto", " "]}),
    case("source_fields_not_overwritten_and_required_skills", {
        "title": "Backend Engineer", "remote_status": "onsite", "india_eligibility": "eligible",
        "employment_type": "full_time", "min_experience": 1, "max_experience": None,
        "required_skills": ["SpringBoot", "PostgreSQL", "Elixir", " "],
        "description": "Remote friendly team. 5-7 years. Contract."}),
    # Role rule (2026-12-12, KB §4): off-target title keywords -> role 0 + role_mismatch + cap at Low;
    # staff/principal/lead/architect titles with years < seniority_min_years -> role 20.
    case("role_mismatch_manager_capped", {
        "title": "Manager, Software Engineering (Payments)",
        "description": "Remote, India. Full-time. Lead a team building Java, Spring Boot, Kafka microservices."},
         prefs={"target_roles": ["Java Developer", "Software Engineer", "Backend Engineer"]}),
    case("role_mismatch_data_engineer", {
        "title": "Senior Data Engineer",
        "description": "Remote. Java, Kafka, SQL, Python pipelines. 4+ years. Full-time."}),
    case("role_mismatch_mobile_android", {
        "title": "Senior Android Software Engineer",
        "description": "Remote. Kotlin, Java, REST. Full-time."},
         prefs={"target_roles": ["Software Engineer"]}),
    # 2026-12-12: "Frontend Software Engineer" scored Excellent live; bare frontend words now count unless the
    # title also says backend / full stack (role_mismatch_unless).
    case("role_mismatch_frontend_software_engineer", {
        "title": "Frontend Software Engineer",
        "description": "Remote, India. Full-time. Java, Spring Boot, REST, Angular, TypeScript. 2-5 years."}),
    case("role_mismatch_frontend_suffix", {
        "title": "Senior Software Engineer - Frontend",
        "description": "Remote. Angular, TypeScript, Java, REST. Full-time."},
         prefs={"target_roles": ["Software Engineer"]}),
    case("role_mismatch_unless_backend_frontend", {
        "title": "Backend/Frontend Engineer",
        "description": "Remote, India. Java, Spring Boot, Angular. 3-5 years. Full-time."}),
    case("role_mismatch_unless_full_stack_frontend", {
        "title": "Full Stack Developer (Java + React frontend)",
        "description": "Remote, India. Java, Spring Boot, React. 3-5 years. Full-time."}),
    case("role_mismatch_skipped_when_target_role_has_keyword", {
        "title": "Data Engineer (Java)",
        "description": "Remote. Java, Kafka, SQL. 3-5 years. Full-time."},
         prefs={"target_roles": ["Data Engineer"]}),
    case("seniority_staff_without_years", {
        "title": "Staff Software Engineer",
        "description": "Remote. Java, Spring Boot, microservices. Full-time."},
         prefs={"target_roles": ["Java Developer", "Software Engineer"]}),
    case("seniority_unknown_years_not_negative", {
        "title": "Lead Java Developer",
        "description": "Remote. Java, Spring Boot. Full-time."},
         profile={"years_experience": None}),
    case("java_backend_titles_keep_full_role_score", {
        "title": "Software Engineer (Java) - Backend Spring Boot",
        "description": "Remote, India. Java, Spring Boot, REST, SQL. 2-5 years. Full-time."},
         prefs={"target_roles": ["Java Developer", "Software Engineer", "Spring Boot Developer"]}),
    # NFKC (2026-12-12): math-bold/italic and fullwidth letters/digits in LinkedIn-style posts must still hit.
    case("unicode_math_bold_nfkc", {
        "title": "\U0001d5dd\U0001d5ee\U0001d603\U0001d5ee Developer",  # math-bold "Java"
        "description": "\U0001d5e5\U0001d5f2\U0001d5fa\U0001d5fc\U0001d601\U0001d5f2, India. "  # "Remote"
                       "\U0001d5dd\U0001d5ee\U0001d603\U0001d5ee, \U0001d61a\U0001d631\U0001d633\U0001d62a"
                       "\U0001d62f\U0001d628 \U0001d609\U0001d630\U0001d630\U0001d635, "  # Java, italic Spring Boot
                       "\uff2b\uff41\uff46\uff4b\uff41. \U0001d7ef-\U0001d7f1 years. "  # fullwidth Kafka, bold 3-5
                       "\U0001d5e6\U0001d5ee\U0001d5f9\U0001d5ee\U0001d5ff\U0001d606: health insurance. Full-time."}),
    case("html_entities_and_half_up_rounding", {
        "title": "Platform Specialist",
        "description": "<p>We use <b>Java</b> &amp; Go&nbsp;(golang). 4 years required.</p>"},
         prefs={"weights": {"skills": 0, "experience": 1, "remote": 0, "role": 1,
                            "employment": 0, "benefits": 0, "salary": 0}}),
]


def build() -> list[dict]:
    vectors = []
    for c in CASES:
        r = match(c["job"], c["profile"], c["prefs"])
        expected = {
            "enriched": {k: r["enriched"][k] for k in ENRICHED_KEYS},
            "score": r["score"], "category": r["category"], "ineligible": r["ineligible"], "flags": r["flags"],
            "matched_skills": r["matched_skills"], "missing_skills": r["missing_skills"],
            "components": {k: v["score"] for k, v in r["components"].items()},
        }
        vectors.append({**c, "expected": expected})
    return vectors


def render() -> str:
    return json.dumps(build(), indent=2, ensure_ascii=False) + "\n"


def main() -> None:
    OUT.write_text(render(), encoding="utf-8", newline="\n")
    print(f"wrote {len(CASES)} vectors to {OUT}")


if __name__ == "__main__":
    main()
