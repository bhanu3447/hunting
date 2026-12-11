// One data interface, two implementations: Supabase (env set) or Mock (localStorage, DEMO data).
import type {
  Application, ApplicationInput, AutomationRun, JobWithMatch, NewJob, Preferences, Profile, Resume, Session, StatusHistory,
} from './types';
import type { MatchResult } from './match';

export interface DataApi {
  readonly mode: 'supabase' | 'mock';
  // auth
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  signInWithPassword(email: string, password: string): Promise<void>;
  signInWithMagicLink(email: string): Promise<void>;
  signInDemo(): Promise<void>;
  signOut(): Promise<void>;
  // jobs
  listJobs(): Promise<JobWithMatch[]>;
  findJobByDedupKey(key: string): Promise<JobWithMatch | null>;
  insertJob(job: NewJob, match: MatchResult): Promise<string>;
  setSaved(jobId: string, saved: boolean): Promise<void>;
  // profile / prefs
  getProfile(): Promise<Profile | null>;
  saveProfile(p: Profile): Promise<void>;
  getPreferences(): Promise<Preferences | null>;
  savePreferences(p: Preferences): Promise<void>;
  // resumes
  listResumes(): Promise<Resume[]>;
  uploadResume(file: File): Promise<void>;
  setMasterResume(id: string): Promise<void>;
  deleteResume(r: Resume): Promise<void>;
  // applications
  listApplications(): Promise<Application[]>;
  createApplication(a: ApplicationInput): Promise<string>;
  updateApplication(id: string, patch: Partial<ApplicationInput>): Promise<void>;
  deleteApplication(id: string): Promise<void>;
  listStatusHistory(applicationId: string): Promise<StatusHistory[]>;
  // automation
  lastRun(): Promise<AutomationRun | null>;
  requestRun(): Promise<void>;
  hasPendingRequest(): Promise<boolean>;
}

export function supabaseConfigured(env: Partial<ImportMetaEnv> = import.meta.env): boolean {
  return Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY);
}

export async function createDataApi(): Promise<DataApi> {
  if (supabaseConfigured()) {
    const { SupabaseApi } = await import('./supabaseApi');
    return new SupabaseApi();
  }
  const { MockApi } = await import('./mockApi');
  return new MockApi();
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return 'Something went wrong';
}
