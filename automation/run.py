"""CLI: python -m automation.run [--mock] [--dry-run] [--trigger schedule|manual|request] [--requests-only]

--mock      serve tests/fixtures instead of the network
--dry-run   in-memory store with a demo user; prints a JSON summary; needs no env
Exit codes: 0 success or partial success, 1 every user failed, 2 configuration error."""
from __future__ import annotations

import argparse
import json
import os
import sys

from automation.db import ConfigError, MemoryStore, PostgrestStore
from automation.log import JsonLogger
from automation.mock import demo_store, mock_transport
from automation.pipeline import Options, run
from job_sources.http import HttpClient


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="python -m automation.run", description="Discover and score jobs.")
    p.add_argument("--mock", action="store_true", help="use recorded fixtures instead of the network")
    p.add_argument("--dry-run", action="store_true", help="in-memory store, print JSON summary")
    p.add_argument("--trigger", choices=["schedule", "manual", "request"], default="schedule")
    p.add_argument("--requests-only", action="store_true", help="only users with a pending automation_request")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    secret = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    log = JsonLogger(secrets=[secret])
    try:
        store = demo_store() if args.dry_run else PostgrestStore.from_env()
    except ConfigError as exc:
        log.error("config_error", error=str(exc))
        print(f"error: {exc}", file=sys.stderr)
        return 2
    cache_dir = None if (args.mock or args.dry_run) else os.environ.get("HUNT_HTTP_CACHE_DIR", ".cache/http")
    http = HttpClient(transport=mock_transport() if args.mock else None, cache_dir=cache_dir or None)
    max_jobs = int(os.environ.get("HUNT_MAX_JOBS_PER_SOURCE") or 200)
    log.info("run_start", mock=args.mock, dry_run=args.dry_run, trigger=args.trigger,
             requests_only=args.requests_only)
    try:
        opts = Options(args.trigger, args.requests_only, max_jobs,
                       respect_hours=args.trigger == "schedule" and not args.dry_run)
        summary = run(store, http, opts, log)
    finally:
        http.close()
    if isinstance(store, MemoryStore):
        summary["dry_run"] = {
            "jobs_stored": len(store.jobs),
            "top_matches": sorted(
                ({"title": j["title"], "company": j["company_name"], "source": j["source"],
                  "score": store.matches[j["id"]]["score"], "category": store.matches[j["id"]]["category"],
                  "flags": store.matches[j["id"]]["breakdown"]["flags"]}
                 for j in store.jobs.values() if j["id"] in store.matches),
                key=lambda m: -m["score"])[:10],
            "companies": {c["name"]: c["status"] for c in store.companies.values()},
            "notifications": [n["kind"] for n in store.notifications],
            "daily_reports": len(store.daily_reports),
        }
    log.info("run_done", status=summary["status"], users=summary["users"])
    print(json.dumps(summary, indent=2, default=str))
    return 1 if summary["status"] == "failed" and summary["users"] else 0


if __name__ == "__main__":
    sys.exit(main())
