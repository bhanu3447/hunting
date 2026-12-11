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
    return f'label:has-text("{text}") {tag}'


FORMS: dict[str, tuple[FieldSpec, ...]] = {
    # boards.greenhouse.io (classic) and job-boards.greenhouse.io (new) share these ids.
    "greenhouse": (
        FieldSpec("first_name", ("#first_name", 'input[name="job_application[first_name]"]')),
        FieldSpec("last_name", ("#last_name", 'input[name="job_application[last_name]"]')),
        FieldSpec("email", ("#email", 'input[name="job_application[email]"]')),
        FieldSpec("phone", ("#phone", 'input[name="job_application[phone]"]')),
        FieldSpec("linkedin_url", ('input[aria-label*="LinkedIn" i]', _label("LinkedIn"))),
        FieldSpec("github_url", ('input[aria-label*="GitHub" i]', _label("GitHub"))),
        FieldSpec("resume", ("input#resume[type=file]", 'input[type=file][name*="resume" i]',
                             'input[type=file][id*="resume" i]'), "file"),
        FieldSpec("cover_letter", ("textarea#cover_letter_text", "textarea#cover_letter",
                                   'textarea[name*="cover_letter" i]')),
    ),
    # jobs.lever.co/<org>/<id>/apply
    "lever": (
        FieldSpec("full_name", ('input[name="name"]',)),
        FieldSpec("email", ('input[name="email"]',)),
        FieldSpec("phone", ('input[name="phone"]',)),
        FieldSpec("linkedin_url", ('input[name="urls[LinkedIn]"]',)),
        FieldSpec("github_url", ('input[name="urls[GitHub]"]',)),
        FieldSpec("resume", ("input#resume-upload-input", 'input[type=file][name="resume"]'), "file"),
        FieldSpec("cover_letter", ('textarea[name="comments"]',)),
    ),
    # jobs.ashbyhq.com/<org>/<id>/application
    "ashby": (
        FieldSpec("full_name", ('input[name="_systemfield_name"]', "#_systemfield_name")),
        FieldSpec("email", ('input[name="_systemfield_email"]', "#_systemfield_email")),
        FieldSpec("phone", ('input[name="_systemfield_phone"]', "input[type=tel]")),
        FieldSpec("linkedin_url", ('input[name*="linkedin" i]', _label("LinkedIn"))),
        FieldSpec("github_url", ('input[name*="github" i]', _label("GitHub"))),
        FieldSpec("resume", ("input#_systemfield_resume", 'input[type=file][name*="resume" i]'), "file"),
        FieldSpec("cover_letter", ('textarea[name*="cover" i]', _label("Cover", "textarea"))),
    ),
    "other": (),
}

# CAPTCHA or login wall: stop filling, hand the page to the user.
BLOCKER_SELECTORS = (
    'iframe[src*="recaptcha"]', 'iframe[src*="hcaptcha"]', 'iframe[src*="challenges.cloudflare.com"]',
    ".g-recaptcha", ".h-captcha", ".cf-turnstile", "[data-sitekey]", "#captcha", 'input[name*="captcha" i]',
    "input[type=password]",
)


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
                    "i certify", "acknowledge", "authorize", "authorise", "gdpr")


def is_declaration_label(label: str | None) -> bool:
    """True when a checkbox label is a declaration/agreement/consent/terms statement."""
    text = (label or "").lower()
    return any(word in text for word in NEVER_TICK_WORDS)


def may_tick(label: str | None) -> bool:
    """Prefill policy for checkboxes: always False. Kept as a function so tests and callers share one rule."""
    return False
