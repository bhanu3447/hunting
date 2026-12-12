"""Prefill: selector mapping + confirmation flow without a browser. The real-browser fixture test runs
only with HUNT_LOCAL_TESTS=1 (local machine with Playwright + Chromium; never CI)."""

import os

import pytest

from applications import prefill
from applications.ats_forms import ALLOWED_FIELDS, FORMS, fields_for, plan_fill, split_name, values_for

PACKAGE = {
    "ats": "greenhouse",
    "candidate": {"full_name": "Test Middle Candidate", "email": "c@example.com", "phone": "+91 1",
                  "linkedin_url": "https://linkedin.com/in/tc", "github_url": None},
    "cover_letter": "Dear team",
    "unanswered": ["What is your expected CTC?", "Gender"],
    "answers": [{"question": "What is your expected CTC?", "key": "expected_ctc", "answer": None, "sensitive": True}],
}


def test_only_allowed_fields_and_no_submit_selector():
    for ats, specs in FORMS.items():
        for spec in specs:
            assert spec.field in ALLOWED_FIELDS, (ats, spec.field)
            assert spec.kind in ("text", "file")
            assert not any("submit" in s.lower() for s in spec.selectors)
    assert fields_for("other") == () and fields_for("unknown") == ()


def test_split_name():
    assert split_name("Test Middle Candidate") == ("Test", "Middle Candidate")
    assert split_name("Mononym") == ("Mononym", None)
    assert split_name(None) == (None, None)


def test_values_and_plan():
    vals = values_for(PACKAGE, "C:/r.pdf")
    assert vals["first_name"] == "Test" and vals["last_name"] == "Middle Candidate"
    assert "github_url" not in vals  # empty values are never typed
    gh = {spec.field: v for spec, v in plan_fill(PACKAGE, "C:/r.pdf")}
    assert set(gh) == {"first_name", "last_name", "email", "phone", "linkedin_url", "resume", "cover_letter"}
    assert gh["resume"] == "C:/r.pdf"
    lever = {spec.field for spec, _ in plan_fill(PACKAGE, None, "lever")}
    assert lever == {"full_name", "email", "phone", "linkedin_url", "cover_letter"}
    assert plan_fill(PACKAGE, "x.pdf", "other") == []
    # Sensitive answers never become fill values.
    assert "99" not in " ".join(vals.values())


def answers_from(*replies):
    it = iter(replies)
    return lambda _prompt: next(it)


def test_ask_confirmation():
    assert prefill.ask_confirmation(answers_from("n")) is None
    assert prefill.ask_confirmation(answers_from("")) is None
    assert prefill.ask_confirmation(answers_from("y", "Ref 42")) == ("Ref 42", None)
    assert prefill.ask_confirmation(answers_from("yes", "", "2026-12-01")) == (None, "2026-12-01")
    with pytest.raises(ValueError):
        prefill.ask_confirmation(answers_from("y", "", "01/12/2026"))


class FakeStore:
    def __init__(self):
        self.patches, self.audits = [], []

    def update_application(self, app_id, patch):
        self.patches.append((app_id, patch))

    def audit(self, *args):
        self.audits.append(args)


def test_record_submission():
    app = {"id": "a1", "user_id": "u1", "approval_status": "approved"}
    store = FakeStore()
    assert prefill.record_submission(app, None, store) is None and store.patches == []
    patch = prefill.record_submission(app, ("Ref 42", None), store)
    assert patch["status"] == "application_submitted" and patch["submitted_via"] == "prefill_assisted"
    assert patch["submitted_confirmed_at"] and store.patches == [("a1", patch)] and len(store.audits) == 1
    assert prefill.record_submission(app, (None, "2026-12-01"), None)["applied_at"] == "2026-12-01"


def test_fixture_forms_exist():
    for name in ("greenhouse", "lever", "captcha"):
        assert (prefill.FIXTURE_FORMS / f"{name}.html").exists()
        assert prefill.fixture_url(name).startswith("file:") and prefill.fixture_url(name).endswith(f"{name}.html")


def test_cli_requires_a_source():
    with pytest.raises(SystemExit):
        prefill.main([])


# ------------------------------------------------------------------ real browser (local only)

local = pytest.mark.skipif(os.environ.get("HUNT_LOCAL_TESTS") != "1",
                           reason="set HUNT_LOCAL_TESTS=1 (needs Playwright + Chromium; never in CI)")


def _state(page):
    return page.evaluate("""() => ({
      submitted: window.__submitted, submitClicked: window.__submitClicked,
      values: Object.fromEntries([...document.querySelectorAll('input:not([type=file]):not([type=submit]),textarea')]
               .map(e => [e.name || e.id, e.value])),
      files: Object.fromEntries([...document.querySelectorAll('input[type=file]')]
               .map(e => [e.name || e.id, e.files.length])),
      marked: [...document.querySelectorAll('[data-hunt-unanswered]')].map(e => e.id || e.tagName)
    })""")


@local
@pytest.mark.parametrize("form", ["greenhouse", "lever"])
def test_headless_fixture_form_fills_but_never_submits(form, tmp_path):
    pdf = tmp_path / "resume.pdf"
    pdf.write_bytes(b"%PDF-1.4\n%%EOF\n")
    report = prefill.run_browser({**PACKAGE, "ats": form}, prefill.fixture_url(form), str(pdf), headless=True,
                                 wait_for_close=False, inspect=_state)
    state = report["inspect"]
    assert report["status"] == "filled" and "email" in report["filled"] and "resume" in report["filled"]
    assert state["submitted"] is False and state["submitClicked"] is False
    assert state["values"]["job_application[email]" if form == "greenhouse" else "email"] == "c@example.com"
    assert sum(state["files"].values()) == 1
    assert report["highlighted"] >= 1  # required unanswered field(s) outlined
    if form == "greenhouse":
        assert state["values"]["job_application[first_name]"] == "Test"
        assert state["values"]["job_application[answers_attributes][1][text_value]"] == ""  # expected CTC untouched
        assert state["values"]["job_application[answers_attributes][0][text_value]"] == "https://linkedin.com/in/tc"


@local
def test_headless_captcha_stops(tmp_path):
    report = prefill.run_browser(PACKAGE, prefill.fixture_url("captcha"), None, headless=True,
                                 wait_for_close=False, inspect=_state)
    assert report["status"] == "blocked" and report["filled"] == []
    assert report["inspect"]["values"]["first_name"] == "" and report["inspect"]["submitted"] is False


def test_declaration_checkboxes_are_never_ticked():
    from applications.ats_forms import is_declaration_label, may_tick

    labels = ["I declare that the information is true", "I agree to the Terms and Conditions",
              "I consent to data processing", "Privacy Policy", "I acknowledge the agreement", "Terms of use",
              "I confirm I have read the above.",  # live Ashby form, 2026-12-12
              # live Greenhouse GDPR demographic consent (wolt, monzo), 2026-12-12
              "By checking this box, I consent to Monzo collecting, storing, and processing my responses to the "
              "demographic data surveys above."]
    assert all(is_declaration_label(x) for x in labels)
    assert not is_declaration_label("LinkedIn profile") and not is_declaration_label(None)
    assert not any(may_tick(x) for x in labels + ["anything", None])


def test_prefill_has_no_checkbox_path():
    import inspect

    from applications import ats_forms

    assert all(spec.kind in ("text", "file") for specs in FORMS.values() for spec in specs)
    for source in (inspect.getsource(prefill.fill_page), inspect.getsource(ats_forms.plan_fill)):
        assert ".check(" not in source and "set_checked" not in source and ".click(" not in source
    assert not any("checkbox" in s.lower() or "agree" in s.lower() for specs in FORMS.values()
                   for spec in specs for s in spec.selectors)


def test_label_for_selector_is_case_insensitive_xpath():
    from applications.ats_forms import _label_for

    sel = _label_for("LinkedIn")
    assert sel.startswith("xpath=//input[not(@type) or @type='text'") and "[@id=//label[" in sel
    assert "'LINKEDIN', 'linkedin'" in sel and sel.endswith("/@for]")
    assert _label_for("Cover", "textarea").startswith("xpath=//textarea[")
    # Live Ashby/Greenhouse custom questions are found by label, never by a submit/checkbox selector.
    assert any(s.startswith("xpath=") for spec in fields_for("ashby") if spec.field == "linkedin_url"
               for s in spec.selectors)


class _Loc:
    def __init__(self, items):
        self.items = items  # list of (visible, inside_badge)

    def count(self):
        return len(self.items)

    def nth(self, i):
        visible, in_badge = self.items[i]
        return type("El", (), {"is_visible": lambda _s: visible, "evaluate": lambda _s, _js, _arg: in_badge})()


class _Page:
    def __init__(self, found):
        self.found = found

    def locator(self, sel):
        return _Loc(self.found.get(sel, []))


def test_detect_blocker_ignores_invisible_captcha_but_stops_on_visible_one():
    # Live 2026-12-12: hidden hCaptcha (Lever), reCAPTCHA badge (Greenhouse, visible badge; Ashby, hidden).
    invisible = {'iframe[src*="hcaptcha"]': [(False, False)], ".h-captcha": [(False, False)],
                 '[data-sitekey]': [(False, False)], 'iframe[src*="recaptcha"]': [(True, True), (False, False)]}
    assert prefill.detect_blocker(_Page(invisible)) is None
    assert prefill.detect_blocker(_Page({".g-recaptcha": [(True, False)]})) == ".g-recaptcha"
    assert prefill.detect_blocker(_Page({"input[type=password]": [(False, False), (True, False)]})) == \
        "input[type=password]"


def test_label_helpers_only_target_text_like_inputs():
    from applications.ats_forms import _label, _label_for
    assert ":is(:not([type]),[type=text],[type=email],[type=tel],[type=url])" in _label("LinkedIn")
    assert "[not(@type) or @type='text' or @type='email' or @type='tel' or @type='url']" in _label_for("LinkedIn")
    assert "@type" not in _label_for("Cover letter", tag="textarea")
