"""--mock: an httpx MockTransport that serves tests/fixtures instead of the network, plus the demo
user used by --dry-run (generic sample data, not anyone's real profile)."""
from __future__ import annotations

from pathlib import Path

import httpx

FIXTURES = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
DEMO_USER = "00000000-0000-0000-0000-000000000001"


def _fixture_for(url: httpx.URL) -> str | None:
    host, parts = url.host, [p for p in url.path.split("/") if p]
    fixed = {"remoteok.com": "remoteok.handwritten.json", "remotive.com": "remotive.handwritten.json",
             "www.arbeitnow.com": "arbeitnow.json", "weworkremotely.com": "weworkremotely.handwritten.xml"}
    if host in fixed:
        return fixed[host]
    boards = {"boards-api.greenhouse.io": "greenhouse", "api.lever.co": "lever", "api.ashbyhq.com": "ashby"}
    if host in boards and parts:
        return f"{boards[host]}_{parts[-1] if host != 'boards-api.greenhouse.io' else parts[-2]}.json"
    if host == "api.smartrecruiters.com" and len(parts) >= 4:  # /v1/companies/{id}/postings[/{postingId}]
        return "sources_p5/smartrecruiters_" + "_".join([parts[2]] + parts[4:5]) + ".json"
    if host == "apply.workable.com" and parts:  # recorded sample: workable_<slug>.<label>.json
        found = sorted((FIXTURES / "sources_p5").glob(f"workable_{parts[-1]}.*.json"))
        return f"sources_p5/{found[0].name}" if found else None
    return None


def handler(request: httpx.Request) -> httpx.Response:
    name = _fixture_for(request.url)
    path = FIXTURES / name if name else None
    if not path or not path.exists():
        return httpx.Response(404, json={"error": "no fixture"})
    ctype = "application/rss+xml" if name.endswith(".xml") else "application/json"
    return httpx.Response(200, content=path.read_bytes(), headers={"Content-Type": ctype})


def mock_transport() -> httpx.MockTransport:
    return httpx.MockTransport(handler)


def demo_store():
    from automation.db import MemoryStore

    prefs = {
        "user_id": DEMO_USER, "target_roles": ["Java Developer", "Backend Engineer", "Software Engineer"],
        "min_experience": 2, "max_experience": 5, "work_modes": ["remote"],
        "employment_types": ["full_time", "permanent"], "locations": ["India"], "salary_min": None,
        "salary_currency": None, "excluded_keywords": [], "weights": None,
        "greenhouse_boards": ["gitlab"], "lever_boards": ["palantir"], "ashby_boards": ["ashby"],
        "smartrecruiters_boards": ["BoschGroup"], "workable_boards": ["weekday-1"],
        "enabled_sources": ["remoteok", "remotive", "arbeitnow", "weworkremotely", "greenhouse", "lever", "ashby",
                            "smartrecruiters", "workable"],
        "daily_discover_limit": 100,
    }
    profile = {"user_id": DEMO_USER, "skills": ["Java", "Spring Boot", "Microservices", "REST", "SQL", "Kafka"],
               "years_experience": 3, "notice_period_days": 30}
    return MemoryStore(users=[prefs], profiles={DEMO_USER: profile},
                       requests=[{"id": "req-demo", "user_id": DEMO_USER, "processed_at": None}])
