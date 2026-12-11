import httpx
import pytest

from applications.prepare import (
    PrepareError,
    build_package,
    detect_ats,
    fetch_questions,
    greenhouse_ids,
    parse_greenhouse_questions,
    satisfies_constraint,
    transition,
)

JOB = {"id": "j1", "title": "Backend Engineer", "company_name": "Acme", "source": "greenhouse",
       "apply_url": "https://job-boards.greenhouse.io/acme/jobs/4012345"}
APP = {"id": "a1", "user_id": "u1", "job_id": "j1", "job_url": JOB["apply_url"], "status": "resume_generated",
       "company_name": "Acme", "job_title": "Backend Engineer"}
PROFILE = {"full_name": "Test Candidate", "years_experience": 4, "notice_period_days": 30}
VERSION = {"id": "v1", "job_id": "j1", "status": "approved", "validation": {"ok": True, "violations": []},
           "pdf_path": "u1/versions/v1.pdf", "cover_letter": "Dear team",
           "content": {"name": "Test Candidate", "contact": {"email": "c@example.com", "phone": "+91 1",
                                                             "links": ["https://linkedin.com/in/tc"]}}}


def test_detect_ats():
    assert detect_ats("https://job-boards.greenhouse.io/gitlab/jobs/1") == "greenhouse"
    assert detect_ats("https://boards.greenhouse.io/gitlab/jobs/1") == "greenhouse"
    assert detect_ats("https://careers.acme.com/jobs?gh_jid=123") == "greenhouse"
    assert detect_ats("https://jobs.lever.co/palantir/abc") == "lever"
    assert detect_ats("https://jobs.ashbyhq.com/Ashby/abc/application") == "ashby"
    assert detect_ats("https://www.linkedin.com/jobs/view/1") == "other"
    assert detect_ats("https://evil-greenhouse.io.example.com/x") == "other"
    assert detect_ats(None) == "other"


def test_greenhouse_ids():
    assert greenhouse_ids(JOB) == ("acme", "4012345")
    assert greenhouse_ids({"apply_url": "https://boards.greenhouse.io/embed/job_app?for=acme&token=77"}) == (
        "acme", "77")
    assert greenhouse_ids({"apply_url": "https://jobs.lever.co/x/y"}) is None
    assert greenhouse_ids({"apply_url": "https://careers.acme.com/?gh_jid=1"}) is None


def test_package_shape_and_safety():
    answers = [{"question_key": "relocation", "answer": "Yes", "sensitive": False},
               {"question_key": "expected_ctc", "answer": "99 LPA", "sensitive": False}]
    pkg = build_package(APP, JOB, PROFILE, VERSION, answers)
    assert pkg["ats"] == "greenhouse" and pkg["apply_url"] == JOB["apply_url"]
    assert pkg["candidate"]["email"] == "c@example.com"
    assert pkg["candidate"]["linkedin_url"] == "https://linkedin.com/in/tc"
    assert pkg["resume_version_id"] == "v1" and pkg["cover_letter"] == "Dear team"
    by_key = {a["key"]: a for a in pkg["answers"]}
    assert by_key["relocation"]["answer"] == "Yes" and by_key["relocation"]["source"] == "saved"
    assert by_key["notice_period"]["answer"] == "30 days" and by_key["notice_period"]["source"] == "profile"
    assert by_key["expected_ctc"]["answer"] is None and by_key["expected_ctc"]["sensitive"]
    assert "What is your expected CTC?" in pkg["unanswered"]
    assert [c["id"] for c in pkg["checklist"]] == ["approve_resume", "review_answers", "open_link", "attach_pdf",
                                                   "submit_yourself", "record_confirmation"]
    assert set(pkg) >= {"candidate", "answers", "unanswered", "apply_url", "ats", "checklist"}


def test_package_with_greenhouse_questions_skips_identity_fields():
    qs = [{"label": "First Name"}, {"label": "Email"}, {"label": "Resume/CV"}, {"label": "Notice period"},
          {"label": "Gender"}]
    pkg = build_package(APP, JOB, PROFILE, VERSION, [], questions=qs)
    assert [a["key"] for a in pkg["answers"]] == ["notice_period", "eeo_gender"]
    assert pkg["unanswered"] == ["Gender"] and pkg["questions_source"] == "greenhouse"


@pytest.mark.parametrize("version", [
    None,
    {**VERSION, "status": "draft"},
    {**VERSION, "validation": {"ok": False}},
    {**VERSION, "validation": None},
    {**VERSION, "job_id": "other-job"},
])
def test_approved_valid_version_required(version):
    with pytest.raises(PrepareError):
        build_package(APP, JOB, PROFILE, version, [])


def test_duplicate_guard():
    others = [{"id": "a0", "job_id": "j1", "status": "application_submitted"}]
    with pytest.raises(PrepareError, match="duplicate"):
        build_package(APP, JOB, PROFILE, VERSION, [], others=others)
    by_url = [{"id": "a0", "job_url": JOB["apply_url"], "status": "saved", "applied_at": "2026-12-01"}]
    with pytest.raises(PrepareError, match="duplicate"):
        build_package({**APP, "job_id": None}, JOB, PROFILE, VERSION, [], others=by_url)
    # Not submitted, withdrawn, other job or the same row: fine.
    ok = [{"id": "a0", "job_id": "j1", "status": "saved"}, {"id": "a2", "job_id": "j1", "status": "withdrawn"},
          {"id": "a3", "job_id": "j9", "status": "application_submitted"},
          {"id": "a1", "job_id": "j1", "status": "saved"}]
    assert build_package(APP, JOB, PROFILE, VERSION, [], others=ok)["application_id"] == "a1"
    with pytest.raises(PrepareError):
        build_package({**APP, "status": "application_submitted"}, JOB, PROFILE, VERSION, [])


def test_transitions_approval_only_by_user():
    app = {**APP, "package": {"x": 1}, "resume_version_id": "v1"}
    with pytest.raises(PrepareError):
        transition(app, "ready_to_apply", actor="automation")
    patch = transition(app, "ready_to_apply")
    assert patch["approval_status"] == "approved" and patch["approved_at"]
    assert transition(app, "awaiting_approval")["approval_status"] == "awaiting"
    with pytest.raises(PrepareError):
        transition(APP, "ready_to_apply")  # no package
    with pytest.raises(PrepareError):
        transition(APP, "awaiting_approval")
    with pytest.raises(PrepareError):
        transition(app, "not_a_status")
    assert transition(app, "rejected") == {"status": "rejected"}


def test_submitted_needs_confirmation():
    app = {**APP, "approval_status": "approved"}
    for bad in [(None, None), ("  ", None), ("", "")]:
        with pytest.raises(PrepareError):
            transition(app, "application_submitted", *bad)
    with pytest.raises(PrepareError):
        transition(app, "application_submitted", "ok", actor="automation")
    with pytest.raises(PrepareError):
        transition(app, "application_submitted", None, "12/01/2026")
    p1 = transition(app, "application_submitted", "Ref #123", submitted_via="prefill_assisted")
    assert p1["confirmation"] == "Ref #123" and p1["submitted_confirmed_at"] and p1["applied_at"]
    assert p1["submitted_via"] == "prefill_assisted" and satisfies_constraint({**app, **p1})
    p2 = transition(app, "application_submitted", None, "2026-12-01")
    assert p2["applied_at"] == "2026-12-01" and p2["submitted_confirmed_at"].startswith("2026-12-01")
    assert "confirmation" not in p2 and satisfies_constraint({**app, **p2})
    with pytest.raises(PrepareError):  # prefill path needs an approved package
        transition({**APP, "approval_status": "awaiting"}, "application_submitted", "x",
                   submitted_via="prefill_assisted")
    assert not satisfies_constraint({"status": "application_submitted"})


GH_PAYLOAD = {
    "id": 4012345, "title": "Backend Engineer",
    "questions": [
        {"label": "First Name", "required": True, "fields": [{"name": "first_name", "type": "input_text"}]},
        {"label": "Resume/CV", "required": True, "fields": [{"name": "resume", "type": "input_file"}]},
        {"label": "What is your notice period?", "required": True,
         "fields": [{"name": "question_1", "type": "input_text"}]},
        {"label": "  ", "fields": []},
    ],
    "location_questions": [{"label": "Location (City)", "required": False, "fields": []}],
    "compliance": [{"type": "eeoc", "questions": [
        {"label": "Gender", "required": False, "fields": [{"name": "gender", "type": "multi_value_single_select"}]}]}],
    "demographic_questions": {"questions": [{"id": 1, "label": "Race", "required": False}]},
}


def test_parse_greenhouse_questions():
    qs = parse_greenhouse_questions(GH_PAYLOAD)
    assert [q["label"] for q in qs] == ["First Name", "Resume/CV", "What is your notice period?",
                                       "Location (City)", "Gender", "Race"]
    assert qs[2]["required"] and qs[2]["fields"] == [{"name": "question_1", "type": "input_text"}]
    assert [q["group"] for q in qs][-3:] == ["location", "compliance", "demographic"]


def test_fetch_questions_mock_transport():
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(str(req.url))
        return httpx.Response(200, json=GH_PAYLOAD)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        qs = fetch_questions(JOB, client)
        assert seen == ["https://boards-api.greenhouse.io/v1/boards/acme/jobs/4012345?questions=true"]
        assert len(qs) == 6
        assert fetch_questions({"apply_url": "https://jobs.lever.co/x/y"}, client) is None
        assert len(seen) == 1

    with httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(404))) as client:
        assert fetch_questions(JOB, client) is None
