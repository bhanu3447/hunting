"""Prefill against local static MIMICS of the Greenhouse / Lever / Ashby application forms
(``tests/fixtures/ats_forms/*.html``). They copy the form structure the selectors in ``ats_forms`` target
(hidden file input, text fields, consent checkbox, submit button); they are NOT the live sites.
Browser tests need HUNT_LOCAL_TESTS=1 (Playwright + Chromium, never CI); no real network is used."""

import os
from pathlib import Path

import pytest

from applications import prefill

ATS_DIR = Path(__file__).parent / "fixtures" / "ats_forms"
PDF_BYTES = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"

PACKAGE = {
    "candidate": {"full_name": "Test Middle Candidate", "email": "c@example.com", "phone": "+91 90000 00000",
                  "linkedin_url": "https://linkedin.com/in/tc", "github_url": "https://github.com/tc"},
    "cover_letter": "Dear team",
    "unanswered": ["What is your expected CTC?"],
}
# Per ATS: field -> (input name, expected value)
EXPECTED = {
    "greenhouse": {"job_application[first_name]": "Test", "job_application[last_name]": "Middle Candidate",
                   "job_application[email]": "c@example.com", "job_application[phone]": "+91 90000 00000",
                   "job_application[answers_attributes][0][text_value]": "https://linkedin.com/in/tc",
                   "job_application[cover_letter_text]": "Dear team"},
    "lever": {"name": "Test Middle Candidate", "email": "c@example.com", "phone": "+91 90000 00000",
              "urls[LinkedIn]": "https://linkedin.com/in/tc", "urls[GitHub]": "https://github.com/tc",
              "comments": "Dear team"},
    "ashby": {"_systemfield_name": "Test Middle Candidate", "_systemfield_email": "c@example.com",
              "_systemfield_phone": "+91 90000 00000", "linkedin_profile": "https://linkedin.com/in/tc",
              "github_profile": "https://github.com/tc", "cover_letter": "Dear team"},
}
UNTOUCHED = {"greenhouse": "job_application[answers_attributes][1][text_value]", "lever": "cards[abc][field0]",
             "ashby": "ctc"}


def test_ats_fixture_files_exist_and_have_no_network_assets():
    for name in EXPECTED:
        html = (ATS_DIR / f"{name}.html").read_text(encoding="utf-8")
        assert "MIMIC" in html and 'type="file"' in html and 'type="checkbox"' in html and 'type="submit"' in html
        assert "src=\"http" not in html and "href=\"http" not in html  # no external assets


local = pytest.mark.skipif(os.environ.get("HUNT_LOCAL_TESTS") != "1",
                           reason="set HUNT_LOCAL_TESTS=1 (needs Playwright + Chromium; never in CI)")


def _state(page):
    return page.evaluate("""async () => {
      const f = document.querySelector('input[type=file]').files;
      let head = '';
      if (f.length) head = new TextDecoder().decode(new Uint8Array(await f[0].arrayBuffer()).slice(0, 5));
      return {
        submitted: window.__submitted, submitClicked: window.__submitClicked,
        values: Object.fromEntries([...document.querySelectorAll(
          'input:not([type=file]):not([type=checkbox]),textarea')].map(e => [e.name || e.id, e.value])),
        fileCount: f.length, fileName: f.length ? f[0].name : null, fileHead: head,
        checked: [...document.querySelectorAll('input[type=checkbox]')].map(e => e.checked)
      };
    }""")


def _run(name, tmp_path, query="", package=None):
    pdf = tmp_path / "resume.pdf"
    pdf.write_bytes(PDF_BYTES)
    url = (ATS_DIR / f"{name}.html").resolve().as_uri() + query
    return prefill.run_browser({**(package or PACKAGE), "ats": name}, url, str(pdf), headless=True,
                               wait_for_close=False, inspect=_state)


@local
@pytest.mark.parametrize("name", sorted(EXPECTED))
def test_mimic_form_resume_attached_fields_filled_consent_unticked_no_submit(name, tmp_path):
    report = _run(name, tmp_path)
    state = report["inspect"]
    assert report["status"] == "filled" and "resume" in report["filled"] and "email" in report["filled"]
    assert state["fileCount"] == 1 and state["fileName"] == "resume.pdf" and state["fileHead"] == "%PDF-"
    for field, value in EXPECTED[name].items():
        assert state["values"][field] == value, (name, field)
    assert state["values"][UNTOUCHED[name]] == ""  # screening question left for the user
    assert state["checked"] == [False]  # consent/declaration never ticked
    assert state["submitted"] is False and state["submitClicked"] is False
    assert report["highlighted"] >= 1


@local
@pytest.mark.parametrize("name", sorted(EXPECTED))
@pytest.mark.parametrize("blocker", ["captcha", "login"])
def test_mimic_form_stops_at_captcha_or_login(name, blocker, tmp_path):
    report = _run(name, tmp_path, f"?blocker={blocker}")
    state = report["inspect"]
    assert report["status"] == "blocked" and report["filled"] == []
    assert state["fileCount"] == 0 and state["checked"] == [False]
    assert all(v == "" for v in state["values"].values())
    assert state["submitted"] is False and state["submitClicked"] is False
