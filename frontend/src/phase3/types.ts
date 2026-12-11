// Phase 3/4 row shapes: supabase/migrations/0003_phase3_5.sql.
import type { Application } from '../lib/types';

export const COMPANY_STATUSES = ['verified', 'partially_verified', 'unverified', 'potential_risk'] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export const BENEFIT_STATUSES = ['confirmed_available', 'confirmed_unavailable', 'not_disclosed', 'requires_hr_confirmation'] as const;
export type BenefitStatus = (typeof BENEFIT_STATUSES)[number];

export const BENEFIT_KEYS = ['pf', 'health_insurance', 'paid_leave', 'gratuity', 'laptop', 'notice_protection'] as const;

export interface Evidence {
  check: string;
  result: 'pass' | 'fail' | 'unknown';
  detail?: string | null;
  source_url?: string | null;
  checked_at?: string | null;
}

export interface Company {
  id: string;
  name: string;
  norm_name: string;
  website: string | null;
  careers_url: string | null;
  status: CompanyStatus;
  evidence: Evidence[];
  benefits: Partial<Record<string, BenefitStatus>>;
  recruiter_questions: string[];
  notes: string | null;
  last_verified_at: string | null;
  created_at: string;
}

export interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export interface ReportSummary {
  new_jobs?: number;
  excellent?: number;
  good?: number;
  verified_companies?: number;
  awaiting_approval?: number;
  interviews_upcoming?: number;
  follow_ups_due?: number;
  top_jobs?: { id: string; title: string; company: string; score: number }[];
  sources?: Record<string, unknown>;
  errors?: string[];
  /** Optional AI usage counters written by the run (shape not fixed; may be null). */
  ai_usage?: Record<string, unknown> | null;
}

export interface DailyReport {
  day: string;
  summary: ReportSummary;
  created_at: string;
}

export interface AuditLog {
  id: number | string;
  actor: 'user' | 'automation';
  action: string;
  entity: string | null;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export type NewAudit = Pick<AuditLog, 'action'> & Partial<Pick<AuditLog, 'entity' | 'entity_id' | 'details'>>;

export interface CandidateAnswer {
  id: string;
  question_key: string;
  question: string;
  answer: string;
  sensitive: boolean;
  updated_at: string;
}

export type AnswerInput = Pick<CandidateAnswer, 'question_key' | 'question' | 'answer' | 'sensitive'>;

export type Ats = 'greenhouse' | 'lever' | 'ashby' | 'other';

export interface PackageAnswer {
  question: string;
  answer: string | null;
  source: 'saved_answer' | 'manual_required';
  sensitive: boolean;
}

export interface ApplicationPackage {
  candidate: Record<string, string | number | null>;
  answers: PackageAnswer[];
  unanswered: string[];
  apply_url: string | null;
  ats: Ats;
  checklist: string[];
}

export type ApprovalStatus = 'none' | 'awaiting' | 'approved' | 'rejected';

export interface QueueApplication extends Application {
  resume_version_id?: string | null;
  cover_letter?: string | null;
  package?: ApplicationPackage | null;
  approval_status?: ApprovalStatus;
  approved_at?: string | null;
  submitted_via?: 'manual' | 'prefill_assisted' | null;
  submitted_confirmed_at?: string | null;
}

/** What the queue page saves for one application. */
export interface PackageInput {
  resume_version_id: string | null;
  cover_letter: string | null;
  package: ApplicationPackage | null;
}

export interface SubmitInput {
  confirmation: string;
  confirmed: boolean;
  date: string; // YYYY-MM-DD
}
