// Application queue rules (pure): package building, approval and submission guards, duplicate check.
import { normCompany, norm } from '../lib/dedup';
import type { Job, Profile } from '../lib/types';
import { safeHttpUrl } from '../lib/url';
import type { ResumeVersion } from '../phase2/types';
import type { ApplicationPackage, Ats, CandidateAnswer, QueueApplication, SubmitInput } from './types';

export const QUEUE_STATUSES = ['shortlisted', 'saved', 'resume_generated', 'awaiting_approval', 'ready_to_apply'] as const;
export const inQueue = (a: { status: string }) => (QUEUE_STATUSES as readonly string[]).includes(a.status);

export function atsOf(url: string | null | undefined): Ats {
  const safe = safeHttpUrl(url);
  if (!safe) return 'other';
  const host = new URL(safe).hostname;
  if (host.endsWith('greenhouse.io')) return 'greenhouse';
  if (host.endsWith('lever.co')) return 'lever';
  if (host.endsWith('ashbyhq.com')) return 'ashby';
  return 'other';
}

export const applyUrlOf = (app: QueueApplication, job?: Pick<Job, 'apply_url'> | null) => safeHttpUrl(app.job_url) ?? safeHttpUrl(job?.apply_url);

export interface PackageSource {
  app: QueueApplication;
  job?: Pick<Job, 'apply_url'> | null;
  profile: Profile | null;
  email: string | null;
  answers: CandidateAnswer[];
  version: ResumeVersion | null;
}

/** Sensitive answers are never copied into the package: they stay null and are listed as unanswered. */
export function buildPackage({ app, job, profile, email, answers, version }: PackageSource): ApplicationPackage {
  const apply_url = applyUrlOf(app, job);
  const pkgAnswers = answers.map((a) => ({
    question: a.question,
    answer: a.sensitive ? null : a.answer,
    source: a.sensitive ? ('manual_required' as const) : ('saved_answer' as const),
    sensitive: a.sensitive,
  }));
  return {
    candidate: {
      name: profile?.full_name ?? null,
      email,
      location: profile?.location ?? null,
      years_experience: profile?.years_experience ?? null,
      notice_period_days: profile?.notice_period_days ?? null,
      resume_version: version ? `v${version.version}` : null,
    },
    answers: pkgAnswers,
    unanswered: pkgAnswers.filter((a) => a.answer === null).map((a) => a.question),
    apply_url,
    ats: atsOf(apply_url),
    checklist: [
      version ? `Attach approved resume v${version.version}` : 'Pick an approved resume version',
      'Review every prefilled field before submitting',
      'Answer sensitive questions yourself',
      'Do not accept agreements or legal declarations without reading them',
      'Solve any CAPTCHA yourself — nothing is bypassed',
    ],
  };
}

export function approvedVersion(app: QueueApplication, versions: ResumeVersion[]): ResumeVersion | null {
  const v = versions.find((x) => x.id === app.resume_version_id);
  return v && v.status === 'approved' ? v : null;
}

export function assertApprovable(app: QueueApplication, versions: ResumeVersion[]): void {
  if (!approvedVersion(app, versions)) throw new Error('Cannot approve: pick an approved resume version first');
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function canSubmit(s: SubmitInput): boolean {
  return (s.confirmation.trim().length > 0 || s.confirmed) && DAY_RE.test(s.date) && !Number.isNaN(Date.parse(s.date));
}

export function assertSubmittable(app: QueueApplication, s: SubmitInput): void {
  if (app.approval_status !== 'approved') throw new Error('Approve the package before marking it as submitted');
  if (!canSubmit(s)) throw new Error('Enter the confirmation number/message or confirm that you submitted it, plus the date');
}

const AFTER_SUBMIT = new Set(['application_submitted', 'recruiter_contacted', 'screening_scheduled', 'technical_interview', 'managerial_interview', 'hr_interview', 'on_hold', 'rejected', 'offer_received', 'offer_accepted']);

/** Another tracked application for the same job (or same company + title) that was already submitted. */
export function duplicateOf(app: QueueApplication, all: QueueApplication[]): QueueApplication | null {
  const key = `${normCompany(app.company_name)}|${norm(app.job_title)}`;
  return (
    all.find(
      (o) =>
        o.id !== app.id &&
        (AFTER_SUBMIT.has(o.status) || Boolean(o.submitted_confirmed_at)) &&
        ((app.job_id && o.job_id === app.job_id) || `${normCompany(o.company_name)}|${norm(o.job_title)}` === key),
    ) ?? null
  );
}
