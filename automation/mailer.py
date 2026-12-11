"""Optional e-mail copy of the daily report over SMTP. Off unless SMTP_HOST and SMTP_TO are set.
Env: SMTP_HOST, SMTP_PORT (587; 465 = implicit TLS), SMTP_USER, SMTP_PASSWORD, SMTP_FROM (default SMTP_USER), SMTP_TO.
Credentials are never logged or put in an exception message."""
from __future__ import annotations

import os
import smtplib
import ssl
from collections.abc import Callable, Mapping
from email.message import EmailMessage


def configured(env: Mapping[str, str] | None = None) -> bool:
    env = os.environ if env is None else env
    return bool(env.get("SMTP_HOST", "").strip() and env.get("SMTP_TO", "").strip())


def report_text(summary: dict, day: str) -> tuple[str, str]:
    """(subject, plain-text body) for one daily report summary."""
    lines = [f"Daily report {day}", "",
             f"New jobs: {summary.get('new_jobs', 0)} (excellent {summary.get('excellent', 0)}, "
             f"good {summary.get('good', 0)})",
             f"Verified companies: {summary.get('verified_companies', 0)}",
             f"Awaiting approval: {summary.get('awaiting_approval', 0)}",
             f"Follow-ups due: {summary.get('follow_ups_due', 0)}; "
             f"interviews this week: {summary.get('interviews_upcoming', 0)}"]
    ai = summary.get("ai_usage")
    if ai:
        lines.append(f"AI today: {ai['requests_today']}/{ai['daily_limit']} requests, "
                     f"{ai['tokens_in_today']} in / {ai['tokens_out_today']} out tokens; "
                     f"month {ai['requests_month']}/{ai['monthly_limit']} requests")
    top = summary.get("top_jobs") or []
    if top:
        lines += ["", "Top jobs:", *[f"- {j['title']} at {j['company']} ({j['score']})" for j in top]]
    if summary.get("errors"):
        lines += ["", f"Errors: {len(summary['errors'])}"]
    return f"Job hunt daily report {day}", "\n".join(lines)


def send_report(summary: dict, day: str, env: Mapping[str, str] | None = None,
                smtp_factory: Callable[..., smtplib.SMTP] | None = None) -> bool:
    """Send the report; False when SMTP is not configured. Raises RuntimeError (no secrets in the text) on failure."""
    env = os.environ if env is None else env
    if not configured(env):
        return False
    host, port = env["SMTP_HOST"].strip(), int(env.get("SMTP_PORT") or 587)
    user, password = env.get("SMTP_USER", ""), env.get("SMTP_PASSWORD", "")
    subject, body = report_text(summary, day)
    msg = EmailMessage()
    msg["Subject"], msg["To"] = subject, env["SMTP_TO"].strip()
    msg["From"] = env.get("SMTP_FROM") or user or env["SMTP_TO"].strip()
    msg.set_content(body)
    factory = smtp_factory or (smtplib.SMTP_SSL if port == 465 else smtplib.SMTP)
    try:
        with factory(host, port, timeout=20) as smtp:
            if port != 465:
                smtp.starttls(context=ssl.create_default_context())
            if user:
                smtp.login(user, password)
            smtp.send_message(msg)
    except (OSError, smtplib.SMTPException) as exc:
        raise RuntimeError(f"smtp send failed: {type(exc).__name__}") from None
    return True
