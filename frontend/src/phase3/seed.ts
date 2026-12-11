// Clearly fake DEMO data for Phase 3 mock mode. Company names match lib/demoSeed.ts; example.com links only.
import { normCompany } from '../lib/dedup';
import type { AppNotification, AuditLog, CandidateAnswer, Company, DailyReport } from './types';

export interface Phase3MockState {
  companies: Company[];
  notifications: AppNotification[];
  reports: DailyReport[];
  audit: AuditLog[];
  answers: CandidateAnswer[];
  /** company_id -> queued_at of a pending 're-verify' request (DEMO only). */
  verifyRequests?: Record<string, string>;
}

const iso = (now: number, hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
const day = (now: number, daysAgo: number) => iso(now, daysAgo * 24).slice(0, 10);

function company(now: number, id: string, name: string, extra: Partial<Company>): Company {
  return {
    id, name, norm_name: normCompany(name), website: null, careers_url: null, status: 'unverified', evidence: [], benefits: {},
    recruiter_questions: [], notes: null, last_verified_at: iso(now, 5), created_at: iso(now, 48), ...extra,
  };
}

export function phase3Seed(now = Date.now()): Phase3MockState {
  return {
    companies: [
      company(now, 'demo-co-1', 'Demo Alpha Labs (DEMO)', {
        status: 'verified', website: 'https://example.com/alpha', careers_url: 'https://example.com/alpha/careers',
        evidence: [
          { check: 'Official website', result: 'pass', detail: 'Website reachable (DEMO)', source_url: 'https://example.com/alpha', checked_at: iso(now, 5) },
          { check: 'Official career page', result: 'pass', detail: 'Job listed on careers page (DEMO)', source_url: 'https://example.com/alpha/careers', checked_at: iso(now, 5) },
          { check: 'Indian payroll', result: 'unknown', detail: 'Not stated in the job post', source_url: null, checked_at: iso(now, 5) },
        ],
        benefits: { pf: 'confirmed_available', health_insurance: 'confirmed_available', paid_leave: 'not_disclosed', laptop: 'requires_hr_confirmation' },
      }),
      company(now, 'demo-co-2', 'Demo Beta Systems (DEMO)', {
        status: 'partially_verified', website: 'https://example.com/beta',
        evidence: [{ check: 'Official website', result: 'pass', detail: 'Website reachable (DEMO)', source_url: 'https://example.com/beta', checked_at: iso(now, 30) }],
        benefits: { pf: 'not_disclosed', health_insurance: 'requires_hr_confirmation' },
      }),
      company(now, 'demo-co-3', 'Demo Zeta Co (DEMO)', {
        status: 'potential_risk',
        evidence: [{ check: 'Recruitment scam indicators', result: 'fail', detail: 'Job text asks for a registration fee (DEMO)', source_url: 'https://example.com/zeta-post', checked_at: iso(now, 50) }],
        benefits: { pf: 'confirmed_unavailable' },
        recruiter_questions: ['Is any payment required from candidates at any stage?'],
      }),
    ],
    notifications: [
      { id: 'demo-n-1', kind: 'excellent_match', title: 'Excellent match: Senior Java Developer (DEMO)', body: 'Demo Alpha Labs — score 92', link: '#/jobs', read_at: null, created_at: iso(now, 2) },
      { id: 'demo-n-2', kind: 'daily_summary', title: 'Daily summary ready (DEMO)', body: '3 new jobs, 1 excellent', link: '#/reports', read_at: null, created_at: iso(now, 6) },
      { id: 'demo-n-3', kind: 'automation_failure', title: 'Source failed: weworkremotely (DEMO)', body: 'Timeout after 3 retries', link: '#/activity', read_at: iso(now, 20), created_at: iso(now, 24) },
    ],
    reports: [
      {
        day: day(now, 0), created_at: iso(now, 6),
        summary: { new_jobs: 3, excellent: 1, good: 1, verified_companies: 1, awaiting_approval: 0, interviews_upcoming: 0, follow_ups_due: 0, top_jobs: [{ id: 'demo-job-1', title: 'Senior Java Developer', company: 'Demo Alpha Labs (DEMO)', score: 92 }], sources: { remotive: 2, greenhouse: 1 }, errors: [] },
      },
      { day: day(now, 1), created_at: iso(now, 30), summary: { new_jobs: 2, excellent: 0, good: 1, verified_companies: 1, sources: { lever: 2 }, errors: ['weworkremotely: timeout (DEMO)'] } },
    ],
    audit: [{ id: 'demo-a-1', actor: 'automation', action: 'company.verified', entity: 'company', entity_id: 'demo-co-1', details: { demo: true }, created_at: iso(now, 5) }],
    answers: [
      { id: 'demo-ans-1', question_key: 'notice_period', question: 'What is your notice period?', answer: '30 days (DEMO)', sensitive: false, updated_at: iso(now, 72) },
      { id: 'demo-ans-2', question_key: 'expected_ctc', question: 'What is your expected CTC?', answer: 'DEMO — answer yourself', sensitive: true, updated_at: iso(now, 72) },
    ],
  };
}
