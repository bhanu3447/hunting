"""In-app notifications with dedup_key (unique per user). Builders return rows; emit() skips known keys."""
from __future__ import annotations

from datetime import datetime

EXCELLENT_MIN = 85
MATCH_MIN = 50


def note(user_id: str, kind: str, title: str, body: str | None, link: str | None, key: str) -> dict:
    return {"user_id": user_id, "kind": kind, "title": title, "body": body, "link": link, "dedup_key": key}


def emit(store, user_id: str, rows: list[dict]) -> int:
    """Insert rows whose dedup_key is new for this user (also de-duplicated within `rows`)."""
    unique = {r["dedup_key"]: r for r in rows}
    if not unique:
        return 0
    have = store.notification_keys(user_id, list(unique))
    fresh = [r for k, r in unique.items() if k not in have]
    store.insert_notifications(fresh)
    return len(fresh)


def run_notes(user_id: str, run_id: str, scored: list[dict], new_ids: set[str], per_source: dict) -> list[dict]:
    """new_matches (one per run), excellent_match (one per job), automation_failure (one per failed source)."""
    rows: list[dict] = []
    good_new = sorted((j for j in scored if j["id"] in new_ids and not j["ineligible"] and j["score"] >= MATCH_MIN),
                      key=lambda j: -j["score"])
    if good_new:
        top = "; ".join(f"{j['title']} at {j['company_name']} ({j['score']})" for j in good_new[:3])
        rows.append(note(user_id, "new_matches", f"{len(good_new)} new matching job(s)", top, "#/jobs",
                         f"new_matches:{run_id}"))
    for j in scored:
        if j["score"] >= EXCELLENT_MIN and not j["ineligible"]:
            rows.append(note(user_id, "excellent_match", f"Excellent match: {j['title']}",
                             f"{j['company_name']} - score {j['score']}", f"#/jobs?id={j['id']}",
                             f"excellent_match:{j['id']}"))
    for source, stats in sorted(per_source.items()):
        if stats.get("errors"):
            rows.append(note(user_id, "automation_failure", f"Source {source} failed",
                             str(stats["errors"][-1])[:300], "#/automation", f"automation_failure:{run_id}:{source}"))
    return rows


def expiry_notes(user_id: str, expired: list[dict], saved_ids: set[str]) -> list[dict]:
    return [note(user_id, "expiring_job", f"Saved job expired: {j['title']}",
                 f"{j['company_name']} no longer lists this job", f"#/jobs?id={j['id']}", f"expiring_job:{j['id']}")
            for j in expired if j["id"] in saved_ids]


def reminder_notes(user_id: str, follow_ups: list[dict], interviews: list[dict]) -> list[dict]:
    rows = [note(user_id, "follow_up", f"Follow up: {a['job_title']} at {a['company_name']}",
                 f"Follow-up date {a['follow_up_date']}", "#/tracker", f"follow_up:{a['id']}:{a['follow_up_date']}")
            for a in follow_ups]
    rows += [note(user_id, "interview", f"Interview within 24h ({i.get('round') or 'interview'})",
                  f"Scheduled at {_iso(i['scheduled_at'])}", "#/interviews",
                  f"interview:{i['id']}:{_iso(i['scheduled_at'])}") for i in interviews]
    return rows


def _iso(value) -> str:
    return value.isoformat() if isinstance(value, datetime) else str(value)
