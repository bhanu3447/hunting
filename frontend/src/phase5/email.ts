// In-browser email import: .eml / pasted text parsing, rules classification, PII masking, application matching.
// Email content is untrusted: only ever rendered as text, never as HTML.
import { decodeEntities } from '../lib/match';
import { localDay } from '../lib/format';
import type { Application, ApplicationInput, ApplicationStatus } from '../lib/types';
import type { EmailClass } from './types';

export const MAX_EML_BYTES = 1_000_000;
export const EXCERPT_CHARS = 500;

export interface ParsedEmail {
  subject: string;
  from: string;
  fromDomain: string | null;
  date: string | null; // UTC ISO
  messageId: string | null;
  body: string; // plain text
}

// ---------- parsing ----------

function decodeQP(s: string): string {
  const bytes: number[] = [];
  const src = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < src.length; i++) {
    const m = src[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(src.slice(i + 1, i + 3));
    if (m) {
      bytes.push(parseInt(src.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...new TextEncoder().encode(src[i]));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function decodeB64(s: string): string {
  try {
    const bin = atob(s.replace(/\s+/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return '';
  }
}

/** RFC 2047 encoded words in headers (=?utf-8?B?...?= / =?utf-8?Q?...?=). */
export function decodeWords(s: string): string {
  return s.replace(/=\?[^?]+\?([BbQq])\?([^?]*)\?=/g, (_, enc: string, txt: string) =>
    enc.toUpperCase() === 'B' ? decodeB64(txt) : decodeQP(txt.replace(/_/g, ' ')),
  );
}

/** HTML -> readable plain text (tags, scripts and styles removed, entities decoded). */
export function stripHtml(html: string): string {
  const noCode = html.replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const breaks = noCode.replace(/<\s*(br|\/p|\/div|\/li|\/tr|\/h\d)\s*\/?>/gi, '\n');
  return decodeEntities(breaks.replace(/<[^>]*>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitHead(raw: string): { headers: Map<string, string>; body: string } {
  const text = raw.replace(/\r\n/g, '\n');
  const cut = text.indexOf('\n\n');
  const head = cut < 0 ? text : text.slice(0, cut);
  const body = cut < 0 ? '' : text.slice(cut + 2);
  const headers = new Map<string, string>();
  for (const line of head.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) {
      const k = line.slice(0, i).trim().toLowerCase();
      if (!headers.has(k)) headers.set(k, line.slice(i + 1).trim());
    }
  }
  return { headers, body };
}

const looksLikeHeaders = (raw: string) => /^(?:[\w-]+:.*\r?\n)+/.test(raw) && /^(from|subject|date|to|received|message-id|return-path|mime-version|delivered-to):/im.test(raw.slice(0, 2000));

/** Picks text/plain (else stripped text/html) from a MIME entity, recursing into multiparts. */
function mimeText(headers: Map<string, string>, body: string, depth = 0): { text: string; html: boolean } {
  const ct = headers.get('content-type') ?? 'text/plain';
  const boundary = /boundary="?([^";]+)"?/i.exec(ct)?.[1];
  if (/^multipart\//i.test(ct) && boundary && depth < 5) {
    const parts = body.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith('--'));
    const decoded = parts.map((p) => {
      const sp = splitHead(p.replace(/^\n/, ''));
      return mimeText(sp.headers, sp.body, depth + 1);
    });
    return decoded.find((d) => !d.html && d.text.trim()) ?? decoded.find((d) => d.text.trim()) ?? { text: '', html: false };
  }
  const cte = (headers.get('content-transfer-encoding') ?? '').toLowerCase();
  const text = cte === 'base64' ? decodeB64(body) : cte === 'quoted-printable' ? decodeQP(body) : body;
  const html = /text\/html/i.test(ct);
  return { text: html ? stripHtml(text) : text, html };
}

export function domainOf(from: string): string | null {
  const m = /@([a-z0-9.-]+\.[a-z]{2,})/i.exec(from);
  return m ? m[1].toLowerCase() : null;
}

/** Parses an .eml file or pasted text. Pasted text without headers is treated as the body. */
export function parseEmail(raw: string): ParsedEmail {
  const src = raw.replace(/^\uFEFF/, '');
  if (!looksLikeHeaders(src)) {
    const body = /<\/?(html|body|div|p|br|table)\b/i.test(src) ? stripHtml(src) : src.trim();
    const subject = /^subject:\s*(.+)$/im.exec(body)?.[1]?.trim() ?? '';
    const from = /^from:\s*(.+)$/im.exec(body)?.[1]?.trim() ?? '';
    return { subject, from, fromDomain: domainOf(from), date: null, messageId: null, body };
  }
  const { headers, body } = splitHead(src);
  const from = decodeWords(headers.get('from') ?? '');
  const d = headers.get('date');
  const date = d && !Number.isNaN(Date.parse(d)) ? new Date(d).toISOString() : null;
  const mid = /<([^>]+)>/.exec(headers.get('message-id') ?? '')?.[1] ?? (headers.get('message-id') || null);
  return {
    subject: decodeWords(headers.get('subject') ?? ''),
    from,
    fromDomain: domainOf(from),
    date,
    messageId: mid ? mid.slice(0, 300) : null,
    body: mimeText(headers, body).text.trim(),
  };
}

// ---------- masking ----------

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 10+ digits with optional + and separators (dates like 2026-12-11 have only 8 digits and are kept).
const PHONE_RE = /(?<![\w])\+?\d(?:[\s().-]*\d){9,14}(?![\w])/g;

export function maskPii(text: string): string {
  return text.replace(EMAIL_RE, '[email]').replace(PHONE_RE, '[phone]');
}

export function excerptOf(body: string, n = EXCERPT_CHARS): string {
  return maskPii(body.replace(/\s+/g, ' ').trim()).slice(0, n);
}

// ---------- classification ----------

const RULES: { cls: Exclude<EmailClass, 'other'>; patterns: RegExp[] }[] = [
  { cls: 'offer', patterns: [/\boffer letter\b/, /\bpleased to (?:extend|offer)\b/, /\bjob offer\b/, /\b(?:extend|extending) (?:an|the|this) offer\b/, /\bcompensation package\b/, /\bwelcome (?:aboard|to the team)\b/] },
  { cls: 'rejection', patterns: [/\bunfortunately\b/, /\bnot (?:be )?(?:moving|proceeding) forward\b/, /\bdecided to (?:move|proceed|pursue) (?:forward )?with other\b/, /\bother candidates\b/, /\bnot (?:been )?selected\b/, /\bwill not be (?:moving|proceeding)\b/, /\bposition has been filled\b/, /\bregret to inform\b/] },
  { cls: 'interview_invite', patterns: [/\binterview\b/, /\bschedule (?:a|an|your) (?:call|chat|time)\b/, /\bavailability\b/, /\bcalendly\.com\b/, /\b(?:phone|technical|screening) (?:screen|round|call)\b/, /\bzoom\.us\b|\bmeet\.google\.com\b|\bteams\.microsoft\.com\b/, /\binvite you\b/] },
  { cls: 'application_confirmation', patterns: [/\bthank(?:s| you) for (?:applying|your application|your interest)\b/, /\bapplication (?:has been )?(?:received|submitted)\b/, /\bwe(?:'ve| have) received your application\b/, /\breceived your application\b/] },
  { cls: 'recruiter_outreach', patterns: [/\bcame across your profile\b/, /\byour (?:profile|background|experience) (?:on|caught|looks)\b/, /\bexciting (?:opportunity|role)\b/, /\bopen to (?:new )?(?:opportunities|roles)\b/, /\bi(?:'m| am) a (?:recruiter|talent)\b/, /\breaching out\b/, /\binterested in (?:exploring|a role|this opportunity)\b/] },
];

export interface Classification {
  classification: EmailClass;
  confidence: number; // 0..1, 2 decimals
  hits: string[];
}

/** First matching class in priority order (offer > rejection > interview > confirmation > outreach). */
export function classifyEmail(subject: string, body: string): Classification {
  const t = `${subject}\n${body}`.toLowerCase();
  const scored = RULES.map((r) => ({ cls: r.cls, hits: r.patterns.filter((p) => p.test(t)).map((p) => p.source) }));
  // An interview mention inside a rejection ("after your interview, unfortunately…") stays a rejection.
  const best = scored.find((s) => s.hits.length > 0);
  if (!best) return { classification: 'other', confidence: 0.3, hits: [] };
  const subjectBoost = RULES.find((r) => r.cls === best.cls)!.patterns.some((p) => p.test(subject.toLowerCase())) ? 0.1 : 0;
  const confidence = Math.min(0.95, 0.55 + 0.15 * (best.hits.length - 1) + subjectBoost);
  return { classification: best.cls, confidence: Math.round(confidence * 100) / 100, hits: best.hits };
}

export function suggestedStatus(cls: EmailClass, text = ''): ApplicationStatus | null {
  switch (cls) {
    case 'application_confirmation':
      return 'application_submitted';
    case 'rejection':
      return 'rejected';
    case 'offer':
      return 'offer_received';
    case 'recruiter_outreach':
      return 'recruiter_contacted';
    case 'interview_invite': {
      const t = text.toLowerCase();
      if (/\btechnical\b|\bcoding\b/.test(t)) return 'technical_interview';
      if (/\bmanager(?:ial)?\b/.test(t)) return 'managerial_interview';
      if (/\bhr\b|\bhuman resources\b/.test(t)) return 'hr_interview';
      return 'screening_scheduled';
    }
    default:
      return null;
  }
}

// ---------- matching ----------

const STOP = new Set(['inc', 'ltd', 'llc', 'gmbh', 'pvt', 'private', 'limited', 'corp', 'corporation', 'co', 'plc', 'the', 'demo', 'technologies', 'tech', 'labs', 'systems', 'software', 'solutions', 'group']);
const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));

/** Best application for this email by company-name tokens (subject/body/from domain) and job title; null if none. */
export function suggestApplication(email: ParsedEmail, apps: Application[]): Application | null {
  const hay = `${email.subject}\n${email.body}\n${email.fromDomain ?? ''}`.toLowerCase();
  let best: { a: Application; score: number } | null = null;
  for (const a of apps) {
    const ct = tokens(a.company_name);
    const hit = ct.filter((w) => new RegExp(`(?<![a-z0-9])${w}(?![a-z0-9])`).test(hay)).length;
    let score = ct.length ? hit / ct.length : 0;
    if (score > 0 && a.job_title && hay.includes(a.job_title.toLowerCase())) score += 0.5;
    if (score > 0 && (!best || score > best.score || (score === best.score && a.updated_at > best.a.updated_at))) best = { a, score };
  }
  return best && best.score >= 0.5 ? best.a : null;
}

/** Why accepting "submitted" is refused (null = allowed). Only an approved application with a confirmation email qualifies. */
export function suggestionBlockReason(app: Application, status: ApplicationStatus, cls: EmailClass): string | null {
  if (status !== 'application_submitted') return null;
  if ((app as { approval_status?: string }).approval_status !== 'approved') return 'Approve this application in the Application queue before marking it submitted.';
  if (cls !== 'application_confirmation') return 'Only an application-confirmation email can mark an application submitted.';
  return null;
}

/** Status patch for accepting a suggestion. Blocked "submitted" returns {} (no change); allowed one stores the email as confirmation. */
export function suggestionPatch(app: Application, status: ApplicationStatus, ev?: { id: string; subject: string | null; classification: EmailClass }): Partial<ApplicationInput> {
  if (status !== 'application_submitted') return { status };
  if (!ev || suggestionBlockReason(app, status, ev.classification)) return {};
  return { status, applied_at: app.applied_at ?? localDay(new Date()), confirmation: `Email ${ev.id}: ${ev.subject ?? '(no subject)'}`.slice(0, 1000) };
}
