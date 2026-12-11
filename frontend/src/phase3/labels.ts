// Labels, badge colours and small pure helpers shared by Phase 3 pages.
import { safeHttpUrl } from '../lib/url';
import type { BenefitStatus, Company, CompanyStatus } from './types';

export const COMPANY_STATUS_LABEL: Record<CompanyStatus, string> = {
  verified: 'Verified',
  partially_verified: 'Partially Verified',
  unverified: 'Unverified',
  potential_risk: 'Potential Risk',
};

export const COMPANY_STATUS_CLASS: Record<CompanyStatus, string> = {
  verified: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  partially_verified: 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200',
  unverified: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  potential_risk: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
};

export const BENEFIT_STATUS_LABEL: Record<BenefitStatus, string> = {
  confirmed_available: 'Confirmed Available',
  confirmed_unavailable: 'Confirmed Unavailable',
  not_disclosed: 'Not Disclosed',
  requires_hr_confirmation: 'Requires HR Confirmation',
};

export const BENEFIT_STATUS_CLASS: Record<BenefitStatus, string> = {
  confirmed_available: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  confirmed_unavailable: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
  not_disclosed: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  requires_hr_confirmation: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
};

export const BENEFIT_LABEL: Record<string, string> = {
  pf: 'Provident Fund (PF)',
  health_insurance: 'Health insurance',
  paid_leave: 'Paid leave',
  gratuity: 'Gratuity',
  laptop: 'Laptop / equipment',
  notice_protection: 'Notice period terms',
};

const BENEFIT_QUESTION: Record<string, string> = {
  pf: 'Is this role on Indian payroll with PF contributions?',
  health_insurance: 'Is health insurance provided, and does it cover family members?',
  paid_leave: 'How many paid leaves per year (earned, sick, casual)?',
  gratuity: 'Is gratuity applicable for this role?',
  laptop: 'Is a laptop or home-office equipment provided?',
  notice_protection: 'What is the notice period on both sides, and is notice buy-out supported?',
};

export const companyStatusLabel = (s: string) => COMPANY_STATUS_LABEL[s as CompanyStatus] ?? 'Unverified';
export const benefitStatusLabel = (s: string | undefined) => BENEFIT_STATUS_LABEL[(s ?? 'not_disclosed') as BenefitStatus] ?? 'Not Disclosed';
export const benefitLabel = (k: string) => BENEFIT_LABEL[k] ?? k.replace(/_/g, ' ');

/** Stored questions plus one per benefit that is not confirmed either way (benefits are never assumed). */
export function suggestedQuestions(c: Pick<Company, 'benefits' | 'recruiter_questions'>): string[] {
  const out = [...c.recruiter_questions];
  for (const key of Object.keys(BENEFIT_QUESTION)) {
    const s = c.benefits[key];
    if (s !== 'confirmed_available' && s !== 'confirmed_unavailable' && !out.includes(BENEFIT_QUESTION[key])) out.push(BENEFIT_QUESTION[key]);
  }
  return out;
}

/** Notification links are in-app hash routes only ("#/jobs?id=1") -> router path ("/jobs?id=1"); anything else -> null. */
export function hashRoute(link: string | null | undefined): string | null {
  if (!link || !/^#\/[^\s]*$/.test(link) || link.startsWith('#//')) return null;
  return link.slice(1);
}

/** External evidence links: http(s) only. */
export const evidenceUrl = (u: string | null | undefined) => safeHttpUrl(u);

export const NOTIFICATION_KIND_LABEL: Record<string, string> = {
  new_matches: 'New matches',
  excellent_match: 'Excellent match',
  awaiting_approval: 'Awaiting approval',
  interview: 'Interview',
  follow_up: 'Follow-up',
  expiring_job: 'Expiring job',
  automation_failure: 'Automation failure',
  quota_exhausted: 'Quota exhausted',
  daily_summary: 'Daily summary',
  email_event: 'Email',
};

export const humanize = (s: string) => s.replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
