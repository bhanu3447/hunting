import json
import math

import pytest

from matching import gen_vectors
from matching.engine import COMPONENT_KEYS, enrich, hit, job_text, load_rules, match

VECTORS = json.loads(gen_vectors.OUT.read_text(encoding="utf-8"))


def test_vectors_file_is_up_to_date():
    assert gen_vectors.OUT.read_text(encoding="utf-8") == gen_vectors.render(), "run python -m matching.gen_vectors"


def test_vectors_cover_required_cases():
    names = {v["name"] for v in VECTORS}
    assert len(VECTORS) >= 15
    for needle in ["perfect", "javascript", "us_only", "contractor", "internship", "experience_gap", "short_notice",
                   "scam", "unknown", "hybrid", "custom_weights", "salary_below", "salary_above", "excluded"]:
        assert any(needle in n for n in names), needle


@pytest.mark.parametrize("vec", VECTORS, ids=[v["name"] for v in VECTORS])
def test_engine_reproduces_vector(vec):
    r = match(vec["job"], vec["profile"], vec["prefs"])
    exp = vec["expected"]
    assert {k: r["enriched"][k] for k in exp["enriched"]} == exp["enriched"]
    assert (r["score"], r["category"], r["ineligible"], r["flags"]) == (
        exp["score"], exp["category"], exp["ineligible"], exp["flags"])
    assert (r["matched_skills"], r["missing_skills"]) == (exp["matched_skills"], exp["missing_skills"])
    for k in COMPONENT_KEYS:
        assert math.isclose(r["components"][k]["score"], exp["components"][k], abs_tol=1e-9)


def by_name(name):
    return next(v for v in VECTORS if v["name"] == name)

    # skills 6/6 ("spring boot" implies "spring"); benefits 4 groups -> 100; salary unknown 50
    # (35*100 + 20*100 + 15*100 + 10*100 + 10*100 + 5*100 + 5*50) / 100 = 97.5 -> 98
    # skills 5/6 (spring is hit inside "spring boot") = 83.33; benefits 4 groups -> 100; salary unknown 50
    # (35*83.333 + 20*100 + 15*100 + 10*100 + 10*100 + 5*100 + 5*50) / 100 = 91.67 -> 92
    e = by_name("perfect_remote_india_java")["expected"]
    assert e["score"] == 98 and e["category"] == "excellent"
    assert e["components"]["benefits"] == 100 and e["enriched"]["payroll_type"] == "india_entity"


def test_hand_checked_us_only():
    # skills 3/3 (spring boot implies spring), remote 0: (3500 + 2000 + 0 + 1000 + 1000 + 250 + 250) / 100 = 80
    e = by_name("us_only")["expected"]
    assert (e["score"], e["ineligible"], e["flags"]) == (80, True, ["india_ineligible"])


def test_hand_checked_half_up_rounding():
    assert by_name("custom_weights")["expected"]["score"] == 75
    # (75 + 30) / 2 = 52.5 -> 53
    assert by_name("html_entities_and_half_up_rounding")["expected"]["score"] == 53


def test_unknown_everything_is_not_negative():
    v = by_name("unknown_everything")
    r = match(v["job"], v["profile"], v["prefs"])
    assert r["score"] == 48 and not r["ineligible"] and r["flags"] == []
    assert r["breakdown"]["reasons_avoid"] == ["Title does not match your target roles"]
    assert all(c["status"] == "unknown" for k, c in r["components"].items() if k != "role")


@pytest.mark.parametrize("text,alias,expected", [
    ("javascript developer", "java", False), ("java, spring", "java", True), ("write tests", "ts", False),
    ("react + ts.", "ts", True), ("c++ dev", "c", False), ("ci/cd pipelines", "ci/cd", True),
    ("node.js", "node", True), ("nodejs", "node", False), ("java8", "java", False), ("#java", "java", False),
    ("100% remote", "100% remote", True), ("pl/sql", "sql", True),
])
def test_keyword_boundaries(text, alias, expected):
    assert hit(text, alias) is expected


def test_job_text_strips_html_and_collapses_whitespace():
    t = job_text({"title": "Java  Dev", "description": "<p>A&amp;B</p>\n\n<br/>x", "tags": ["Kafka", "SQL"],
                  "required_skills": ["Go"]})
    assert t == "java dev a&b x kafka sql go"


MATH_BOLD_SALARY = "\U0001d5e6\U0001d5ee\U0001d5f9\U0001d5ee\U0001d5ff\U0001d606"  # "𝗦𝗮𝗹𝗮𝗿𝘆"
MATH_BOLD_JAVA = "\U0001d5dd\U0001d5ee\U0001d603\U0001d5ee"  # "𝗝𝗮𝘃𝗮"


def test_job_text_nfkc_folds_math_bold_and_fullwidth():
    fullwidth_kafka = "\uff2b\uff41\uff46\uff4b\uff41"
    desc = f"{MATH_BOLD_SALARY}: {fullwidth_kafka}, \U0001d7f0+ years"
    t = job_text({"title": f"{MATH_BOLD_JAVA} Dev", "description": desc})
    assert t == "java dev salary: kafka, 4+ years"
    e = enrich({"title": "Dev", "description": f"{MATH_BOLD_JAVA}. \U0001d7ef-\U0001d7f1 yrs. \U0001d5e5emote"})
    assert (e["min_experience"], e["max_experience"], e["remote_status"]) == (3, 5, "remote")


def test_role_title_is_nfkc_normalised():
    from matching.engine import title_text

    assert title_text({"title": f"Senior {MATH_BOLD_JAVA} Developer"}) == "senior java developer"
    prefs = {"target_roles": ["Java Developer"], "work_modes": ["remote"], "employment_types": ["full_time"]}
    r = match({"title": f"{MATH_BOLD_JAVA} Developer", "description": "Remote."}, {"skills": ["Java"]}, prefs,
              load_rules())
    assert r["breakdown"]["components"]["role"]["score"] == 100 and r["breakdown"]["matched_skills"] == ["java"]


def test_enrich_priority_and_only_unknown():
    e = enrich({"title": "Dev", "description": "Remote but hybrid in Pune, relocation required. 3 to 5 yrs"})
    assert e["remote_status"] == "onsite" and (e["min_experience"], e["max_experience"]) == (3, 5)
    e2 = enrich({"title": "Dev", "description": "remote", "remote_status": "hybrid", "min_experience": 4})
    assert e2["remote_status"] == "hybrid" and e2["min_experience"] == 4


def test_experience_regex_variants():
    for desc, mn, mx in [("5+ years", 5, None), ("2.5 - 4 years", 2.5, 4), ("3 plus yrs", 3, None),
                         ("4–6 years", 4, 6), ("1 year", 1, None), ("no number", None, None)]:
        e = enrich({"title": "x", "description": desc})
        assert (e["min_experience"], e["max_experience"]) == (mn, mx), desc


def test_experience_component_curve():
    prefs = by_name("unknown_everything")["prefs"]
    for cand, job_min, job_max, score in [(3, 2, 5, 100), (6, 2, 5, 100), (7, 2, 5, 70), (2, 3, None, 75),
                                          (0, 5, None, 0), (10, 3, None, 100)]:
        r = match({"title": "x", "min_experience": job_min, "max_experience": job_max},
                  {"skills": [], "years_experience": cand}, prefs)
        assert r["components"]["experience"]["score"] == score


def test_custom_weights_with_zero_total_and_missing_keys():
    v = by_name("perfect_remote_india_java")
    zero = match(v["job"], v["profile"], {**v["prefs"], "weights": {k: 0 for k in COMPONENT_KEYS}})
    assert zero["score"] == 0 and zero["category"] == "low"
    only_remote = match(v["job"], v["profile"], {**v["prefs"], "weights": {"remote": 1}})
    assert only_remote["score"] == 100
    empty = match(v["job"], v["profile"], {**v["prefs"], "weights": {}})
    assert empty["score"] == v["expected"]["score"]  # {} falls back to rules weights


def test_breakdown_shape():
    v = by_name("short_notice")
    b = match(v["job"], v["profile"], v["prefs"])["breakdown"]
    assert set(b) == {"components", "matched_skills", "missing_skills", "flags", "reasons_apply",
                      "reasons_avoid", "next_action"}
    assert set(b["components"]) == set(COMPONENT_KEYS)
    assert all(set(c) == {"score", "status", "detail"} for c in b["components"].values())
    assert "notice" in b["next_action"]
    json.dumps(b)


def test_ineligible_next_action_says_skip():
    v = by_name("scam_fee")
    assert match(v["job"], v["profile"], v["prefs"])["breakdown"]["next_action"].startswith("Skip")


def test_rules_categories_descending():
    mins = [c["min"] for c in load_rules()["categories"]]
    assert mins == sorted(mins, reverse=True) and mins[-1] == 0


def test_role_mismatch_caps_score_and_explains():
    v = by_name("role_mismatch_manager_capped")
    r = match(v["job"], v["profile"], v["prefs"])
    raw = sum(load_rules()["weights"][k] * r["components"][k]["score"] for k in COMPONENT_KEYS) / 100
    assert raw > 49 and r["score"] == load_rules()["role_mismatch_max_score"] == 49 and r["category"] == "low"
    assert r["flags"] == ["role_mismatch"] and not r["ineligible"]  # warning, not ineligible
    avoid = r["breakdown"]["reasons_avoid"]
    assert avoid[0].startswith("Not a developer role") and 'Title is a "manager" role' in avoid[1]
    assert r["breakdown"]["next_action"].startswith("Low priority")


@pytest.mark.parametrize("title,expected", [
    ("Manager, Software Engineering", "manager"), ("Senior Data Engineer", "data engineer"),
    ("QA Automation Engineer", "qa"), ("Senior DevOps Engineer", "devops"), ("Frontend Engineer", "frontend engineer"),
    ("iOS Developer", "ios"), ("Director of Engineering", "director"), ("Head of Platform", "head of"),
    ("Java Developer", None), ("Backend Engineer", None), ("Software Engineer (Java)", None),
    ("Spring Boot Developer", None), ("Software Engineer, Data Platform", None), ("Senior Java Developer", None),
    ("Frontend Software Engineer", "frontend software engineer"),
    ("Front-End Software Engineer II", "front-end software engineer"),
    ("Front End Software Developer", "front end software developer"), ("UI Software Engineer", "ui software engineer"),
    ("Senior Software Engineer - Frontend", "frontend"), ("Software Engineer, Front-End Platform", "front-end"),
])
def test_role_mismatch_keywords(title, expected):
    prefs = {"target_roles": ["Java Developer", "Software Engineer", "Backend Engineer", "Spring Boot Developer"]}
    r = match({"title": title}, {"skills": ["Java"], "years_experience": 3.5}, prefs)
    assert ("role_mismatch" in r["flags"]) is (expected is not None)
    if expected:
        assert r["components"]["role"] == {"score": 0, "status": "mismatch",
                                           "detail": f'Title is a "{expected}" role, not one of your target roles'}
    else:
        assert r["components"]["role"]["score"] == 100


@pytest.mark.parametrize("title", [
    "Backend/Frontend Engineer", "Full Stack (Java + React)", "Full-Stack Frontend Developer",
    "Java Backend + Frontend Developer", "Fullstack Software Engineer, Frontend", "Back End / Front End Developer",
])
def test_role_mismatch_unless_backend_or_full_stack(title):
    # role_mismatch_unless: a frontend/ui word next to backend / full stack is a mixed role, not frontend-only
    prefs = {"target_roles": ["Java Developer", "Backend Engineer"]}
    r = match({"title": title}, {"skills": ["Java"], "years_experience": 3.5}, prefs)
    assert "role_mismatch" not in r["flags"] and r["components"]["role"]["score"] > 0
    # the unless words only cancel their own group: other mismatch keywords still count
    assert "role_mismatch" in match({"title": f"Engineering Manager, {title}"}, {}, prefs)["flags"]


def test_role_mismatch_unless_groups_are_listed_keywords():
    rules = load_rules()
    for g in rules["role_mismatch_unless"]:
        assert set(g["keywords"]) <= set(rules["role_mismatch_keywords"]) and g["unless"]
        assert all(k == k.lower().strip() for k in g["keywords"] + g["unless"])


def test_seniority_title_needs_known_years_below_threshold():
    prefs = {"target_roles": ["Software Engineer"]}
    job = {"title": "Staff Software Engineer"}
    low = match(job, {"skills": [], "years_experience": 3.5}, prefs)["components"]["role"]
    assert (low["score"], low["status"]) == (20, "mismatch") and "6+ years; you have 3.5" in low["detail"]
    assert match(job, {"skills": [], "years_experience": 7}, prefs)["components"]["role"]["score"] == 100
    unknown = match(job, {"skills": [], "years_experience": None}, prefs)
    assert unknown["components"]["role"]["score"] == 100 and unknown["flags"] == []  # unknown is not negative
    # a seniority word inside the user's own target role is not held against them
    lead = match({"title": "Lead Java Developer"}, {"skills": [], "years_experience": 3}, {"target_roles": ["Lead"]})
    assert lead["components"]["role"]["score"] == 100


def test_role_rule_keys_in_rules():
    rules = load_rules()
    assert rules["role_mismatch_max_score"] < rules["categories"][2]["min"]  # capped below Partial
    assert all(k == k.lower().strip() for k in rules["role_mismatch_keywords"] + rules["seniority_keywords"])
