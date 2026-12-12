"""LOCAL-only assisted prefill (never run in CI). Needs ``pip install -r requirements-local.txt`` and
``python -m playwright install chromium``.

    python -m applications.prefill --application <id>      # SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from env
    python -m applications.prefill --package package.json [--pdf resume.pdf]
    python -m applications.prefill --dry-run [--form greenhouse|lever]   # local fixture form, no DB

Opens the official apply link in a headed Chromium, fills only identity fields, links, the approved
resume PDF and the cover letter (``ats_forms``), highlights everything left for the user and stops.
It NEVER clicks submit, never touches a CAPTCHA and stops filling at a CAPTCHA/login wall. After the
browser is closed it asks on stdin whether the user submitted; only a "yes" plus a confirmation text
or a confirmed date records ``application_submitted`` (``submitted_via = prefill_assisted``).
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from collections.abc import Callable
from datetime import date
from pathlib import Path

from applications.ats_forms import BLOCKER_SELECTORS, INVISIBLE_CAPTCHA_CONTAINERS, fields_for, plan_fill
from applications.prepare import PrepareError, build_package, transition, utc_now
from resume.store import BUCKET, StoreError, SupabaseStore

FIXTURE_FORMS = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "forms"

REVIEW_MESSAGE = "Review and submit yourself. Close the browser window when you are done."

# Outlines empty required inputs and the labels of unanswered questions. Returns how many were marked.
_HIGHLIGHT_JS = """(questions) => {
  const mark = (el) => { el.style.outline = '3px solid #e11d48'; el.dataset.huntUnanswered = '1'; };
  let n = 0;
  const norm = (s) => (s || '').toLowerCase().replace(/\\s+/g, ' ').trim();
  const wanted = questions.map(norm).filter(Boolean);
  document.querySelectorAll('input, textarea, select').forEach((el) => {
    const req = el.required || el.getAttribute('aria-required') === 'true';
    const empty = el.type === 'file' ? !(el.files && el.files.length) : !el.value;
    if (req && empty && el.type !== 'hidden') { mark(el); n++; }
  });
  document.querySelectorAll('label').forEach((lab) => {
    const t = norm(lab.textContent);
    if (wanted.some((q) => t.includes(q) || (t.length > 3 && q.includes(t)))) { mark(lab); n++; }
  });
  return n;
}"""


class PrefillError(RuntimeError):
    pass


# ------------------------------------------------------------------ data access


class ApplicationStore(SupabaseStore):
    """PostgREST/Storage reads + the one write the prefill does (service key, local machine only)."""

    def get_application(self, app_id: str) -> dict | None:
        return self._one("applications", {"id": f"eq.{app_id}", "select": "*"})

    def get_user_applications(self, user_id: str) -> list[dict]:
        return self._rows("applications", {"user_id": f"eq.{user_id}",
                                           "select": "id,job_id,job_url,status,applied_at,submitted_confirmed_at"})

    def get_version(self, user_id: str, version_id: str) -> dict | None:
        return self._one("resume_versions", {"id": f"eq.{version_id}", "user_id": f"eq.{user_id}", "select": "*"})

    def get_answers(self, user_id: str) -> list[dict]:
        return self._rows("candidate_answers", {"user_id": f"eq.{user_id}", "select": "*"})

    def download(self, path: str) -> bytes:
        return self._send("GET", f"/storage/v1/object/{BUCKET}/{path}").content

    def update_application(self, app_id: str, patch: dict) -> None:
        self._write("PATCH", "applications", patch, {"id": f"eq.{app_id}"})

    def audit(self, user_id: str, action: str, entity_id: str, details: dict) -> None:
        self._write("POST", "audit_logs", {"user_id": user_id, "actor": "user", "action": action,
                                           "entity": "application", "entity_id": entity_id, "details": details})


def load_from_db(store: ApplicationStore, app_id: str, workdir: Path) -> tuple[dict, dict, str | None]:
    """(application, package, local pdf path) for one application."""
    app = store.get_application(app_id)
    if not app:
        raise PrefillError(f"application {app_id} not found")
    uid = app["user_id"]
    if app.get("approval_status") != "approved":
        raise PrefillError("approve the application package in the app first (approval_status must be 'approved')")
    if not app.get("resume_version_id"):
        raise PrefillError("application has no resume version: prepare and approve it first")
    version = store.get_version(uid, app["resume_version_id"])
    package = app.get("package") or build_package(
        app, store.get_job(uid, app["job_id"]) if app.get("job_id") else None, store.get_profile(uid), version,
        store.get_answers(uid), others=store.get_user_applications(uid))
    pdf = None
    if version and version.get("pdf_path"):
        pdf_file = workdir / "resume.pdf"
        pdf_file.write_bytes(store.download(version["pdf_path"]))
        pdf = str(pdf_file)
    return app, package, pdf


# ------------------------------------------------------------------ browser


def _first_visible(page, selectors):
    for sel in selectors:
        loc = page.locator(sel)
        try:
            if loc.count() and loc.first.is_visible():
                return loc.first
        except Exception:  # invalid selector on this page: try the next one
            continue
    return None


def detect_blocker(page) -> str | None:
    """First blocker selector with a VISIBLE match outside the invisible-CAPTCHA badge. Hidden/invisible
    score CAPTCHAs (present on every live Greenhouse/Lever/Ashby form) only act on submit, which the user does."""
    badge = ", ".join(INVISIBLE_CAPTCHA_CONTAINERS)
    for sel in BLOCKER_SELECTORS:
        try:
            loc = page.locator(sel)
            n = loc.count()
        except Exception:
            continue
        for i in range(n):
            try:
                el = loc.nth(i)
                if not el.is_visible():
                    continue
            except Exception:
                continue
            try:
                if not el.evaluate("(e, b) => !!e.closest(b)", badge):
                    return sel
            except Exception:  # visible but uncheckable: fail safe, treat as blocked
                return sel
    return None


FORM_WAIT_MS = 20000
_ANCHOR_FIELDS = ("email", "first_name", "full_name")


def wait_for_form(page, ats: str | None, timeout_ms: int = FORM_WAIT_MS) -> bool:
    """Live ATS forms are React-rendered after DOMContentLoaded: wait for an identity field (attached) and
    for the load event (CAPTCHA widgets render late) before detecting blockers or filling."""
    sels = [s for spec in fields_for(ats or "other") if spec.field in _ANCHOR_FIELDS
            for s in spec.selectors if not s.startswith("xpath=")]
    found = False
    if sels:
        try:
            page.wait_for_selector(", ".join(sels), state="attached", timeout=timeout_ms)
            found = True
        except Exception:  # not one of the known forms (or changed markup): fill what is there
            pass
    try:
        page.wait_for_load_state("load", timeout=timeout_ms)
    except Exception:
        pass
    return found


def fill_page(page, package: dict, pdf_path: str | None) -> dict:
    """Fill the allowed fields on an open page. Never clicks. Returns a report."""
    blocker = detect_blocker(page)
    if blocker:
        return {"status": "blocked", "blocker": blocker, "filled": [], "missing": [], "highlighted": 0}
    filled, missing = [], []
    for spec, value in plan_fill(package, pdf_path):
        loc = _first_visible(page, spec.selectors) if spec.kind == "text" else _first_file(page, spec.selectors)
        if loc is None:
            missing.append(spec.field)
            continue
        if spec.kind == "file":
            loc.set_input_files(value)
        else:
            loc.fill(value)
        filled.append(spec.field)
    highlighted = page.evaluate(_HIGHLIGHT_JS, list(package.get("unanswered") or []))
    return {"status": "filled", "blocker": None, "filled": filled, "missing": missing, "highlighted": highlighted}


def _first_file(page, selectors):
    """File inputs are often visually hidden behind a button: match them without the visibility check."""
    for sel in selectors:
        try:
            loc = page.locator(sel)
            if loc.count():
                return loc.first
        except Exception:
            continue
    return None


def run_browser(package: dict, url: str, pdf_path: str | None, *, headless: bool = False,
                wait_for_close: bool = True, inspect: Callable | None = None) -> dict:
    """Open ``url``, fill, highlight, then hand the page to the user (headed) until it is closed."""
    from playwright.sync_api import sync_playwright  # local-only dependency

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=headless)
        try:
            page = browser.new_context().new_page()
            page.goto(url, wait_until="domcontentloaded")
            wait_for_form(page, package.get("ats"))
            report = fill_page(page, package, pdf_path)
            if report["status"] == "blocked":
                print(f"CAPTCHA/login wall detected ({report['blocker']}): nothing filled. Continue manually.")
            else:
                print(f"Filled: {', '.join(report['filled']) or 'nothing'}; not found: "
                      f"{', '.join(report['missing']) or '-'}; highlighted for you: {report['highlighted']}")
            for q in package.get("unanswered") or []:
                print(f"  - answer yourself: {q}")
            print(REVIEW_MESSAGE)
            if inspect:
                report["inspect"] = inspect(page)
            if wait_for_close and not headless:
                page.wait_for_event("close", timeout=0)
            return report
        finally:
            browser.close()


# ------------------------------------------------------------------ confirmation


def ask_confirmation(ask: Callable[[str], str] = input) -> tuple[str | None, str | None] | None:
    """None when not submitted; else (confirmation text, confirmed ISO date)."""
    if ask("Did you submit the application? [y/N] ").strip().lower() not in ("y", "yes"):
        return None
    text = ask("Confirmation number/message (Enter if none): ").strip()
    if text:
        return text, None
    when = ask(f"Submission date YYYY-MM-DD [{date.today().isoformat()}]: ").strip() or date.today().isoformat()
    date.fromisoformat(when)  # validate
    return None, when


def record_submission(application: dict, answer, store: ApplicationStore | None) -> dict | None:
    """Patch for the confirmed submission; written to the DB only when a store is given."""
    if answer is None:
        print("Not recorded: the application stays as it is.")
        return None
    text, when = answer
    patch = transition(application, "application_submitted", text, when, submitted_via="prefill_assisted")
    if store is not None:
        store.update_application(application["id"], patch)
        try:
            store.audit(application["user_id"], "application.submitted", application["id"],
                        {"via": "prefill_assisted", "at": utc_now()})
        except StoreError as exc:
            print(f"warning: audit log not written ({exc})", file=sys.stderr)
        print("Recorded as application_submitted.")
    else:
        print("Dry run: would record " + json.dumps(patch))
    return patch


# ------------------------------------------------------------------ CLI


def sample_package(form: str) -> dict:
    return {
        "application_id": None, "ats": form, "apply_url": None,
        "candidate": {"full_name": "Test Candidate", "email": "candidate@example.com", "phone": "+91 90000 00000",
                      "linkedin_url": "https://www.linkedin.com/in/example", "github_url": "https://github.com/example"},
        "cover_letter": "Dear hiring team, ...",
        "unanswered": ["What is your expected CTC?", "Gender"],
    }


def fixture_url(form: str) -> str:
    path = FIXTURE_FORMS / f"{form}.html"
    if not path.exists():
        raise PrefillError(f"no fixture form {path}")
    return path.as_uri()


def _sample_pdf(workdir: Path) -> str:
    pdf = workdir / "resume.pdf"
    pdf.write_bytes(b"%PDF-1.4\n% dry-run placeholder\n%%EOF\n")
    return str(pdf)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m applications.prefill", description=__doc__.split("\n\n")[0])
    src = ap.add_mutually_exclusive_group()
    src.add_argument("--application", help="applications.id (reads Supabase with the service key from env)")
    src.add_argument("--package", help="package JSON file")
    ap.add_argument("--pdf", help="approved resume PDF (with --package)")
    ap.add_argument("--dry-run", action="store_true", help="open a local fixture form; never writes to the DB")
    ap.add_argument("--form", default=None, choices=("greenhouse", "lever"), help="fixture for --dry-run")
    ap.add_argument("--headless", action="store_true", help="no window, no waiting (smoke test only)")
    args = ap.parse_args(argv)
    if not (args.application or args.package or args.dry_run):
        ap.error("give --application, --package or --dry-run")

    with tempfile.TemporaryDirectory(prefix="hunt-prefill-") as tmp:
        workdir = Path(tmp)
        store = None
        try:
            if args.application:
                store = ApplicationStore.from_env()
                application, package, pdf = load_from_db(store, args.application, workdir)
            elif args.package:
                package = json.loads(Path(args.package).read_text(encoding="utf-8"))
                application = {"id": package.get("application_id"), "approval_status": "approved"}
                pdf = args.pdf
            else:
                package = sample_package(args.form or "greenhouse")
                application, pdf = {"id": None, "approval_status": "approved"}, _sample_pdf(workdir)
            if args.dry_run:
                form = args.form or (package.get("ats") if package.get("ats") in ("greenhouse", "lever")
                                     else "greenhouse")
                package = {**package, "ats": form}
                url, pdf = fixture_url(form), pdf or _sample_pdf(workdir)
                store = None  # dry run never writes
            else:
                url = package.get("apply_url")
                if not url:
                    raise PrefillError("package has no apply_url")
            run_browser(package, url, pdf, headless=args.headless)
            if args.headless:
                return 0
            record_submission(application, ask_confirmation(), store if application.get("id") else None)
            return 0
        except (PrefillError, PrepareError, StoreError, ValueError) as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 2
        finally:
            if store is not None:
                store.close()


if __name__ == "__main__":
    sys.exit(main())
