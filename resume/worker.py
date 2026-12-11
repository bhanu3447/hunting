"""Resume generation worker: ``python -m resume.worker [--dry-run] [--max N]``.

For each pending ``generation_requests`` row: analyze JD -> tailor (AI when settings + quota allow,
else rules) -> cover letter (AI or rules) -> render PDF/DOCX/cover PDF -> upload -> insert a
``draft`` resume version -> mark the request done / failed. When the AI quota is exhausted the
rules draft is still saved and the request is ``done``; tailor notes go to ``jd_analysis.notes``. Each request is
isolated: one failure never stops the next. Logs are JSON lines with secrets masked.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from resume.cover_letter import cover_letter_rules
from resume.render import render_cover_letter_pdf, render_docx, render_pdf
from resume.store import DOCX_MIME, PDF_MIME, MemoryStore, SupabaseStore, version_paths

NO_STRUCTURED = ("Master resume has no confirmed structured content. Open Profile > Resume, review the "
                 "structured resume and save it, then request generation again.")
SECRET_ENV = ("SUPABASE_SERVICE_ROLE_KEY", "GEMINI_API_KEY", "SUPABASE_ANON_KEY", "OPENAI_API_KEY")
_SECRET_PATTERNS = [
    re.compile(r"(?i)bearer\s+[\w.\-]+"),
    re.compile(r"eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}"),          # JWT (Supabase keys)
    re.compile(r"AIza[\w-]{20,}"),                              # Google API keys
    re.compile(r"(?i)((?:api[_-]?key|apikey|key|token|secret)=)[^&\s\"']+"),
]


# ---------------------------------------------------------------- logging


def mask(text: Any) -> str:
    out = str(text)
    for name in SECRET_ENV:
        value = os.environ.get(name, "")
        if len(value) >= 8:
            out = out.replace(value, "***")
    for pat in _SECRET_PATTERNS:
        out = pat.sub(lambda m: (m.group(1) if m.groups() else "") + "***", out)
    return out


def log(event: str, level: str = "info", **fields) -> None:
    rec = {"ts": datetime.now(UTC).isoformat(timespec="seconds"), "level": level, "event": event, **fields}
    print(mask(json.dumps(rec, default=str, ensure_ascii=False)), flush=True)


# ---------------------------------------------------------------- pipeline (injectable for tests)


def _default(name: str):
    """Lazy import of the AI agent's modules so render/store stay importable without them."""
    if name == "analyze":
        from resume.analyze import analyze_jd
        return analyze_jd
    if name == "tailor":
        from resume.tailor import tailor
        return tailor
    if name == "get_provider":
        from ai.provider import get_provider
        return get_provider
    if name == "match":
        from matching.engine import match
        return match
    from ai.usage import UsageGuard
    return UsageGuard


@dataclass
class Pipeline:
    analyze: Any = None
    tailor: Any = None
    get_provider: Any = None
    usage_guard: Any = None
    match: Any = None
    cover_rules: Any = cover_letter_rules
    renderers: dict = field(default_factory=lambda: {"pdf": render_pdf, "docx": render_docx,
                                                     "cover": render_cover_letter_pdf})

    def fn(self, name: str):
        value = getattr(self, name)
        if value is None:
            value = _default(name)
            setattr(self, name, value)
        return value


class RequestError(Exception):
    """Expected, user-facing failure (message is stored on the request)."""


def _provider_name(provider, settings: dict) -> str:
    return str(getattr(provider, "name", None) or settings.get("ai_provider") or "unknown")


def _ai_tools(store, pipe: Pipeline, req: dict, settings: dict) -> dict:
    """provider/guard/cache for tailor(); all None when AI is off or unavailable."""
    if not (req.get("use_ai", True) and settings.get("ai_enabled")):
        return {"provider": None, "guard": None, "cache": None}
    provider = pipe.fn("get_provider")(settings)
    if provider is None:
        return {"provider": None, "guard": None, "cache": None}
    guard = pipe.fn("usage_guard")(store, req["user_id"], _provider_name(provider, settings),
                                   settings.get("ai_daily_request_limit"), settings.get("ai_monthly_request_limit"))
    return {"provider": provider, "guard": guard, "cache": store}


def _load(store, req: dict) -> tuple[dict, dict, dict]:
    uid = req["user_id"]
    job = store.get_job(uid, req["job_id"])
    if not job:
        raise RequestError("Job not found (it may have been deleted).")
    resume = store.get_resume(uid, req["base_resume_id"])
    if not resume:
        raise RequestError("Base resume not found (it may have been deleted).")
    master = resume.get("structured")
    if not isinstance(master, dict) or not master:
        raise RequestError(NO_STRUCTURED)
    return job, resume, master


def _estimated_score(store, pipe: Pipeline, req: dict, job: dict, content: dict) -> int | None:
    """Match score (matching.engine) of the job against the profile, with the tailored resume's skills
    when the profile has none. None when the user has no profile or preferences yet."""
    profile, prefs = store.get_profile(req["user_id"]), store.get_preferences(req["user_id"])
    if not profile or not prefs:
        return None
    if not profile.get("skills"):
        profile = {**profile, "skills": content.get("skills") or []}
    score = pipe.fn("match")(job, profile, prefs).get("score")
    return max(0, min(100, int(score))) if isinstance(score, int | float) else None


def _save(store, pipe: Pipeline, req: dict, ctx: dict, result: dict, cover: str) -> dict:
    content = result["content"]
    version_id = str(uuid.uuid4())
    paths = version_paths(req["user_id"], version_id)
    files = {"pdf": (pipe.renderers["pdf"](content), PDF_MIME), "docx": (pipe.renderers["docx"](content), DOCX_MIME),
             "cover": (pipe.renderers["cover"](cover, content), PDF_MIME)}
    uploaded: list[str] = []
    try:
        for key, (data, mime) in files.items():
            store.upload(paths[key], data, mime)
            uploaded.append(paths[key])
        return _insert_version(store, req, ctx, result, cover, version_id, paths, pipe)
    except Exception:
        _cleanup_uploads(store, uploaded)
        raise


def _cleanup_uploads(store, paths: list[str]) -> None:
    """Best-effort delete of files uploaded for a version that was never saved. Never raises."""
    for path in paths:
        try:
            store.delete(path)
        except Exception as exc:  # noqa: BLE001 - cleanup must not mask the original error
            log("cleanup_failed", level="warn", path=path, error=mask(exc))


def _insert_version(store, req: dict, ctx: dict, result: dict, cover: str, version_id: str, paths: dict,
                    pipe: Pipeline) -> dict:
    content = result["content"]
    analysis = {**(ctx["analysis"] or {}), "notes": list(result.get("notes") or []),
                "quota_paused": bool(result.get("quota_paused"))}
    row = {"id": version_id, "user_id": req["user_id"], "base_resume_id": ctx["resume"]["id"],
           "job_id": req["job_id"], "version": store.next_version(req["user_id"], req["job_id"]), "content": content,
           "cover_letter": cover, "jd_analysis": analysis, "keyword_coverage": result.get("keyword_coverage"),
           "estimated_score": _estimated_score(store, pipe, req, ctx["job"], content),
           "generator": result.get("generator") or "rules", "ai_model": result.get("ai_model"),
           "validation": result.get("validation"), "pdf_path": paths["pdf"], "docx_path": paths["docx"]}
    return store.insert_version(row)


def process_request(store, req: dict, pipe: Pipeline) -> dict:
    """Run one request end to end. Raises on failure; caller marks it failed."""
    job, resume, master = _load(store, req)
    settings = store.get_settings(req["user_id"])
    analysis = pipe.fn("analyze")(job)
    tools = _ai_tools(store, pipe, req, settings)
    result = pipe.fn("tailor")(master, job, analysis, user_id=req["user_id"], **tools)
    if not isinstance(result, dict) or not isinstance(result.get("content"), dict):
        raise RequestError("Tailoring returned no resume content.")
    cover = result.get("cover_letter") or pipe.cover_rules(master, job, analysis)
    ctx = {"job": job, "resume": resume, "analysis": analysis}
    version = _save(store, pipe, req, ctx, result, cover)
    store.mark_request(req["id"], "done", None, version["id"])
    return {"request_id": req["id"], "status": "done", "version_id": version["id"], "version": version["version"],
            "generator": version.get("generator"), "validation_ok": (version.get("validation") or {}).get("ok"),
            "quota_paused": bool(result.get("quota_paused")), "estimated_score": version.get("estimated_score")}


def _fail(store, req: dict, exc: Exception) -> dict:
    msg = str(exc) if isinstance(exc, RequestError) else f"Generation failed: {type(exc).__name__}: {exc}"
    msg = mask(msg)[:500]
    log("request_failed", "error", request_id=req.get("id"), error=msg)
    try:
        store.mark_request(req["id"], "failed", msg)
    except Exception as mark_exc:  # noqa: BLE001 - keep processing other requests
        log("mark_failed_error", "error", request_id=req.get("id"), error=mask(mark_exc))
    return {"request_id": req.get("id"), "status": "failed", "error": msg}


def run(store, max_requests: int = 5, pipe: Pipeline | None = None) -> list[dict]:
    pipe = pipe or Pipeline()
    claimed = store.claim_pending(max_requests)
    log("claimed", count=len(claimed))
    outcomes = []
    for req in claimed:
        try:
            out = process_request(store, req, pipe)
            log("request_done", **out)
        except Exception as exc:  # noqa: BLE001 - per-request isolation
            out = _fail(store, req, exc)
        outcomes.append(out)
    return outcomes


# ---------------------------------------------------------------- dry run

DEMO_USER = "00000000-0000-4000-8000-000000000001"
DEMO_JOB = {
    "id": "00000000-0000-4000-8000-0000000000a1", "user_id": DEMO_USER, "company_name": "Demo Corp",
    "title": "Java Backend Engineer (Spring Boot)", "location": "Remote, India", "remote_status": "remote",
    "description": ("We are hiring a Java Backend Engineer with 2-5 years of experience. You will build Spring Boot "
                    "microservices and REST APIs on PostgreSQL, work with Kafka and Docker, and write JUnit tests. "
                    "Nice to have: Kubernetes, AWS."),
    "required_skills": ["Java", "Spring Boot", "PostgreSQL"], "tags": ["java", "backend"],
}


def dry_run_store() -> MemoryStore:
    fixture = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "resume_render_sample.json"
    master = json.loads(fixture.read_text(encoding="utf-8"))
    resume = {"id": "00000000-0000-4000-8000-0000000000b1", "user_id": DEMO_USER, "is_master": True,
              "structured": master}
    req = {"id": "00000000-0000-4000-8000-0000000000c1", "user_id": DEMO_USER, "job_id": DEMO_JOB["id"],
           "base_resume_id": resume["id"], "use_ai": False}
    profile = {"user_id": DEMO_USER, "years_experience": 4, "skills": master.get("skills") or []}
    prefs = {"user_id": DEMO_USER, "target_roles": ["Java Backend Engineer"], "work_modes": ["remote"],
             "employment_types": ["full_time", "permanent"]}
    return MemoryStore(requests=[req], jobs=[DEMO_JOB], resumes=[resume], profiles={DEMO_USER: profile},
                       preferences={DEMO_USER: prefs})


def write_files(store: MemoryStore, out_dir: Path) -> list[Path]:
    written = []
    for path, (data, _mime) in store.files.items():
        target = out_dir / Path(path).name
        target.write_bytes(data)
        written.append(target)
    return written


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m resume.worker", description=__doc__.splitlines()[0])
    ap.add_argument("--dry-run", action="store_true", help="offline: in-memory store seeded from fixtures")
    ap.add_argument("--max", type=int, default=5, help="max requests to process (default 5)")
    args = ap.parse_args(argv)
    if args.dry_run:
        store = dry_run_store()
        outcomes = run(store, args.max, Pipeline(get_provider=lambda _settings: None))
        out_dir = Path(tempfile.mkdtemp(prefix="hunting-dryrun-"))
        files = write_files(store, out_dir)
        print(json.dumps({"summary": outcomes, "output_dir": str(out_dir), "files": [f.name for f in files]},
                         indent=2, default=str))
        return 0 if all(o["status"] != "failed" for o in outcomes) else 1
    try:
        store = SupabaseStore.from_env()
    except Exception as exc:  # noqa: BLE001
        log("config_error", "error", error=mask(exc))
        return 2
    try:
        outcomes = run(store, args.max)
    except Exception as exc:  # noqa: BLE001 - queue unreachable: fail the job run
        log("run_error", "error", error=mask(exc))
        return 1
    finally:
        store.close()
    log("run_finished", processed=len(outcomes), by_status=_count(outcomes))
    return 0


def _count(outcomes: list[dict]) -> dict:
    counts: dict[str, int] = {}
    for o in outcomes:
        counts[o["status"]] = counts.get(o["status"], 0) + 1
    return counts


if __name__ == "__main__":
    sys.exit(main())
