"""Rule-based cover letter: master facts only, three short paragraphs."""

import json
import re
from pathlib import Path

import pytest

from resume.cover_letter import cover_letter_rules, matched_skills

FIXTURE = Path(__file__).parent / "fixtures" / "resume_render_sample.json"
# Technologies a JD might ask for; the letter may only name the ones the master has.
TECH_VOCAB = ["Java", "Spring Boot", "Microservices", "REST APIs", "PostgreSQL", "Kafka", "Docker", "JUnit", "Git",
              "Kubernetes", "AWS", "Python", "React", "Go", "Golang", "Terraform", "MongoDB", "GraphQL", "Redis"]


@pytest.fixture()
def master() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


@pytest.fixture()
def job() -> dict:
    return {"company_name": "Demo Corp", "title": "Senior Java Engineer",
            "description": "Java, Spring Boot, Kafka, Kubernetes, AWS, Terraform, Python and Redis required. 7+ years.",
            "required_skills": ["Kubernetes", "Java"]}


def has(text: str, term: str) -> bool:
    return re.search(r"(?<![A-Za-z0-9+#])" + re.escape(term) + r"(?![A-Za-z0-9+#])", text, re.I) is not None


def body_paragraphs(letter: str) -> list[str]:
    parts = letter.split("\n\n")
    return parts[1:-1]  # minus greeting and sign-off


def test_three_short_paragraphs(master, job):
    letter = cover_letter_rules(master, job, {"keywords": ["Java", "Kafka"]})
    paras = body_paragraphs(letter)
    assert len(paras) == 3
    assert all(len(p) < 450 for p in paras)
    assert letter.startswith("Dear Hiring Team at Demo Corp,")
    assert letter.endswith("Regards,\nAlex Demo")
    assert "Senior Java Engineer" in paras[0]


def test_no_skill_outside_master(master, job):
    analysis = {"keywords": ["Java", "Kubernetes", "AWS", "Terraform"], "required": ["Python"], "preferred": ["Redis"]}
    letter = cover_letter_rules(master, job, analysis)
    master_text = json.dumps(master)
    for term in TECH_VOCAB:
        if has(letter.replace("Demo Corp", ""), term):
            assert has(master_text, term), f"letter names {term!r} which is not in the master"
    assert has(letter, "Java") and has(letter, "Kafka")


def test_no_numbers_not_in_master(master, job):
    letter = cover_letter_rules(master, job, {"keywords": ["Java"]})
    master_text = json.dumps(master)
    for num in re.findall(r"\d+", letter):
        assert num in master_text  # e.g. the JD's "7+ years" never leaks in as a claim


def test_matched_skills_use_master_spelling_and_order(master):
    job = {"title": "Dev", "description": "we use postgresql and JAVA", "required_skills": []}
    assert matched_skills(master, job, {"keywords": [{"name": "docker"}]}) == ["Java", "PostgreSQL", "Docker"]


def test_falls_back_to_core_skills_when_nothing_matches(master):
    letter = cover_letter_rules(master, {"company_name": "Acme", "title": "Rust Engineer",
                                         "description": "Rust and Elixir."}, {})
    assert "My core skills are Java, Spring Boot, Microservices, REST APIs and PostgreSQL." in letter
    assert not has(letter, "Rust and") and not has(letter, "Elixir")


def test_minimal_master_and_job():
    letter = cover_letter_rules({"name": "", "skills": [], "experience": []}, {}, None)
    assert letter.startswith("Dear Hiring Team,")
    assert len(body_paragraphs(letter)) == 2  # opening + closing; no evidence to cite


def test_validator_accepts_rules_letter(master, job):
    validate = pytest.importorskip("resume.validate")
    letter = cover_letter_rules(master, job, {"keywords": ["Java", "Kubernetes"]})
    assert validate.validate_cover_letter(master, letter) == []
