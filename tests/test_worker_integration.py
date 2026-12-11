"""Worker with the real ai/ + resume.analyze/tailor modules and their MockProvider (offline)."""

import json
from pathlib import Path

import pytest

provider_mod = pytest.importorskip("ai.provider")
usage_mod = pytest.importorskip("ai.usage")
pytest.importorskip("resume.tailor")
pytest.importorskip("resume.analyze")

from resume.store import MemoryStore  # noqa: E402
from resume.worker import Pipeline, run  # noqa: E402

FIXTURE = Path(__file__).parent / "fixtures" / "resume_render_sample.json"
UID = "22222222-2222-4222-8222-222222222222"


def store_with(n=1, daily_limit=50) -> MemoryStore:
    master = json.loads(FIXTURE.read_text(encoding="utf-8"))
    jobs = [{"id": f"job-{i}", "user_id": UID, "company_name": "Demo Corp", "title": "Java Backend Engineer",
             "description": "Java, Spring Boot, PostgreSQL and Kafka. Kubernetes is a plus."} for i in range(n)]
    reqs = [{"id": f"req-{i}", "user_id": UID, "job_id": f"job-{i}", "base_resume_id": "res-1"} for i in range(n)]
    return MemoryStore(requests=reqs, jobs=jobs, resumes=[{"id": "res-1", "user_id": UID, "structured": master}],
                       settings={UID: {"ai_provider": "mock", "ai_daily_request_limit": daily_limit}},
                       profiles={UID: {"skills": master["skills"], "years_experience": 3}},
                       preferences={UID: {"target_roles": ["Java Backend Engineer"], "work_modes": ["remote"]}})


def ai_response(master: dict) -> dict:
    tailored = dict(master)
    tailored["skills"] = ["Kafka", *[s for s in master["skills"] if s != "Kafka"]]
    return {"resume": tailored}


def test_real_modules_ai_path_and_usage_and_cache():
    store = store_with(n=2)
    master = store.resumes["res-1"]["structured"]
    mock = provider_mod.MockProvider(responses={"tailor": ai_response(master)})
    out = run(store, 5, Pipeline(get_provider=lambda settings: mock))
    assert [o["status"] for o in out] == ["done", "done"]
    v1, v2 = store.versions
    assert v1["generator"] == "ai" and v1["ai_model"] == "mock-1" and v1["validation"]["ok"] is True
    assert v1["content"]["skills"][0] == "Kafka" and v1["status"] == "draft"
    assert v1["cover_letter"]  # AI gave none -> rules letter
    assert sum(r["requests"] for r in store.usage.values()) == 1  # same JD + resume: 2nd from ai_cache
    assert len(mock.calls) == 1 and len(store.cache) == 1


def test_real_modules_quota_paused():
    store = store_with(daily_limit=0)
    mock = provider_mod.MockProvider(responses={"tailor": {}})
    out = run(store, 5, Pipeline(get_provider=lambda settings: mock))
    assert out[0]["status"] == "done" and out[0]["quota_paused"] is True
    ver = store.versions[0]
    assert ver["generator"] == "rules" and not mock.calls
    assert any("budget" in n for n in ver["jd_analysis"]["notes"])


def test_real_modules_rules_only():
    store = store_with()
    out = run(store, 5, Pipeline(get_provider=lambda settings: None))
    assert out[0]["status"] == "done" and store.versions[0]["generator"] == "rules"
    assert store.versions[0]["keyword_coverage"]["pct"] >= 50
    assert 0 <= store.versions[0]["estimated_score"] <= 100  # real matching.engine.match
