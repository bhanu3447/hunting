// Phase 2 row shapes: shared/resume.schema.json + supabase/migrations/0002_phase2.sql.

export interface ExperienceEntry {
  company: string;
  title: string;
  location?: string;
  start: string; // YYYY-MM
  end?: string; // YYYY-MM or Present
  bullets: string[];
}

export interface ProjectEntry {
  name: string;
  tech?: string[];
  bullets: string[];
}

export interface EducationEntry {
  degree?: string;
  institution?: string;
  year?: string;
  grade?: string;
}

export interface StructuredResume {
  name: string;
  headline?: string;
  contact: { email?: string; phone?: string; location?: string; links?: string[] };
  summary: string;
  skills: string[];
  experience: ExperienceEntry[];
  projects?: ProjectEntry[];
  education?: EducationEntry[];
  certifications?: string[];
}

export interface MasterResume {
  resume_id: string;
  structured: StructuredResume | null;
  structured_confirmed_at: string | null;
}

export interface JdAnalysis {
  keywords: string[]; // canonical skills, required first
  required: string[];
  preferred: string[];
  responsibilities: string[];
  seniority: string;
  /** Set by the resume worker (resume/worker.py): tailor notes, and true when the AI quota was hit and the draft fell back to rules. */
  notes?: string[];
  quota_paused?: boolean;
}

export interface KeywordCoverage {
  covered: string[];
  missing: string[];
  pct: number;
}

export interface Violation {
  kind: 'employer' | 'title' | 'dates' | 'skill' | 'number' | 'cert' | 'education' | 'project' | 'contact' | 'schema';
  message: string;
}

export interface Validation {
  ok: boolean;
  violations: Violation[];
}

export type Generator = 'ai' | 'rules' | 'manual';
export type VersionStatus = 'draft' | 'approved' | 'rejected';

export interface ResumeVersion {
  id: string;
  base_resume_id: string;
  job_id: string | null;
  version: number;
  content: StructuredResume;
  cover_letter: string | null;
  jd_analysis: JdAnalysis | null;
  keyword_coverage: KeywordCoverage | null;
  estimated_score: number | null;
  generator: Generator;
  ai_model: string | null;
  validation: Validation | null;
  status: VersionStatus;
  approved_at: string | null;
  pdf_path: string | null;
  docx_path: string | null;
  created_at: string;
}

export type NewVersion = Pick<
  ResumeVersion,
  'job_id' | 'content' | 'cover_letter' | 'jd_analysis' | 'keyword_coverage' | 'estimated_score' | 'generator' | 'validation'
> & { ai_model?: string | null };

export type RequestStatus = 'pending' | 'running' | 'done' | 'failed' | 'quota_paused';

export interface GenerationRequest {
  id: string;
  job_id: string;
  base_resume_id: string;
  use_ai: boolean;
  status: RequestStatus;
  error: string | null;
  result_version_id: string | null;
  requested_at: string;
  processed_at: string | null;
  /** Derived by listRequests (not a column): the result draft's jd_analysis.quota_paused. The worker marks such
   *  requests `done`, so this, not status 'quota_paused', is how the UI learns the AI quota was hit. */
  quota_paused?: boolean;
}

export interface AiSettings {
  ai_enabled: boolean;
  ai_provider: string;
  ai_model: string | null;
  ai_daily_request_limit: number;
  ai_monthly_request_limit: number;
  auto_generate_for_excellent: boolean;
}

export const DEFAULT_SETTINGS: AiSettings = {
  ai_enabled: true,
  ai_provider: 'gemini',
  ai_model: null,
  ai_daily_request_limit: 50,
  ai_monthly_request_limit: 1000,
  auto_generate_for_excellent: false,
};

export interface UsageTotals {
  requests: number;
  tokens_in: number;
  tokens_out: number;
}

export interface UsageSummary {
  today: UsageTotals;
  month: UsageTotals;
}

export const EMPTY_RESUME: StructuredResume = {
  name: '',
  headline: '',
  contact: { email: '', phone: '', location: '', links: [] },
  summary: '',
  skills: [],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
};
