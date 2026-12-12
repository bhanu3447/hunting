// Row shapes mirror supabase/migrations/0001_phase1.sql.
import type { Breakdown, CategoryId, Weights } from './match';

export const APPLICATION_STATUSES = [
  'discovered', 'shortlisted', 'saved', 'resume_generated', 'awaiting_approval', 'ready_to_apply',
  'application_submitted', 'recruiter_contacted', 'screening_scheduled', 'technical_interview',
  'managerial_interview', 'hr_interview', 'on_hold', 'rejected', 'offer_received', 'offer_accepted',
  'withdrawn', 'expired',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Statuses only the Application queue may set (approval + confirmation flow); never settable directly. */
export const QUEUE_ONLY_STATUSES: readonly string[] = ['awaiting_approval', 'ready_to_apply', 'application_submitted'];
export const QUEUE_ONLY_HINT = 'Awaiting approval, Ready to apply and Application submitted are set only through the Application queue (approval, then “Mark as submitted”).';
/** The status is a queue-only one the application does not already have. */
export const isBlockedStatusChange = (current: string, next: string) => next !== current && QUEUE_ONLY_STATUSES.includes(next);

export const statusLabel = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export const SOURCES = ['remoteok', 'remotive', 'arbeitnow', 'weworkremotely', 'greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable'] as const;
export const WORK_MODES = ['remote', 'hybrid', 'onsite'] as const;
export const EMPLOYMENT_TYPES = ['full_time', 'permanent', 'contract', 'part_time', 'internship', 'freelance'] as const;

export interface Profile {
  user_id?: string;
  full_name: string | null;
  headline: string | null;
  location: string | null;
  years_experience: number | null;
  notice_period_days: number | null;
  skills: string[];
  summary: string | null;
}

export interface Preferences {
  user_id?: string;
  target_roles: string[];
  min_experience: number;
  max_experience: number;
  work_modes: string[];
  employment_types: string[];
  locations: string[];
  salary_min: number | null;
  salary_currency: string | null;
  excluded_keywords: string[];
  weights: Weights | null;
  greenhouse_boards: string[];
  lever_boards: string[];
  ashby_boards: string[];
  /** SmartRecruiters company ids (0006). */
  smartrecruiters_boards: string[];
  /** Workable account slugs (0006). */
  workable_boards: string[];
  enabled_sources: string[];
  daily_discover_limit: number;
  /** IST hours (0-23) at which scheduled runs happen; DB default [8,13,19]. */
  run_hours_ist: number[];
}

export interface Job {
  id: string;
  source: string;
  source_job_id: string | null;
  dedup_key: string;
  company_id?: string | null;
  company_name: string;
  company_website: string | null;
  title: string;
  description: string | null;
  required_skills: string[];
  min_experience: number | null;
  max_experience: number | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  location: string | null;
  remote_status: string;
  india_eligibility: string;
  employment_type: string;
  payroll_type: string;
  posted_at: string | null;
  apply_url: string | null;
  tags: string[];
  is_expired: boolean;
  discovered_at: string;
  last_verified_at: string;
}

export type NewJob = Omit<Job, 'id' | 'discovered_at' | 'last_verified_at' | 'is_expired'>;

export interface JobMatch {
  job_id: string;
  score: number;
  category: CategoryId;
  ineligible: boolean;
  breakdown: Breakdown;
  computed_at: string;
}

export interface JobWithMatch extends Job {
  match: JobMatch | null;
  saved: boolean;
}

export interface Resume {
  id: string;
  file_name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  is_master: boolean;
  created_at: string;
}

export interface Application {
  id: string;
  job_id: string | null;
  company_name: string;
  job_title: string;
  job_url: string | null;
  status: ApplicationStatus;
  applied_at: string | null;
  resume_id: string | null;
  match_score: number | null;
  recruiter_name: string | null;
  recruiter_contact: string | null;
  follow_up_date: string | null;
  confirmation: string | null;
  salary_notes: string | null;
  offer_details: string | null;
  rejection_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type ApplicationInput = Partial<Omit<Application, 'id' | 'created_at' | 'updated_at'>> &
  Pick<Application, 'company_name' | 'job_title'>;

export interface StatusHistory {
  id: number | string;
  application_id: string;
  from_status: string | null;
  to_status: string;
  changed_at: string;
}

export interface AutomationRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  trigger: string;
  stats: Record<string, unknown>;
  error: string | null;
}

export interface Session {
  userId: string;
  email: string | null;
}

export const DEFAULT_PREFS: Preferences = {
  target_roles: [],
  min_experience: 2,
  max_experience: 5,
  work_modes: ['remote'],
  employment_types: ['full_time', 'permanent'],
  locations: ['India'],
  salary_min: null,
  salary_currency: null,
  excluded_keywords: [],
  weights: null,
  greenhouse_boards: [],
  lever_boards: [],
  ashby_boards: [],
  smartrecruiters_boards: [],
  workable_boards: [],
  enabled_sources: [...SOURCES],
  daily_discover_limit: 100,
  run_hours_ist: [8, 13, 19],
};

export const EMPTY_PROFILE: Profile = {
  full_name: null,
  headline: null,
  location: null,
  years_experience: null,
  notice_period_days: null,
  skills: [],
  summary: null,
};
