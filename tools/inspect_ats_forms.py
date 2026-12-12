"""READ-ONLY inspection of live ATS application forms against the selectors in ``applications.ats_forms``.

Usage: python -m tools.inspect_ats_forms <ats> <url> [<ats> <url> ...] [--insecure] [--dump out.json]

Loads each page in headless Chromium, waits for the (often React-rendered) form, and reports which
``FieldSpec`` selectors match, which blockers (CAPTCHA/password) are present, the consent/declaration
checkboxes and the submit button. It NEVER types, uploads, ticks or clicks anything: only reads the DOM.
``--insecure`` ignores TLS errors (office TLS interception). Local manual tool, never run in CI.
"""

from __future__ import annotations

import argparse
import json
import sys

from applications import prefill
from applications.ats_forms import BLOCKER_SELECTORS, fields_for, is_declaration_label

# Describes every form control with its accessible label. Pure read.
_DUMP_JS = """() => {
  const lab = (el) => {
    if (el.labels && el.labels.length) return el.labels[0].innerText;
    const a = el.getAttribute('aria-label') || '';
    if (a) return a;
    const by = el.getAttribute('aria-labelledby');
    if (by) return by.split(' ').map((i) => (document.getElementById(i) || {}).innerText || '').join(' ');
    const c = el.closest('label, fieldset, div');
    return c ? c.innerText.slice(0, 120) : '';
  };
  return [...document.querySelectorAll('input, textarea, select, button')].map((el) => ({
    tag: el.tagName.toLowerCase(), type: el.getAttribute('type'), id: el.id, name: el.getAttribute('name'),
    required: el.required || el.getAttribute('aria-required') === 'true',
    visible: !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length),
    label: (lab(el) || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
  }));
}"""

SUBMIT_SELECTORS = ('button[type=submit]', 'input[type=submit]', 'button:has-text("Submit")')


def _count(page, sel) -> int:
    try:
        return page.locator(sel).count()
    except Exception:
        return -1  # selector not supported on this page


def inspect(page, ats: str) -> dict:
    fields = {}
    for spec in fields_for(ats):
        hits = {sel: _count(page, sel) for sel in spec.selectors}
        pick = prefill._first_file if spec.kind == "file" else prefill._first_visible  # same lookup as fill_page
        fields[spec.field] = {"matched": next((s for s, n in hits.items() if n > 0), None), "counts": hits,
                              "prefill_would_fill": pick(page, spec.selectors) is not None}
    controls = page.evaluate(_DUMP_JS)
    checkboxes = [c for c in controls if c["type"] == "checkbox"]
    return {
        "fields": fields,
        "blockers": {s: n for s in BLOCKER_SELECTORS if (n := _count(page, s)) > 0},
        "prefill_blocker": prefill.detect_blocker(page),  # None = prefill would fill (visible blockers only)
        "captcha_scripts": page.evaluate(
            "() => [...document.scripts].map(s => s.src).filter(s => /captcha|turnstile/i.test(s))"),
        "submit": {s: _count(page, s) for s in SUBMIT_SELECTORS},
        "declaration_checkboxes": [c["label"] for c in checkboxes if is_declaration_label(c["label"])],
        "controls": controls,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("pairs", nargs="+", help="ats url [ats url ...]")
    ap.add_argument("--insecure", action="store_true")
    ap.add_argument("--dump")
    args = ap.parse_args(argv)
    if len(args.pairs) % 2:
        ap.error("give ats/url pairs")
    from playwright.sync_api import sync_playwright

    out = {}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        ctx = browser.new_context(ignore_https_errors=args.insecure)
        for ats, url in zip(args.pairs[::2], args.pairs[1::2], strict=True):
            page = ctx.new_page()
            page.goto(url, wait_until="domcontentloaded", timeout=60000)
            if not prefill.wait_for_form(page, ats):
                print(f"{url}: no known identity field rendered", file=sys.stderr)
            page.wait_for_timeout(2000)
            out[url] = {"ats": ats, "final_url": page.url, **inspect(page, ats)}
            page.close()
        browser.close()
    for url, rep in out.items():
        print(f"\n== {rep['ats']} {url} -> {rep['final_url']}")
        for f, r in rep["fields"].items():
            state = ("OK " + r["matched"]) if r["matched"] else "MISSING"
            print(f"  {f:13} {state} (prefill would fill: {r['prefill_would_fill']})")
        print(f"  blockers(any)={rep['blockers']} prefill_blocker={rep['prefill_blocker']}")
        print(f"  captcha_scripts={rep['captcha_scripts']}")
        print(f"  submit={rep['submit']} declaration_checkboxes={rep['declaration_checkboxes']}")
    if args.dump:
        with open(args.dump, "w", encoding="utf-8") as fh:
            json.dump(out, fh, indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
