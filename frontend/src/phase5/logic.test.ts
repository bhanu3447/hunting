import { describe, expect, it } from 'vitest';
import type { Application, JobWithMatch } from '../lib/types';
import { dailySeries, funnel, skillDemand, weeklySeries } from './analytics';
import { classifyEmail, excerptOf, maskPii, parseEmail, stripHtml, suggestApplication, suggestedStatus, suggestionBlockReason, suggestionPatch } from './email';
import { buildIcs, foldLine, icsEscape } from './ics';
import { generatePrep, prepProgress, QUESTION_BANK } from './prep';
import type { Interview } from './types';
import { localInputToUtc, utcToLocalInput } from './util';

const app = (p: Partial<Application>): Application => ({
  id: 'a1', job_id: null, company_name: 'Acme Corp', job_title: 'Java Developer', job_url: null, status: 'shortlisted', applied_at: null, resume_id: null, match_score: null,
  recruiter_name: null, recruiter_contact: null, follow_up_date: null, confirmation: null, salary_notes: null, offer_details: null, rejection_reason: null, notes: null,
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...p,
});

describe('email classification', () => {
  const cases: [string, string, string][] = [
    ['Your application to Acme', 'Thank you for applying! We have received your application for Java Developer.', 'application_confirmation'],
    ['Update on your application', 'Unfortunately, we have decided to move forward with other candidates.', 'rejection'],
    ['Interview invitation', 'We would like to schedule a technical interview. Please share your availability.', 'interview_invite'],
    ['Exciting opportunity', 'Hi, I came across your profile on LinkedIn and I am reaching out about an exciting opportunity.', 'recruiter_outreach'],
    ['Offer letter', 'We are pleased to extend an offer. Your offer letter is attached.', 'offer'],
    ['Newsletter', 'Our weekly product digest.', 'other'],
  ];
  it.each(cases)('%s -> %s', (subject, body, expected) => {
    expect(classifyEmail(subject, body).classification).toBe(expected);
  });
  it('rejection after an interview stays a rejection', () => {
    expect(classifyEmail('Your interview', 'Thanks for the interview. Unfortunately we will not be moving forward.').classification).toBe('rejection');
  });
  it('confidence is within 0..1 with 2 decimals', () => {
    const c = classifyEmail('Interview invitation', 'schedule a call, share your availability, technical round').confidence;
    expect(c).toBeGreaterThan(0.5);
    expect(c).toBeLessThanOrEqual(0.95);
    expect(Math.round(c * 100) / 100).toBe(c);
  });
  it('suggested status never auto-applies, only maps', () => {
    expect(suggestedStatus('rejection')).toBe('rejected');
    expect(suggestedStatus('interview_invite', 'technical round')).toBe('technical_interview');
    expect(suggestedStatus('interview_invite', 'quick chat')).toBe('screening_scheduled');
    expect(suggestedStatus('other')).toBeNull();
    expect(suggestionPatch(app({}), 'rejected')).toEqual({ status: 'rejected' });
  });
});

describe('suggestionPatch approval guard', () => {
  const ev = { id: 'e1', subject: 'Thanks for applying', classification: 'application_confirmation' as const };
  const approved = { ...app({}), approval_status: 'approved' } as Application;
  it('refuses submitted when not approved or not a confirmation email', () => {
    expect(suggestionPatch(app({}), 'application_submitted', ev)).toEqual({});
    expect(suggestionPatch(approved, 'application_submitted', { ...ev, classification: 'other' })).toEqual({});
    expect(suggestionPatch(approved, 'application_submitted')).toEqual({});
    expect(suggestionBlockReason(app({}), 'application_submitted', 'application_confirmation')).toMatch(/Approve/);
    expect(suggestionBlockReason(approved, 'application_submitted', 'other')).toMatch(/confirmation email/);
  });
  it('approved + confirmation email stores the event as confirmation', () => {
    const p = suggestionPatch(approved, 'application_submitted', ev);
    expect(p.status).toBe('application_submitted');
    expect(p.applied_at).toBeTruthy();
    expect(p.confirmation).toBe('Email e1: Thanks for applying');
    expect(suggestionBlockReason(approved, 'application_submitted', 'application_confirmation')).toBeNull();
  });
});

describe('PII masking', () => {
  it('masks emails and phone numbers but keeps dates', () => {
    const out = maskPii('Mail jane.doe+jobs@example.co.in or call +91 98765 43210 / (555) 123-4567 before 2026-12-11.');
    expect(out).not.toMatch(/jane|example|98765|123-4567/);
    expect(out).toContain('[email]');
    expect(out.match(/\[phone\]/g)).toHaveLength(2);
    expect(out).toContain('2026-12-11');
  });
  it('excerpt is masked, whitespace-collapsed and ≤500 chars', () => {
    const e = excerptOf(`hr@corp.com\n\n${'x '.repeat(600)}`);
    expect(e.startsWith('[email] x')).toBe(true);
    expect(e.length).toBeLessThanOrEqual(500);
  });
});

describe('email parsing', () => {
  it('parses .eml headers, encoded subject and multipart with HTML-only fallback stripped', () => {
    const eml = [
      'From: "Talent" <talent@acme.example>',
      'Subject: =?UTF-8?B?SW50ZXJ2aWV3IOKAkyBBY21l?=',
      'Date: Thu, 10 Dec 2026 09:30:00 +0530',
      'Message-ID: <abc123@acme.example>',
      'Content-Type: multipart/alternative; boundary="b1"',
      '',
      '--b1',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      '<html><style>p{}</style><body><p>Hello=2C</p><script>alert(1)</script><p>Let&#39;s schedule an interview</p></body></html>',
      '--b1--',
    ].join('\r\n');
    const p = parseEmail(eml);
    expect(p.subject).toBe('Interview – Acme');
    expect(p.fromDomain).toBe('acme.example');
    expect(p.messageId).toBe('abc123@acme.example');
    expect(p.date).toBe('2026-12-10T04:00:00.000Z');
    expect(p.body).toContain("Let's schedule an interview");
    expect(p.body).not.toMatch(/<|alert|p\{\}/);
  });
  it('treats pasted text without headers as body', () => {
    const p = parseEmail('Hi Demo,\nThank you for applying.');
    expect(p.messageId).toBeNull();
    expect(p.body).toContain('Thank you for applying');
  });
  it('stripHtml drops tags', () => {
    expect(stripHtml('<b>Hi</b><br>there &amp; you')).toBe('Hi\nthere & you');
  });
  it('suggests the application by company name', () => {
    const apps = [app({ id: 'a1', company_name: 'Acme Corp' }), app({ id: 'a2', company_name: 'Globex Inc' })];
    const email = parseEmail('Subject: Globex interview\n\nThe Globex team would like to talk.');
    expect(suggestApplication(email, apps)?.id).toBe('a2');
    expect(suggestApplication(parseEmail('Nothing relevant'), apps)).toBeNull();
  });
});

describe('.ics output', () => {
  const iv: Interview = {
    id: 'iv-1', application_id: 'a1', round: 'technical', scheduled_at: '2026-12-15T05:30:00.000Z', duration_min: 45, mode: 'video',
    meeting_link: 'https://meet.example.com/abc', interviewer: 'Sam; Lee, PhD', outcome: 'scheduled', notes: 'Bring\nportfolio', created_at: '2026-12-01T00:00:00Z',
  };
  it('builds a valid VEVENT with UTC times, escaping and CRLF', () => {
    const ics = buildIcs(iv, { company: 'Acme, Inc', title: 'Java Dev', now: new Date('2026-12-11T00:00:00Z') })!;
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART:20261215T053000Z');
    expect(ics).toContain('DTEND:20261215T061500Z');
    expect(ics).toContain('DTSTAMP:20261211T000000Z');
    expect(ics).toContain('UID:iv-1@hunting');
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('SUMMARY:Technical interview — Acme\\, Inc (Java Dev)');
    expect(unfolded).toContain('Interviewer: Sam\\; Lee\\, PhD');
    expect(unfolded).toContain('Notes: Bring\\nportfolio');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
  });
  it('returns null without a time and drops non-http links', () => {
    expect(buildIcs({ ...iv, scheduled_at: null }, { company: 'A', title: 'B' })).toBeNull();
    expect(buildIcs({ ...iv, meeting_link: 'javascript:alert(1)' }, { company: 'A', title: 'B' })).not.toContain('javascript');
  });
  it('folds long lines and escapes', () => {
    expect(icsEscape('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const f = foldLine('X'.repeat(160));
    expect(f.split('\r\n ').map((x) => x.length)).toEqual([75, 74, 11]);
  });
  it('datetime-local round trip goes through UTC', () => {
    const utc = localInputToUtc('2026-12-15T11:00')!;
    expect(utc.endsWith('Z')).toBe(true);
    expect(utcToLocalInput(utc)).toBe('2026-12-15T11:00');
    expect(localInputToUtc('')).toBeNull();
  });
});

describe('interview prep', () => {
  const job = {
    id: 'j1', title: 'Java Developer', description: 'Spring Boot, Kafka and PostgreSQL', tags: [], required_skills: [],
    match: { breakdown: { missing_skills: ['kafka', 'docker'], matched_skills: ['java'] } },
  } as unknown as JobWithMatch;
  it('picks categories from the JD and builds a checklist from missing skills', () => {
    const p = generatePrep('a1', job);
    const cats = new Set(p.topics.map((t) => t.category));
    expect([...cats]).toEqual(expect.arrayContaining(['Core Java', 'Spring Boot', 'Kafka', 'SQL', 'System design', 'Behavioral', 'HR']));
    expect(cats.has('Angular')).toBe(false);
    expect(p.checklist.map((c) => c.skill)).toEqual(['kafka', 'docker']);
    expect(p.progress).toBe(0);
    expect(p.generator).toBe('rules');
  });
  it('uses every category when there is no job', () => {
    expect(new Set(generatePrep('a1', null).topics.map((t) => t.category)).size).toBe(Object.keys(QUESTION_BANK).length);
  });
  it('progress = done / total, rounded', () => {
    const p = generatePrep('a1', job);
    expect(prepProgress(p)).toBe(0);
    const all = p.topics.length + p.checklist.length;
    p.topics[0].done = true;
    p.checklist[0].done = true;
    expect(prepProgress(p)).toBe(Math.round((200 / all)));
    expect(prepProgress({ topics: [], checklist: [] })).toBe(0);
    expect(prepProgress({ topics: [{ category: 'HR', question: 'q', done: true }], checklist: [] })).toBe(100);
  });
});

describe('analytics', () => {
  const now = new Date(2026, 11, 11, 12);
  it('daily series has 30 buckets and counts by local day', () => {
    const s = dailySeries([new Date(2026, 11, 11, 9).toISOString(), new Date(2026, 11, 11, 10).toISOString(), new Date(2026, 10, 1).toISOString()], 30, now);
    expect(s).toHaveLength(30);
    expect(s[29]).toEqual({ label: '12-11', value: 2 });
    expect(s.reduce((a, b) => a + b.value, 0)).toBe(2);
  });
  it('weekly series buckets by Monday weeks', () => {
    const s = weeklySeries(['2026-12-08', '2026-12-01', '2025-01-01'], 12, now);
    expect(s).toHaveLength(12);
    expect(s[11].value).toBe(1);
    expect(s[10].value).toBe(1);
  });
  it('funnel and skill demand', () => {
    const jobs = [
      { match: { breakdown: { matched_skills: ['java'], missing_skills: ['kafka'] } } },
      { match: { breakdown: { matched_skills: ['java', 'java'], missing_skills: [] } } },
    ] as unknown as JobWithMatch[];
    const apps = [app({ id: '1', status: 'application_submitted' }), app({ id: '2', status: 'technical_interview' }), app({ id: '3', status: 'offer_received' }), app({ id: '4' })];
    expect(funnel(jobs, apps, []).map((d) => d.value)).toEqual([2, 3, 2, 1]);
    expect(skillDemand(jobs)).toEqual([{ label: 'java', value: 2 }, { label: 'kafka', value: 1 }]);
  });
});
