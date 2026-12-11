"""Tier 2 guided search: parameterized search URLs for sites we never scrape.
URL patterns are each site's public search page; they may change without notice."""
from __future__ import annotations

import re
from urllib.parse import quote, quote_plus, urlencode

SITES = ["linkedin", "naukri", "instahyre", "cutshort", "wellfound", "hirist", "foundit", "indeed"]


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def _links_for(role: str, remote: bool, location: str) -> dict[str, str]:
    q, slug = role.strip(), _slug(role)
    li = {"keywords": q, "location": location}
    if remote:
        li["f_WT"] = "2"
    naukri = {"k": q} | ({"wfhType": "2"} if remote else {"l": location})
    where = "Remote" if remote else location
    remote_q = {"remote": "true"} if remote else {}
    cutshort_tail = "?remote=true" if remote else f"-in-{_slug(location)}"
    wellfound = f"r/{slug}" if remote else f"l/{slug}/{_slug(location)}"
    return {
        "linkedin": "https://www.linkedin.com/jobs/search/?" + urlencode(li),
        "naukri": f"https://www.naukri.com/{slug}-jobs?" + urlencode(naukri),
        "instahyre": "https://www.instahyre.com/search-jobs/?" + urlencode({"q": q} | remote_q),
        "cutshort": f"https://cutshort.io/jobs/{slug}-jobs{cutshort_tail}",
        "wellfound": f"https://wellfound.com/role/{wellfound}",
        "hirist": f"https://www.hirist.tech/search/{quote(slug)}.html",
        "foundit": "https://www.foundit.in/srp/results?" + urlencode({"query": q, "locations": where}),
        "indeed": f"https://in.indeed.com/jobs?q={quote_plus(q)}&l={quote_plus(where)}",
    }


def build_search_links(roles: list[str], remote: bool = True, location: str = "India") -> list[dict[str, str]]:
    """One link per (role, site): [{site, role, url}]. Empty/duplicate roles are skipped."""
    links: list[dict[str, str]] = []
    seen: set[str] = set()
    for role in roles:
        key = role.strip().lower()
        if not key or key in seen:
            continue
        seen.add(key)
        for site, url in _links_for(role, remote, location).items():
            links.append({"site": site, "role": role.strip(), "url": url})
    return links
