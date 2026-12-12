"""Tier 2 guided search: parameterized search URLs for sites we never scrape.
URL patterns are each site's public search page; they may change without notice.
MUST stay identical to frontend/src/lib/searchLinks.ts (same vectors in tests/test_normalize.py and utils.test.ts).
Checked live 2026-12-12 (KB §3): Instahyre `skills`/`location`, Cutshort `free_text` (keyword only, location ignored),
Wellfound role slugs are curated (unknown slug → generic page), Hirist `/search/<slug>-jobs`."""
from __future__ import annotations

import re
from urllib.parse import quote

SITES = ["linkedin", "naukri", "instahyre", "cutshort", "wellfound", "hirist", "foundit", "indeed"]


def _enc(text: str) -> str:
    """Same output as JS encodeURIComponent."""
    return quote(text, safe="!'()*-._~")


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def _links_for(role: str, remote: bool, location: str, experience: int | None) -> dict[str, str]:
    q, slug, loc = _enc(role), _slug(role), _enc(location)
    where = "Remote" if remote else location
    exp = "" if experience is None else f"&experience={experience}"
    naukri_tail = "?k=" + q + ("&wfhType=2" if remote else f"&l={loc}") + exp
    insta_loc = "Work From Home" if remote else ("" if location.lower() == "india" else location)
    insta_tail = f"&location={_enc(insta_loc)}" if insta_loc else ""
    return {
        "linkedin": f"https://www.linkedin.com/jobs/search/?keywords={q}&location={loc}"
                    + ("&f_WT=2" if remote else "") + "&sortBy=DD",
        "naukri": f"https://www.naukri.com/{slug}-jobs" + ("" if remote else f"-in-{_slug(location)}") + naukri_tail,
        "instahyre": f"https://www.instahyre.com/search-jobs?skills={q}{insta_tail}",
        "cutshort": f"https://cutshort.io/search-jobs?free_text={q}",
        "wellfound": f"https://wellfound.com/role/r/{slug}" if remote else f"https://wellfound.com/role/l/{slug}/{_slug(location)}",
        "hirist": f"https://www.hirist.com/search/{slug}-jobs",
        "foundit": f"https://www.foundit.in/srp/results?query={q}&locations={_enc(where)}",
        "indeed": f"https://in.indeed.com/jobs?q={q}&l={_enc(where)}&sort=date",
    }


def build_search_links(roles: list[str], remote: bool = True, location: str = "India",
                       experience: int | None = None) -> list[dict[str, str]]:
    """One link per (role, site): [{site, role, url}]. Empty/duplicate roles are skipped."""
    links: list[dict[str, str]] = []
    seen: set[str] = set()
    loc = location.strip() or "India"
    for role in roles:
        key = role.strip().lower()
        if not key or key in seen:
            continue
        seen.add(key)
        for site, url in _links_for(role.strip(), remote, loc, experience).items():
            links.append({"site": site, "role": role.strip(), "url": url})
    return links
