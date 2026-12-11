from pathlib import Path

import pytest

from applications.email_parse import (
    classify,
    excerpt,
    mask,
    match_application,
    parse_eml,
    parse_text,
    suggested_status,
    to_event,
)

EMAIL = Path(__file__).parent / "fixtures" / "email"
EXPECTED = {
    "01_confirmation_greenhouse.eml": "application_confirmation",
    "02_rejection.eml": "rejection",
    "03_interview_zoom.eml": "interview_invite",
    "04_interview_meet_multipart.eml": "interview_invite",
    "05_interview_teams.eml": "interview_invite",
    "06_recruiter_outreach.eml": "recruiter_outreach",
    "07_offer.eml": "offer",
    "08_newsletter_other.eml": "other",
    "09_confirmation_lever.eml": "application_confirmation",
    "10_rejection_latin1.eml": "rejection",
}
APPS = [
    {"id": "a-nimbus", "company_name": "Nimbus Labs Pvt Ltd", "job_title": "Senior Java Developer"},
    {"id": "a-quill", "company_name": "Quillsoft Labs", "job_title": "Java Backend Engineer"},
    {"id": "a-orbit", "company_name": "Orbitron Systems", "job_title": "Backend Engineer"},
    {"id": "a-corvid", "company_name": "Corvid Health", "job_title": "Senior Backend Engineer (Java)"},
]


def load(name: str) -> dict:
    return parse_eml((EMAIL / name).read_bytes())


@pytest.mark.parametrize("name,expected", sorted(EXPECTED.items()))
def test_fixture_emails_are_classified(name, expected):
    cls, conf = classify(load(name))
    assert cls == expected
    assert 0.3 <= conf <= 0.95
    if expected != "other":
        assert conf >= 0.6


def test_parse_eml_fields_and_html_to_text():
    msg = load("01_confirmation_greenhouse.eml")
    assert msg["message_id"] == "<conf-0001@nimbus.example>"
    assert msg["received_at"] == "2026-12-08T09:15:00+00:00"
    assert msg["from_domain"] == "us.greenhouse-mail.io"
    assert msg["subject"] == "Thank you for applying to Nimbus Labs"
    assert "<b>" not in msg["body_text"] and "Senior Java Developer" in msg["body_text"]
    assert "alert(1)" not in msg["body_text"]  # script content dropped


def test_multipart_prefers_plain_and_latin1_decodes():
    assert "Google Meet: https://meet.google.com" in load("04_interview_meet_multipart.eml")["body_text"]
    assert "Café" in load("10_rejection_latin1.eml")["body_text"]
    assert load("10_rejection_latin1.eml")["received_at"] == "2026-12-08T15:00:00+00:00"


def test_parse_text_with_headers_and_synthetic_id_is_stable():
    pasted = ("From: Recruiter <talent@tealbyte.example>\nSubject: Interview for Java role\n"
              "Date: Thu, 11 Dec 2026 10:00:00 +0530\n\nPlease join the interview on Monday at 10:30 AM IST via "
              "https://zoom.us/j/123.")
    a, b = parse_text(pasted), parse_text(pasted)
    assert a["from_domain"] == "tealbyte.example" and a["subject"] == "Interview for Java role"
    assert a["received_at"] == "2026-12-11T04:30:00+00:00"
    assert a["message_id"] == b["message_id"] and a["message_id"].startswith("<sha256-")
    assert classify(a)[0] == "interview_invite"
    plain = parse_text("<p>Thank you for applying. We received your application.</p>")
    assert plain["subject"] == "" and "<p>" not in plain["body_text"]
    assert classify(plain)[0] == "application_confirmation"


def test_interview_word_without_schedule_is_not_an_invite():
    msg = parse_text("Subject: Tips\n\nRead our blog post on how to prepare for an interview.")
    assert classify(msg)[0] == "other"


def test_rejection_beats_confirmation_wording():
    msg = parse_text("Thank you for your application. Unfortunately we will not be moving forward.")
    assert classify(msg)[0] == "rejection"


def test_offer_beats_interview_mentions():
    assert classify(load("07_offer.eml"))[0] == "offer"


def test_suggested_status():
    assert suggested_status("interview_invite") == "screening_scheduled"
    assert suggested_status("rejection") == "rejected"
    assert suggested_status("offer") == "offer_received"
    assert suggested_status("application_confirmation") == "application_submitted"
    assert suggested_status("recruiter_outreach") == "recruiter_contacted"
    assert suggested_status("other") is None


def test_match_application_by_company_domain_and_title():
    assert match_application(load("01_confirmation_greenhouse.eml"), APPS) == "a-nimbus"  # text (ATS domain)
    assert match_application(load("02_rejection.eml"), APPS) == "a-quill"
    assert match_application(load("03_interview_zoom.eml"), APPS) == "a-orbit"
    assert match_application(load("09_confirmation_lever.eml"), APPS) == "a-corvid"
    assert match_application(load("06_recruiter_outreach.eml"), APPS) is None  # unknown company
    assert match_application(load("08_newsletter_other.eml"), []) is None


def test_match_application_ambiguous_returns_none():
    apps = [{"id": "x1", "company_name": "Quillsoft Labs", "job_title": "Data Engineer"},
            {"id": "x2", "company_name": "Quillsoft Labs", "job_title": "Data Engineer"}]
    assert match_application(load("02_rejection.eml"), apps) is None


def test_masking_and_excerpt_limit():
    body = load("06_recruiter_outreach.eml")["body_text"]
    ex = excerpt(body)
    assert "98765" not in ex and "priya.recruiter@" not in ex
    assert "[phone]" in ex and "[email]" in ex
    assert mask("Call 080-1234 on 2026-12-15 at 10:30") == "Call 080-1234 on 2026-12-15 at 10:30"
    long = excerpt("word " * 400)
    assert len(long) <= 500 and long.endswith("…")


def test_to_event_never_applies_status():
    ev = to_event(load("02_rejection.eml"), "u1", APPS)
    assert ev["applied"] is False and ev["application_id"] == "a-quill"
    assert ev["classification"] == "rejection" and len(ev["excerpt"]) <= 500
    assert set(ev) == {"user_id", "message_id", "received_at", "from_domain", "subject", "classification",
                       "confidence", "application_id", "excerpt", "applied"}


def test_garbage_input_does_not_crash():
    msg = parse_eml(b"\x00\xff not an email at all")
    assert classify(msg)[0] == "other" and msg["message_id"].startswith("<sha256-")
    assert parse_text("")["body_text"] == ""
