import { describe, expect, it } from 'vitest';
import type { ResumeVersion } from '../phase2/types';
import { benefitStatusLabel, companyStatusLabel, evidenceUrl, hashRoute, suggestedQuestions } from './labels';
import { assertApprovable, assertSubmittable, atsOf, buildPackage, canSubmit, duplicateOf, inQueue } from './queue';
import { timeline, unreadCount } from './timeline';
import type { CandidateAnswer, QueueApplication } from './types';

const app = (over: Partial<QueueApplication> = {}): QueueApplication => ({
  id: 'a1', job_id: 'j1', company_name: 'Acme Pvt Ltd', job_title: 'Java Developer', job_url: 'https://boards.greenhouse.io/acme/jobs/1', status: 'shortlisted',
  applied_at: null, resume_id: null, match_score: null, recruiter_name: null, recruiter_contact: null, follow_up_date: null, confirmation: null,
  salary_notes: null, offer_details: null, rejection_reason: null, notes: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...over,
});
const version = (status: ResumeVersion['status']) => ({ id: 'v1', job_id: 'j1', version: 2, status, cover_letter: null }) as ResumeVersion;
const ans = (id: string, sensitive: boolean): CandidateAnswer => ({ id, question_key: id, question: `Q ${id}`, answer: `A ${id}`, sensitive, updated_at: '' });

describe('labels', () => {
  it('maps the 4 company statuses and 4 benefit statuses', () => {
    expect(['verified', 'partially_verified', 'unverified', 'potential_risk'].map(companyStatusLabel)).toEqual(['Verified', 'Partially Verified', 'Unverified', 'Potential Risk']);
    expect(['confirmed_available', 'confirmed_unavailable', 'not_disclosed', 'requires_hr_confirmation'].map(benefitStatusLabel)).toEqual([
      'Confirmed Available', 'Confirmed Unavailable', 'Not Disclosed', 'Requires HR Confirmation',
    ]);
    expect(benefitStatusLabel(undefined)).toBe('Not Disclosed'); // never assumed
    expect(companyStatusLabel('weird')).toBe('Unverified');
  });
  it('suggests questions only for benefits not confirmed either way', () => {
    const q = suggestedQuestions({ benefits: { pf: 'confirmed_available', health_insurance: 'confirmed_unavailable' }, recruiter_questions: ['Custom?'] });
    expect(q[0]).toBe('Custom?');
    expect(q.some((x) => x.includes('PF'))).toBe(false);
    expect(q.some((x) => x.includes('health insurance'))).toBe(false);
    expect(q.some((x) => x.includes('paid leaves'))).toBe(true);
  });
  it('only http(s) evidence links and only #/ notification links', () => {
    expect(evidenceUrl('javascript:alert(1)')).toBeNull();
    expect(evidenceUrl('data:text/html,x')).toBeNull();
    expect(evidenceUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(hashRoute('#/jobs?id=1')).toBe('/jobs?id=1');
    expect(hashRoute('https://evil.example')).toBeNull();
    expect(hashRoute('javascript:alert(1)')).toBeNull();
    expect(hashRoute('#//evil.example')).toBeNull();
  });
});

describe('queue rules', () => {
  it('keeps sensitive answers out of the package', () => {
    const p = buildPackage({ app: app(), profile: null, email: null, answers: [ans('notice', false), ans('ctc', true)], version: version('approved') });
    expect(p.answers).toEqual([
      { question: 'Q notice', answer: 'A notice', source: 'saved_answer', sensitive: false },
      { question: 'Q ctc', answer: null, source: 'manual_required', sensitive: true },
    ]);
    expect(p.unanswered).toEqual(['Q ctc']);
    expect(p.ats).toBe('greenhouse');
    expect(JSON.stringify(p)).not.toContain('A ctc');
  });
  it('cannot approve without an approved resume version', () => {
    expect(() => assertApprovable(app({ resume_version_id: null }), [version('approved')])).toThrow(/approved resume version/);
    expect(() => assertApprovable(app({ resume_version_id: 'v1' }), [version('draft')])).toThrow(/approved resume version/);
    expect(() => assertApprovable(app({ resume_version_id: 'v1' }), [version('approved')])).not.toThrow();
  });
  it('submit requires approval plus confirmation text or explicit confirm, and a date', () => {
    expect(canSubmit({ confirmation: '  ', confirmed: false, date: '2026-12-10' })).toBe(false);
    expect(canSubmit({ confirmation: 'ABC-1', confirmed: false, date: '2026-12-10' })).toBe(true);
    expect(canSubmit({ confirmation: '', confirmed: true, date: '2026-12-10' })).toBe(true);
    expect(canSubmit({ confirmation: '', confirmed: true, date: '' })).toBe(false);
    expect(() => assertSubmittable(app({ approval_status: 'awaiting' }), { confirmation: 'x', confirmed: true, date: '2026-12-10' })).toThrow(/Approve/);
    expect(() => assertSubmittable(app({ approval_status: 'approved' }), { confirmation: '', confirmed: false, date: '2026-12-10' })).toThrow(/confirm/);
  });
  it('flags duplicates of already submitted applications', () => {
    const other = app({ id: 'a2', job_id: null, company_name: 'ACME Private Limited', status: 'application_submitted' });
    expect(duplicateOf(app(), [app(), other])?.id).toBe('a2');
    expect(duplicateOf(app(), [app(), { ...other, status: 'saved' }])).toBeNull();
    expect(inQueue(app())).toBe(true);
    expect(inQueue(app({ status: 'application_submitted' }))).toBe(false);
    expect(atsOf('javascript:alert(1)')).toBe('other');
  });
});

describe('timeline + unread', () => {
  it('merges audit and runs newest first', () => {
    const t = timeline(
      [{ id: 1, actor: 'user', action: 'application.approved', entity: 'application', entity_id: 'a1', details: {}, created_at: '2026-12-02T00:00:00Z' }],
      [{ id: 'r1', started_at: '2026-12-03T00:00:00Z', finished_at: null, status: 'failed', trigger: 'schedule', stats: {}, error: 'boom' }],
    );
    expect(t.map((x) => x.actor)).toEqual(['automation', 'user']);
    expect(t[1].title).toBe('Application Approved');
    expect(unreadCount([{ id: '1', kind: 'x', title: 't', body: null, link: null, read_at: null, created_at: '' }])).toBe(1);
  });
});
