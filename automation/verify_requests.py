"""automation_requests with kind 'verify' (payload {"company_id"}): re-verify that one company right away,
ignoring the 14-day staleness rule, then mark the request processed. Fail-soft per request."""
from __future__ import annotations

from datetime import datetime

from automation.companies import verify_and_store
from job_sources.http import HttpClient


def process_verify_requests(store, http: HttpClient, requests: list[dict], now: datetime, log) -> dict:
    """Returns {"done": n, "failed": n, "missing": n}. A request is always marked processed (a company that
    no longer exists or a failing check must not be retried forever; the failure is logged)."""
    out = {"done": 0, "failed": 0, "missing": 0}
    if not requests:
        return out
    client = HttpClient(client=http.client, retries=0)  # one attempt per URL, shared transport
    for req in requests:
        company_id = (req.get("payload") or {}).get("company_id")
        try:
            company = store.get_company(req["user_id"], company_id) if company_id else None
            if company is None:
                out["missing"] += 1
            else:
                jobs = store.company_jobs(req["user_id"], company["id"])
                verify_and_store(store, client, company["id"], company["name"], jobs, now)
                out["done"] += 1
        except Exception as exc:  # one bad request must not stop the others or the discovery run
            out["failed"] += 1
            log.warning("verify_request_failed", request_id=req.get("id"), error=f"{type(exc).__name__}: {exc}")
        store.mark_request(req["id"], None, now)
    log.info("verify_requests", **out)
    return out
