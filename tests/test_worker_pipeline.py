"""Generation worker with MemoryStore and fake AI modules (independent of ai/ and resume.tailor)."""

import json
from pathlib import Path

import pytest

from resume import worker
from resume.store import MemoryStore, version_paths
from resume.worker import NO_STRUCTURED, Pipeline, mask, run

FIXTURE = Path(__file__).parent / "fixtures" / "resume_render_sample.json"
UID = "11111111-1111-4111-8111-111111111111"


def master() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def make_store(n_requests=1, structured=True, settings=None, profile=True) -> MemoryStore:
    jobs = [{"id": f"job-{i}", "user_id": UID, "company_name": "Demo Corp", "title": "Java Engineer",
             "description": "Java and Spring Boot."} for i in range(n_requests)]
    resumes = [{"id": "res-1", "user_id": UID, "structured": master() if structured else None}]
    reqs = [{"id": f"req-{i}", "user_id": UID, "job_id": f"job-{i}", "base_resume_id": "res-1"}
            for i in range(n_requests)]
    extra = {"profiles": {UID: {"skills": [], "years_experience": 3}},
             "preferences": {UID: {"target_roles": ["Java Engineer"]}}} if profile else {}
    return MemoryStore(requests=reqs, jobs=jobs, resumes=resumes, settings={UID: settings or {}}, **extra)


def fake_tailor(**overrides):
    def tailor(master_, job, analysis, provider=None, guard=None, cache=None, user_id=None):
        tailor.calls.append({"provider": provider, "guard": guard, "cache": cache, "user_id": user_id})
        out = {"content": master_, "cover_letter": None, "generator": "ai" if provider else "rules",
               "ai_model": getattr(provider, "model", None), "validation": {"ok": True, "violations": []},
               "keyword_coverage": {"covered": ["java"], "missing": ["aws"], "pct": 50}, "notes": ["n1"],
               "quota_paused": False}
        out.update(overrides)
        return out
    tailor.calls = []
    return tailor


def fake_match(job, profile, prefs):
    fake_match.calls.append((job, profile, prefs))
    return {"score": 77}


fake_match.calls = []


class FakeProvider:
    name = "fake"
    model = "fake-1"


class FakeGuard:
    def __init__(self, store, user_id, provider, daily, monthly):
        self.args = (user_id, provider, daily, monthly)


def pipe(**kw) -> Pipeline:
    base = {"analyze": lambda job: {"keywords": ["java", "aws"]}, "tailor": fake_tailor(),
            "get_provider": lambda settings: None, "usage_guard": FakeGuard, "match": fake_match}
    base.update(kw)
    return Pipeline(**base)


def test_pending_to_done_with_draft_version_and_files():
    store = make_store()
    out = run(store, 5, pipe())
    assert [o["status"] for o in out] == ["done"]
    req = store.requests[0]
    assert req["status"] == "done" and req["error"] is None and req["processed_at"]
    (ver,) = store.versions
    assert req["result_version_id"] == ver["id"]
    assert ver["status"] == "draft" and ver["approved_at"] is None
    assert ver["version"] == 1 and ver["generator"] == "rules" and ver["estimated_score"] == 77
    assert ver["keyword_coverage"]["pct"] == 50 and ver["validation"] == {"ok": True, "violations": []}
    assert ver["jd_analysis"] == {"keywords": ["java", "aws"], "notes": ["n1"], "quota_paused": False}
    assert ver["cover_letter"].startswith("Dear Hiring Team at Demo Corp,")  # rules fallback
    paths = version_paths(UID, ver["id"])
    assert ver["pdf_path"] == paths["pdf"] and ver["docx_path"] == paths["docx"]
    assert set(store.files) == set(paths.values())
    assert all(p.startswith(f"{UID}/versions/") for p in store.files)
    assert store.files[paths["pdf"]][0].startswith(b"%PDF")
    assert store.files[paths["cover"]][1] == "application/pdf"
    assert store.files[paths["docx"]][0][:2] == b"PK"


def test_second_request_for_same_job_gets_next_version():
    store = make_store()
    run(store, 5, pipe())
    store.requests.append({"id": "req-again", "user_id": UID, "job_id": "job-0", "base_resume_id": "res-1",
                           "status": "pending", "use_ai": True})
    run(store, 5, pipe())
    assert [v["version"] for v in store.versions] == [1, 2]


def test_missing_structured_fails_with_clear_message():
    store = make_store(structured=False)
    out = run(store, 5, pipe())
    assert out[0]["status"] == "failed"
    assert store.requests[0]["status"] == "failed"
    assert store.requests[0]["error"] == NO_STRUCTURED
    assert not store.versions and not store.files


def test_missing_job_fails():
    store = make_store()
    store.jobs.clear()
    run(store, 5, pipe())
    assert store.requests[0]["status"] == "failed" and "Job not found" in store.requests[0]["error"]


def test_quota_paused_saves_rules_draft_and_marks_done_with_note():
    store = make_store()
    note = "AI request budget reached (daily/monthly): paused, used rules"
    out = run(store, 5, pipe(tailor=fake_tailor(quota_paused=True, notes=[note])))
    req = store.requests[0]
    assert req["status"] == "done" and req["error"] is None and out[0]["quota_paused"] is True
    ver = store.versions[0]
    assert req["result_version_id"] == ver["id"] and ver["status"] == "draft" and ver["generator"] == "rules"
    assert ver["jd_analysis"]["notes"] == [note] and ver["jd_analysis"]["quota_paused"] is True


def test_estimated_score_uses_profile_or_tailored_skills_and_null_without_profile():
    fake_match.calls.clear()
    store = make_store()
    run(store, 5, pipe())
    _job, profile, _prefs = fake_match.calls[0]
    assert profile["skills"] == master()["skills"]  # profile had none -> tailored resume skills
    store2 = make_store(profile=False)
    run(store2, 5, pipe())
    assert store2.versions[0]["estimated_score"] is None


def test_failure_in_one_request_does_not_stop_the_next():
    store = make_store(n_requests=3)
    calls = {"n": 0}

    def flaky_analyze(job):
        calls["n"] += 1
        if job["id"] == "job-1":
            raise RuntimeError("boom")
        return {"keywords": []}

    out = run(store, 5, pipe(analyze=flaky_analyze))
    assert [o["status"] for o in out] == ["done", "failed", "done"]
    assert [r["status"] for r in store.requests] == ["done", "failed", "done"]
    assert "RuntimeError: boom" in store.requests[1]["error"]
    assert len(store.versions) == 2 and calls["n"] == 3


def test_render_failure_is_isolated():
    store = make_store(n_requests=2)
    p = pipe()
    good_pdf = p.renderers["pdf"]
    seen = []

    def pdf_once_broken(content):
        seen.append(1)
        if len(seen) == 1:
            raise ValueError("render broke")
        return good_pdf(content)

    p.renderers["pdf"] = pdf_once_broken
    out = run(store, 5, p)
    assert [o["status"] for o in out] == ["failed", "done"]


def test_never_sets_approved_even_if_tailor_says_so():
    store = make_store()
    run(store, 5, pipe(tailor=fake_tailor(status="approved", approved_at="2026-01-01")))
    assert all(v["status"] == "draft" and v["approved_at"] is None for v in store.versions)
    assert store.insert_version({"user_id": UID, "job_id": "x", "version": 9, "status": "approved",
                                 "approved_at": "now"})["status"] == "draft"


def test_ai_path_passes_provider_guard_and_cache():
    store = make_store(settings={"ai_daily_request_limit": 7, "ai_monthly_request_limit": 70})
    tailor = fake_tailor()
    run(store, 5, pipe(get_provider=lambda s: FakeProvider(), tailor=tailor))
    call = tailor.calls[0]
    assert isinstance(call["provider"], FakeProvider)
    assert call["guard"].args == (UID, "fake", 7, 70)
    assert call["cache"] is store and call["user_id"] == UID
    call["cache"].put(UID, "k", {"v": 1})
    assert store.cache_get(UID, "k") == {"v": 1} and call["cache"].get(UID, "k") == {"v": 1}
    assert store.versions[0]["generator"] == "ai" and store.versions[0]["ai_model"] == "fake-1"


@pytest.mark.parametrize("req_ai,settings_ai", [(False, True), (True, False)])
def test_ai_off_by_request_or_settings(req_ai, settings_ai):
    store = make_store(settings={"ai_enabled": settings_ai})
    store.requests[0]["use_ai"] = req_ai
    tailor = fake_tailor()
    run(store, 5, pipe(get_provider=lambda s: pytest.fail("provider must not be built"), tailor=tailor))
    assert tailor.calls[0]["provider"] is None and tailor.calls[0]["guard"] is None


def test_ai_cover_letter_used_when_present():
    store = make_store()
    run(store, 5, pipe(tailor=fake_tailor(cover_letter="Dear team,\n\nAI letter.\n\nRegards,\nAlex Demo")))
    assert store.versions[0]["cover_letter"].startswith("Dear team,")


def test_max_limits_claims():
    store = make_store(n_requests=4)
    assert len(run(store, 2, pipe())) == 2
    assert [r["status"] for r in store.requests] == ["done", "done", "pending", "pending"]


def test_mask_hides_secrets(monkeypatch, capsys):
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "super-secret-service-key-123")
    text = mask("key super-secret-service-key-123 Bearer abc.def AIzaSyA1234567890abcdefghijk ?apikey=zzz")
    assert "super-secret" not in text and "abc.def" not in text and "AIza" not in text and "zzz" not in text
    worker.log("x", error="failed with super-secret-service-key-123")
    line = capsys.readouterr().out.strip()
    assert json.loads(line)["error"] == "failed with ***"


def test_error_message_is_masked(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "gemini-key-abcdefgh")
    store = make_store()

    def leaky(job):
        raise RuntimeError("call failed for key gemini-key-abcdefgh")

    run(store, 5, pipe(analyze=leaky))
    assert "gemini-key" not in store.requests[0]["error"]


def test_dry_run_cli(capsys, monkeypatch):
    monkeypatch.setattr(worker, "Pipeline", lambda **kw: pipe(**kw))
    assert worker.main(["--dry-run"]) == 0
    out = capsys.readouterr().out
    summary = json.loads(out[out.index("{\n"):])
    assert summary["summary"][0]["status"] == "done"
    out_dir = Path(summary["output_dir"])
    assert sorted(p.suffix for p in out_dir.iterdir()) == [".docx", ".pdf", ".pdf"]


def test_live_mode_without_env_exits_2(monkeypatch):
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    assert worker.main([]) == 2


class InsertFails(MemoryStore):
    def insert_version(self, row):
        raise RuntimeError("insert boom")


def _with_store(cls) -> MemoryStore:
    base = make_store()
    return cls(requests=base.requests, jobs=list(base.jobs.values()), resumes=list(base.resumes.values()),
               settings=base.settings, profiles=base.profiles, preferences=base.preferences)


def test_insert_failure_deletes_uploaded_files():
    store = _with_store(InsertFails)
    deleted = []
    orig = store.delete
    store.delete = lambda path: (deleted.append(path), orig(path))[1]
    run(store, 5, pipe())
    assert store.requests[0]["status"] == "failed" and "insert boom" in store.requests[0]["error"]
    assert len(deleted) == 3 and not store.files and not store.versions


def test_success_does_not_delete_files():
    store = make_store()
    deleted = []
    store.delete = lambda path: deleted.append(path)
    run(store, 5, pipe())
    assert deleted == [] and len(store.files) == 3 and len(store.versions) == 1


def test_cleanup_failure_does_not_mask_original_error():
    store = _with_store(InsertFails)

    def bad_delete(path):
        raise OSError("delete boom")

    store.delete = bad_delete
    with pytest.raises(RuntimeError, match="insert boom"):
        worker.process_request(store, store.claim_pending(1)[0], pipe())
    assert len(store.files) == 3  # cleanup failed, files remain, but the original error surfaced
