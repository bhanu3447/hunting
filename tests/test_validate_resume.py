import copy
import json
from pathlib import Path

import pytest

from resume.validate import validate

MASTER = json.loads((Path(__file__).parent / "fixtures" / "resume_master.json").read_text(encoding="utf-8"))


@pytest.fixture
def t():
    return copy.deepcopy(MASTER)


def _bad(tailored, needle):
    r = validate(MASTER, tailored)
    assert not r["ok"]
    assert any(needle in v for v in r["violations"]), r["violations"]


def test_identical_and_legit_reorder_pass(t):
    assert validate(MASTER, t) == {"ok": True, "violations": []}
    t["skills"] = list(reversed(t["skills"]))
    t["experience"][0]["bullets"].reverse()
    t["projects"].reverse()
    t["summary"] = "Senior Java Backend Engineer with 6+ years of experience. Relevant skills: Kafka, Java."
    t["experience"][1]["bullets"][1] = "Built REST APIs using Java 11, Hibernate and SQL"
    t["skills"][0] = "apache kafka"  # alias of a master skill
    assert validate(MASTER, t) == {"ok": True, "violations": []}


def test_new_employer(t):
    t["experience"].append({"company": "Fake Inc", "title": "Engineer", "start": "2017-01", "bullets": []})
    _bad(t, "new employer: Fake Inc")


def test_changed_dates(t):
    t["experience"][1]["start"] = "2017-07"
    _bad(t, "changed dates at Sample Systems")


def test_changed_title_and_order(t):
    t["experience"][0]["title"] = "Principal Engineer"
    _bad(t, "title changed")
    t2 = copy.deepcopy(MASTER)
    t2["experience"].reverse()
    _bad(t2, "employer order changed")


def test_new_skill(t):
    t["skills"].append("Rust")
    _bad(t, "new skill: Rust")


def test_invented_metric(t):
    t["experience"][0]["bullets"][0] = "Wrote Angular dashboards, improving response time by 40%"
    _bad(t, "invented number in summary/bullets: 40%")


def test_existing_metric_allowed(t):
    t["summary"] = "Cut batch time by 35% and raised coverage to 80%."
    assert validate(MASTER, t)["ok"]


def test_new_cert_and_degree(t):
    t["certifications"].append("AWS Solutions Architect")
    _bad(t, "new certification")
    t2 = copy.deepcopy(MASTER)
    t2["education"].append({"degree": "M.Tech", "institution": "Fake University", "year": "2020"})
    _bad(t2, "new/changed education")


def test_new_project_and_tech_in_prose(t):
    t["projects"].append({"name": "Secret Project", "bullets": ["x"]})
    _bad(t, "new project")
    t2 = copy.deepcopy(MASTER)
    t2["summary"] += " Expert in Kubernetes."
    _bad(t2, "new skill/technology mentioned in summary/bullets: kubernetes")


def test_name_contact_and_schema(t):
    t["name"] = "Someone Else"
    t["contact"]["email"] = "x@example.org"
    r = validate(MASTER, t)
    assert "name changed" in r["violations"] and "contact changed: email" in r["violations"]
    bad = copy.deepcopy(MASTER)
    del bad["experience"]
    _bad(bad, "schema: experience")
    assert not validate(MASTER, "nope")["ok"]


def test_implied_skill_allowed(t):
    t["skills"].append("Spring")  # master has Spring Boot; match_rules implies spring boot -> spring
    assert validate(MASTER, t)["ok"]
    t["summary"] += " Uses Spring daily."
    assert validate(MASTER, t)["ok"]
