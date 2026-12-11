import pytest

from applications.answers import SENSITIVE_KEYS, answer_for, answers_index, question_key


@pytest.mark.parametrize("text,key", [
    ("What is your notice period?", "notice_period"),
    ("What is your current CTC?", "current_ctc"),
    ("Expected CTC (in LPA)", "expected_ctc"),
    ("What are your salary expectations?", "expected_ctc"),
    ("Total years of experience", "total_experience"),
    ("How many years of experience do you have?", "total_experience"),
    ("Relevant experience in Java", "relevant_experience"),
    ("Are you legally authorized to work in India?", "work_authorization_india"),
    ("Are you willing to relocate to Bangalore?", "relocation"),
    ("Are you comfortable working remotely?", "remote_ok"),
    ("LinkedIn Profile", "linkedin_url"),
    ("GitHub URL", "github_url"),
    ("When can you start?", "earliest_start"),
    ("How did you hear about this job?", "how_did_you_hear"),
    ("Gender", "eeo_gender"),
    ("Do you have a disability?", "eeo_disability"),
    ("Veteran status", "eeo_veteran"),
    ("Race / Ethnicity", "eeo_race"),
    ("I hereby declare that the information provided is true", "legal_declaration"),
    ("I agree to the privacy policy", "legal_declaration"),
    ("Have you ever been convicted of a criminal offence?", "criminal_record"),
    ("Will you now or in the future require visa sponsorship?", "visa_sponsorship"),
    ("Favourite colour?", None),
    ("", None),
    (None, None),
])
def test_question_key(text, key):
    assert question_key(text) == key


def test_sensitive_keys_cover_brief_categories():
    for k in ("current_ctc", "expected_ctc", "salary", "eeo_gender", "eeo_disability", "eeo_veteran", "eeo_race",
              "legal_declaration", "criminal_record", "visa_sponsorship"):
        assert k in SENSITIVE_KEYS
    assert "notice_period" not in SENSITIVE_KEYS


@pytest.mark.parametrize("question", [
    "What is your expected CTC?", "Current salary", "Gender", "Veteran status", "Are you Hispanic or Latino?",
    "I certify that all information is accurate", "Any criminal convictions?", "Do you need visa sponsorship?",
])
def test_sensitive_never_auto_answered_even_if_saved(question):
    key = question_key(question)
    saved = answers_index([{"question_key": key, "answer": "something", "sensitive": False}])
    out = answer_for(question, saved, {"notice_period_days": 30})
    assert out["answer"] is None and out["sensitive"] is True and out["source"] == "none"


def test_saved_then_profile_then_none():
    saved = answers_index([{"question_key": "notice_period", "answer": "Immediate", "sensitive": False}])
    assert answer_for("Notice period?", saved, {"notice_period_days": 60}) == {
        "question": "Notice period?", "key": "notice_period", "answer": "Immediate", "source": "saved",
        "sensitive": False}
    prof = answer_for("Notice period?", {}, {"notice_period_days": 60})
    assert (prof["answer"], prof["source"]) == ("60 days", "profile")
    assert answer_for("Total experience", {}, {"years_experience": 4.5})["answer"] == "4.5 years"
    assert answer_for("Are you willing to relocate?", {}, {"years_experience": 4})["answer"] is None
    assert answer_for("Unknown thing?", {}, {"years_experience": 4})["source"] == "none"


def test_saved_row_marked_sensitive_is_not_used():
    saved = answers_index([{"question_key": "relocation", "answer": "Yes", "sensitive": True}])
    out = answer_for("Willing to relocate?", saved, {})
    assert out["answer"] is None and out["sensitive"] is True


def test_profile_links():
    prof = {"contact": {"links": ["https://github.com/me", "https://www.linkedin.com/in/me"]}}
    assert answer_for("LinkedIn", {}, prof)["answer"] == "https://www.linkedin.com/in/me"
    assert answer_for("GitHub", {}, prof)["answer"] == "https://github.com/me"
