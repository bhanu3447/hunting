"""Prefill against local static MIMICS of the Greenhouse / Lever / Ashby application forms
(``tests/fixtures/ats_forms/*.html``). Their structure was copied from the LIVE forms on 2026-12-12
(``tools/inspect_ats_forms.py``): id-only Greenhouse inputs, UUID + label[for] Ashby fields without a <form>,
hidden file inputs, declaration checkboxes, and the invisible reCAPTCHA/hCaptcha every live form loads.
They are still NOT the live sites.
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
# Per ATS: field -> (input name or id, expected value)
EXPECTED = {
    "greenhouse": {"first_name": "Test", "last_name": "Middle Candidate", "email": "c@example.com",
                   "phone": "+91 90000 00000", "question_1": "https://linkedin.com/in/tc"},
    "lever": {"name": "Test Middle Candidate", "email": "c@example.com", "phone": "+91 90000 00000",
              "urls[LinkedIn]": "https://linkedin.com/in/tc", "urls[GitHub]": "https://github.com/tc",
              "comments": "Dear team"},
    "ashby": {"_systemfield_name": "Test Middle Candidate", "_systemfield_email": "c@example.com",
              "4b71793a-c95c-4cc9-9d06-02e6ef7c5777": "+91 90000 00000",
              "dc915b3a-c535-49df-abd6-dc8f3ddf6728": "https://linkedin.com/in/tc",
              "0a1b2c3d-0000-4000-8000-00000000g1th": "https://github.com/tc"},
}
UNTOUCHED = {"greenhouse": "question_2", "lever": "cards[abc][field0]", "ashby": "ctc"}
RESUME_INPUT = {"greenhouse": "resume", "lever": "resume-upload-input", "ashby": "_systemfield_resume"}
# Live Greenhouse (new boards) and Ashby: the cover letter is a FILE input / "Enter manually" toggle, never filled.
COVER_NOT_FOUND = {"greenhouse", "ashby"}
INVISIBLE_CAPTCHA = {"greenhouse": "grecaptcha-badge", "lever": 'class="h-captcha"', "ashby": "grecaptcha-badge"}


def test_ats_fixture_files_exist_and_have_no_network_assets():
    for name in EXPECTED:
        html = (ATS_DIR / f"{name}.html").read_text(encoding="utf-8")
        assert "MIMIC" in html and 'type="file"' in html and 'type="checkbox"' in html and "submit" in html.lower()
        assert INVISIBLE_CAPTCHA[name] in html  # every live form carries an invisible CAPTCHA
        assert "src=\"http" not in html and "href=\"http" not in html  # no external assets


local = pytest.mark.skipif(os.environ.get("HUNT_LOCAL_TESTS") != "1",
                           reason="set HUNT_LOCAL_TESTS=1 (needs Playwright + Chromium; never in CI)")


def _state(page):
    return page.evaluate("""async () => {
      const inputs = [...document.querySelectorAll('input[type=file]')];
      const attached = inputs.filter(e => e.files.length);
      let head = '';
      if (attached.length) head = new TextDecoder().decode(
        new Uint8Array(await attached[0].files[0].arrayBuffer()).slice(0, 5));
      return {
        submitted: window.__submitted, submitClicked: window.__submitClicked, countryPicked: !!window.__countryPicked,
        values: Object.fromEntries([...document.querySelectorAll(
          'input:not([type=file]):not([type=checkbox]):not([type=hidden]),textarea:not([name=g-recaptcha-response])')]
          .map(e => [e.name || e.id, e.value])),
        fileCount: attached.reduce((n, e) => n + e.files.length, 0),
        fileOwner: attached.length ? (attached[0].id || attached[0].name) : null,
        fileName: attached.length ? attached[0].files[0].name : null, fileHead: head,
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
    assert state["fileOwner"] == RESUME_INPUT[name]  # not the Ashby "autofill" or a cover-letter file input
    assert ("cover_letter" in report["missing"]) == (name in COVER_NOT_FOUND)
    for field, value in EXPECTED[name].items():
        assert state["values"][field] == value, (name, field)
    assert state["values"][UNTOUCHED[name]] == ""  # screening question left for the user
    assert state["checked"] and not any(state["checked"])  # consent/declaration never ticked
    assert state["submitted"] is False and state["submitClicked"] is False
    assert report["highlighted"] >= 1


@local
@pytest.mark.parametrize("name", sorted(EXPECTED))
@pytest.mark.parametrize("blocker", ["captcha", "login"])
def test_mimic_form_stops_at_captcha_or_login(name, blocker, tmp_path):
    report = _run(name, tmp_path, f"?blocker={blocker}")
    state = report["inspect"]
    assert report["status"] == "blocked" and report["filled"] == []
    assert state["fileCount"] == 0 and not any(state["checked"])
    assert all(v == "" for v in state["values"].values())
    assert state["submitted"] is False and state["submitClicked"] is False


@local
def test_greenhouse_phone_country_widget_and_gdpr_consent_left_alone(tmp_path):
    """Live job-boards forms (wolt, monzo, celonis, contentful; 2026-12-12): the number goes into input#phone[type=tel]
    only; the intl-tel-input flag button / search box and the separate Country combobox are never touched (left
    for the user, highlighted as required), and the GDPR demographic consent box stays unticked."""
    state = _run("greenhouse", tmp_path)["inspect"]
    assert state["values"]["phone"] == "+91 90000 00000"
    assert state["values"]["country"] == "" and state["values"]["iti-0__search-input"] == ""
    assert state["countryPicked"] is False
    assert len(state["checked"]) == 2 and not any(state["checked"])
