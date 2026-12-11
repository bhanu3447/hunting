// Supabase implementation (anon key + RLS; every row is the signed-in user's own).
import type { SupabaseClient, Session as SbSession } from '@supabase/supabase-js';
import { getSupabase } from './supabaseClient';
import type { DataApi } from './data';
import { scoreJob, type MatchResult } from './match';
import type {
  Application, ApplicationInput, AutomationRun, Job, JobMatch, JobWithMatch, NewJob, Preferences, Profile, Resume, Session,
  StatusHistory,
} from './types';
import { DEFAULT_PREFS } from './types';
import { validateResume } from './upload';

const BUCKET = 'resumes';
const JOB_LIMIT = 2000;

function toSession(s: SbSession | null): Session | null {
  return s ? { userId: s.user.id, email: s.user.email ?? null } : null;
}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

type JobRow = Job & { job_matches: JobMatch | JobMatch[] | null };

export class SupabaseApi implements DataApi {
  readonly mode = 'supabase' as const;
  private sb: SupabaseClient;

  constructor() {
    this.sb = getSupabase();
  }

  private async uid(): Promise<string> {
    const { data } = await this.sb.auth.getSession();
    if (!data.session) throw new Error('Not signed in');
    return data.session.user.id;
  }

  // ---- auth ----
  async getSession(): Promise<Session | null> {
    const { data } = await this.sb.auth.getSession();
    return toSession(data.session);
  }
  onAuthChange(cb: (s: Session | null) => void): () => void {
    const { data } = this.sb.auth.onAuthStateChange((_e, s) => cb(toSession(s)));
    return () => data.subscription.unsubscribe();
  }
  async signInWithPassword(email: string, password: string): Promise<void> {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
  }
  async signInWithMagicLink(email: string): Promise<void> {
    const redirect = window.location.origin + window.location.pathname;
    const { error } = await this.sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect, shouldCreateUser: false } });
    if (error) throw new Error(error.message);
  }
  async signInDemo(): Promise<void> {
    throw new Error('Demo mode is only available when Supabase is not configured');
  }
  async signOut(): Promise<void> {
    await this.sb.auth.signOut();
  }

  // ---- jobs ----
  async listJobs(): Promise<JobWithMatch[]> {
    const [rows, saved, profile, prefs] = await Promise.all([
      this.sb.from('jobs').select('*, job_matches(*)').order('discovered_at', { ascending: false }).limit(JOB_LIMIT),
      this.sb.from('saved_jobs').select('job_id'),
      this.getProfile(),
      this.getPreferences(),
    ]);
    const savedIds = new Set((check(saved) ?? []).map((r: { job_id: string }) => r.job_id));
    return (check(rows) as JobRow[]).map(({ job_matches, ...job }) => {
      let match = Array.isArray(job_matches) ? (job_matches[0] ?? null) : job_matches;
      if (!match) {
        // Not scored yet by automation: score locally (same rules, KB §4) so the UI is never blank.
        const r = scoreJob(job, profile ?? {}, prefs ?? DEFAULT_PREFS);
        match = { job_id: job.id, score: r.score, category: r.category, ineligible: r.ineligible, breakdown: r.breakdown, computed_at: new Date().toISOString() };
      }
      return { ...job, match, saved: savedIds.has(job.id) };
    });
  }
  async findJobByDedupKey(key: string): Promise<JobWithMatch | null> {
    const row = check(await this.sb.from('jobs').select('*, job_matches(*)').eq('dedup_key', key).maybeSingle()) as JobRow | null;
    if (!row) return null;
    const { job_matches, ...job } = row;
    return { ...job, match: Array.isArray(job_matches) ? (job_matches[0] ?? null) : job_matches, saved: false };
  }
  async insertJob(job: NewJob, match: MatchResult): Promise<string> {
    const user_id = await this.uid();
    const row = check(await this.sb.from('jobs').insert({ ...job, ...match.enriched, user_id }).select('id').single()) as { id: string };
    check(
      await this.sb.from('job_matches').insert({
        job_id: row.id, user_id, score: match.score, category: match.category, ineligible: match.ineligible, breakdown: match.breakdown,
      }),
    );
    return row.id;
  }
  async setSaved(jobId: string, saved: boolean): Promise<void> {
    if (saved) {
      const user_id = await this.uid();
      check(await this.sb.from('saved_jobs').upsert({ user_id, job_id: jobId }, { onConflict: 'user_id,job_id', ignoreDuplicates: true }));
    } else {
      check(await this.sb.from('saved_jobs').delete().eq('job_id', jobId));
    }
  }

  // ---- profile / prefs ----
  async getProfile(): Promise<Profile | null> {
    return check(await this.sb.from('candidate_profiles').select('*').maybeSingle()) as Profile | null;
  }
  async saveProfile(p: Profile): Promise<void> {
    const user_id = await this.uid();
    check(await this.sb.from('candidate_profiles').upsert({ ...p, user_id }));
  }
  async getPreferences(): Promise<Preferences | null> {
    return check(await this.sb.from('job_preferences').select('*').maybeSingle()) as Preferences | null;
  }
  async savePreferences(p: Preferences): Promise<void> {
    const user_id = await this.uid();
    check(await this.sb.from('job_preferences').upsert({ ...p, user_id }));
  }

  // ---- resumes: private bucket, path <user_id>/<id>.<ext> ----
  async listResumes(): Promise<Resume[]> {
    return check(await this.sb.from('resumes').select('id,file_name,storage_path,mime_type,size_bytes,is_master,created_at').order('created_at', { ascending: false })) as Resume[];
  }
  async uploadResume(file: File): Promise<void> {
    const v = validateResume(file);
    if (!v.ok) throw new Error(v.error);
    const user_id = await this.uid();
    const id = crypto.randomUUID();
    const path = `${user_id}/${id}.${v.ext}`;
    check(await this.sb.storage.from(BUCKET).upload(path, file, { contentType: v.mime, upsert: false }));
    const existing = await this.listResumes();
    const res = await this.sb.from('resumes').insert({
      id, user_id, file_name: file.name.slice(0, 200), storage_path: path, mime_type: v.mime, size_bytes: file.size, is_master: existing.length === 0,
    });
    if (res.error) {
      await this.sb.storage.from(BUCKET).remove([path]); // keep storage and table consistent
      throw new Error(res.error.message);
    }
  }
  async setMasterResume(id: string): Promise<void> {
    check(await this.sb.from('resumes').update({ is_master: false }).eq('is_master', true));
    check(await this.sb.from('resumes').update({ is_master: true }).eq('id', id));
  }
  async deleteResume(r: Resume): Promise<void> {
    check(await this.sb.storage.from(BUCKET).remove([r.storage_path]));
    check(await this.sb.from('resumes').delete().eq('id', r.id));
  }

  // ---- applications (history rows written by DB trigger) ----
  async listApplications(): Promise<Application[]> {
    return check(await this.sb.from('applications').select('*').order('updated_at', { ascending: false })) as Application[];
  }
  async createApplication(a: ApplicationInput): Promise<string> {
    const user_id = await this.uid();
    const res = await this.sb.from('applications').insert({ ...a, user_id }).select('id').single();
    if (res.error?.code === '23505' && !a.job_id) throw new Error('Already in your tracker (same company and title)');
    return (check(res) as { id: string }).id;
  }
  async updateApplication(id: string, patch: Partial<ApplicationInput>): Promise<void> {
    check(await this.sb.from('applications').update(patch).eq('id', id));
  }
  async deleteApplication(id: string): Promise<void> {
    check(await this.sb.from('applications').delete().eq('id', id));
  }
  async listStatusHistory(applicationId: string): Promise<StatusHistory[]> {
    return check(
      await this.sb.from('application_status_history').select('*').eq('application_id', applicationId).order('changed_at', { ascending: true }),
    ) as StatusHistory[];
  }

  // ---- automation: insert a request row; a scheduled workflow picks it up ----
  async lastRun(): Promise<AutomationRun | null> {
    return check(await this.sb.from('automation_runs').select('*').order('started_at', { ascending: false }).limit(1).maybeSingle()) as AutomationRun | null;
  }
  async requestRun(): Promise<void> {
    const user_id = await this.uid();
    const { error } = await this.sb.from('automation_requests').insert({ user_id });
    if (error) throw new Error(error.code === '23505' ? 'A discovery run is already queued' : error.message);
  }
  async hasPendingRequest(): Promise<boolean> {
    const rows = check(await this.sb.from('automation_requests').select('id').is('processed_at', null).limit(1));
    return (rows ?? []).length > 0;
  }
}
