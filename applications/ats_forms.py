"""Selectors for the assisted prefill (``applications/prefill.py``). Pure data + pure functions.

Only identity fields, links, the approved resume PDF and the cover letter are ever filled. Screening
questions (salary, EEO, legal, visa, ...) are left for the user and highlighted. There is deliberately
no submit selector here: the prefill never clicks anything.
"""

from __future__ import annotations

from dataclasses import dataclass

ATS_NAMES = ("greenhouse", "lever", "ashby", "other")

# Fields the prefill may touch. Anything else stays for the user.
ALLOWED_FIELDS = frozenset({
    "first_name", "last_name", "full_name", "email", "phone", "linkedin_url", "github_url", "resume", "cover_letter",
})


@dataclass(frozen=True)
class FieldSpec:
    field: str                    # one of ALLOWED_FIELDS
    selectors: tuple[str, ...]    # tried in order; first visible match wins
    kind: str = "text"            # text | file


def _label(text: str, tag: str = "input") -> str:
    """Control nested inside its label (Lever style)."""
    # text-like inputs only (never a tickable box): whitelist, so no box type appears in any selector
    ctl = f"{tag}:is(:not([type]),[type=text],[type=email],[type=tel],[type=url])" if tag == "input" else tag
    return f'label:has-text("{text}") {ctl}'


def _label_for(text: str, tag: str = "input") -> str:
    """Control whose id is the ``for`` of a label containing ``text`` (case-insensitive). Live Greenhouse
    (job-boards) and Ashby forms label custom questions this way with generated ids (question_<n> / UUID)."""
    low = text.lower()
    not_box = ("[not(@type) or @type='text' or @type='email' or @type='tel' or @type='url']"
               if tag == "input" else "")
    return (f"xpath=//{tag}{not_box}[@id=//label[contains(translate(normalize-space(.), '{text.upper()}', '{low}'), "
            f"'{low}')]/@for]")


FORMS: dict[str, tuple[FieldSpec, ...]] = {
    # job-boards.greenhouse.io (boards.greenhouse.io 301-redirects there). Verified LIVE 2026-12-12
    # (tools/inspect_ats_forms.py): inputs have ids but NO name attribute; custom questions are
    # input#question_<n> with aria-label + <label for>; resume and cover letter are visually-hidden FILE
    # inputs (#resume, #cover_letter); the cover-letter textarea only appears after the user clicks
    # "Enter manually" (never clicked here), so cover_letter is normally reported as not found.
    "greenhouse": (
        FieldSpec("first_name", ("#first_name", 'input[name="job_application[first_name]"]')),
        FieldSpec("last_name", ("#last_name", 'input[name="job_application[last_name]"]')),
        FieldSpec("email", ("#email", 'input[name="job_application[email]"]')),
        FieldSpec("phone", ("#phone", 'input[name="job_application[phone]"]')),
        FieldSpec("linkedin_url", ('input[aria-label*="LinkedIn" i]', _label_for("LinkedIn"), _label("LinkedIn"))),
        FieldSpec("github_url", ('input[aria-label*="GitHub" i]', _label_for("GitHub"), _label("GitHub"))),
        FieldSpec("resume", ("input#resume[type=file]", 'input[type=file][name*="resume" i]',
                             'input[type=file][id*="resume" i]'), "file"),
        FieldSpec("cover_letter", ("textarea#cover_letter_text", "textarea#cover_letter",
                                   'textarea[name*="cover_letter" i]')),
    ),
    # jobs.lever.co/<org>/<id>/apply. Verified LIVE 2026-12-12: every selector below matched; controls are
    # nested in their labels; the submit is button#btn-submit (type=button, never clicked).
    "lever": (
        FieldSpec("full_name", ('input[name="name"]',)),
        FieldSpec("email", ('input[name="email"]',)),
        FieldSpec("phone", ('input[name="phone"]',)),
        FieldSpec("linkedin_url", ('input[name="urls[LinkedIn]"]',)),
        FieldSpec("github_url", ('input[name="urls[GitHub]"]',)),
        FieldSpec("resume", ("input#resume-upload-input", 'input[type=file][name="resume"]'), "file"),
        FieldSpec("cover_letter", ('textarea[name="comments"]',)),
    ),
    # jobs.ashbyhq.com/<org>/<id>/application. Verified LIVE 2026-12-12: React-rendered, no <form> element;
    # only name/email/resume are _systemfield_*; phone, LinkedIn, GitHub, cover letter are UUID-named
    # controls found through <label for>. A first "Autofill from resume" file input has no id: the resume
    # selector must stay #_systemfield_resume. Cover letter is often a FILE input (then not filled).
    "ashby": (
        FieldSpec("full_name", ('input[name="_systemfield_name"]', "#_systemfield_name")),
        FieldSpec("email", ('input[name="_systemfield_email"]', "#_systemfield_email")),
        FieldSpec("phone", ('input[name="_systemfield_phone"]', "input[type=tel]", _label_for("Phone"))),
        FieldSpec("linkedin_url", ('input[name*="linkedin" i]', _label_for("LinkedIn"), _label("LinkedIn"))),
        FieldSpec("github_url", ('input[name*="github" i]', _label_for("GitHub"), _label("GitHub"))),
        FieldSpec("resume", ("input#_systemfield_resume", 'input[type=file][name*="resume" i]'), "file"),
        FieldSpec("cover_letter", ('textarea[name*="cover" i]', _label_for("Cover", "textarea"),
                                   _label("Cover", "textarea"))),
    ),
    "other": (),
}

# CAPTCHA or login wall: stop filling, hand the page to the user. A match counts only when it is VISIBLE
# and not inside INVISIBLE_CAPTCHA_CONTAINERS (see prefill.detect_blocker).
BLOCKER_SELECTORS = (
    'iframe[src*="recaptcha"]', 'iframe[src*="hcaptcha"]', 'iframe[src*="challenges.cloudflare.com"]',
    ".g-recaptcha", ".h-captcha", ".cf-turnstile", "[data-sitekey]", "#captcha", 'input[name*="captcha" i]',
    "input[type=password]",
)
# Every live Greenhouse/Ashby form checked 2026-12-12 loads invisible reCAPTCHA Enterprise (badge iframe in
# .grecaptcha-badge, visible on Greenhouse) and every Lever form an invisible hCaptcha (0-height .h-captcha,
# hidden iframes, hidden h-captcha-response input). These are score checks that only challenge on SUBMIT,
# which the prefill never does, so they are not blockers. A visible widget (e.g. reCAPTCHA v2 checkbox),
# a visible challenge or a visible password field still stops the prefill.
INVISIBLE_CAPTCHA_CONTAINERS = (".grecaptcha-badge",)


def fields_for(ats: str) -> tuple[FieldSpec, ...]:
    return FORMS.get(ats, ())


def split_name(full_name: str | None) -> tuple[str | None, str | None]:
    parts = (full_name or "").split()
    if not parts:
        return None, None
    return parts[0], (" ".join(parts[1:]) or None)


def values_for(package: dict, pdf_path: str | None) -> dict[str, str]:
    """Field → value from the package (only ALLOWED_FIELDS; empty values dropped)."""
    cand = package.get("candidate") or {}
    first, last = split_name(cand.get("full_name"))
    values = {
        "full_name": cand.get("full_name"), "first_name": first, "last_name": last,
        "email": cand.get("email"), "phone": cand.get("phone"),
        "linkedin_url": cand.get("linkedin_url"), "github_url": cand.get("github_url"),
        "resume": pdf_path, "cover_letter": package.get("cover_letter"),
    }
    return {k: str(v) for k, v in values.items() if v and k in ALLOWED_FIELDS}


def plan_fill(package: dict, pdf_path: str | None, ats: str | None = None) -> list[tuple[FieldSpec, str]]:
    """(spec, value) pairs to fill for this package's ATS; fields without a value are skipped."""
    values = values_for(package, pdf_path)
    return [(spec, values[spec.field]) for spec in fields_for(ats or package.get("ats") or "other")
            if spec.field in values]


# Declarations, agreements, consent and terms are legal acts of the candidate: never auto-ticked.
NEVER_TICK_WORDS = ("declaration", "declare", "agreement", "agree", "consent", "terms", "privacy policy",
                    "i certify", "i confirm", "i have read", "arbitration", "acknowledge", "authorize",
                    "authorise", "gdpr")


def is_declaration_label(label: str | None) -> bool:
    """True when a checkbox label is a declaration/agreement/consent/terms statement."""
    text = (label or "").lower()
    return any(word in text for word in NEVER_TICK_WORDS)


def may_tick(label: str | None) -> bool:
    """Prefill policy for checkboxes: always False. Kept as a function so tests and callers share one rule."""
    return False
