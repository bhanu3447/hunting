// Row shapes mirror supabase/migrations/0003_phase3_5.sql (interviews, interview_prep, email_events).

export const ROUNDS = ['screening', 'technical', 'managerial', 'hr', 'other'] as const;
export const MODES = ['video', 'phone', 'onsite', 'other'] as const;
export const OUTCOMES = ['scheduled', 'completed', 'passed', 'failed', 'cancelled', 'no_show'] as const;
export const EMAIL_CLASSES = ['application_confirmation', 'rejection', 'interview_invite', 'recruiter_outreach', 'offer', 'other'] as const;

export type Round = (typeof ROUNDS)[number];
export type Mode = (typeof MODES)[number];
export type Outcome = (typeof OUTCOMES)[number];
export type EmailClass = (typeof EMAIL_CLASSES)[number];

export interface Interview {
  id: string;
  application_id: string;
  round: Round;
  scheduled_at: string | null; // UTC ISO
  duration_min: number | null;
  mode: Mode | null;
  meeting_link: string | null; // http(s) only
  interviewer: string | null;
  outcome: Outcome;
  notes: string | null;
  created_at: string;
}

export type InterviewInput = Omit<Interview, 'id' | 'created_at'>;

export interface PrepTopic {
  category: string;
  question: string;
  done: boolean;
}

export interface PrepChecklistItem {
  item: string;
  skill: string;
  done: boolean;
}

export interface InterviewPrep {
  id: string;
  application_id: string;
  job_id: string | null;
  topics: PrepTopic[];
  checklist: PrepChecklistItem[];
  progress: number; // 0..100
  generator: 'rules' | 'ai';
  created_at: string;
  updated_at: string;
}

export type PrepInput = Omit<InterviewPrep, 'id' | 'created_at' | 'updated_at'>;

export interface EmailEvent {
  id: string;
  message_id: string | null;
  received_at: string | null;
  from_domain: string | null;
  subject: string | null;
  classification: EmailClass;
  confidence: number | null; // 0..1, 2 decimals
  application_id: string | null;
  excerpt: string | null; // masked, ≤500 chars
  applied: boolean;
  created_at: string;
}

export type EmailEventInput = Omit<EmailEvent, 'id' | 'created_at'>;

export const label = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
