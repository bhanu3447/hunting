// Labels, badge colours and small pure helpers shared by Phase 3 pages.
import type { BadgeTone } from '../lib/badge';
import { safeHttpUrl } from '../lib/url';
import type { BenefitStatus, Company, CompanyStatus } from './types';

export const COMPANY_STATUS_LABEL: Record<CompanyStatus, string> = {
  verified: 'Verified',
  partially_verified: 'Partially Verified',
  unverified: 'Unverified',
  potential_risk: 'Potential Risk',
};

export const COMPANY_STATUS_TONE: Record<CompanyStatus, BadgeTone> = {
  verified: 'success',
  partially_verified: 'info',
  unverified: 'neutral',
  potential_risk: 'danger',
};

export const BENEFIT_STATUS_LABEL: Record<BenefitStatus, string> = {
  confirmed_available: 'Confirmed Available',
  confirmed_unavailable: 'Confirmed Unavailable',
  not_disclosed: 'Not Disclosed',
  requires_hr_confirmation: 'Requires HR Confirmation',
};

export const BENEFIT_STATUS_TONE: Record<BenefitStatus, BadgeTone> = {
  confirmed_available: 'success',
  confirmed_unavailable: 'danger',
  not_disclosed: 'neutral',
  requires_hr_confirmation: 'warn',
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
