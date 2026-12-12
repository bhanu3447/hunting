// Phase 2 data interface: Supabase (RLS, anon key) or Mock (localStorage, DEMO). Mode follows the Phase 1 DataApi.
import { localDay } from '../lib/format';
import type {
  AiSettings, GenerationRequest, MasterResume, NewVersion, ResumeVersion, StructuredResume, UsageSummary, UsageTotals,
} from './types';
import { DEFAULT_SETTINGS } from './types';

export interface Phase2Api {
  readonly mode: 'supabase' | 'mock';
  /** Master resume row (is_master) with its structured content; null when no master resume exists. */
  getMaster(): Promise<MasterResume | null>;
  /** Saves edits; clears confirmation (edited content must be re-confirmed). */
  saveStructured(s: StructuredResume): Promise<void>;
  /** Saves and marks as authoritative (structured_confirmed_at = now). */
  confirmStructured(s: StructuredResume): Promise<void>;
  listVersions(jobId?: string): Promise<ResumeVersion[]>;
  saveVersion(v: NewVersion): Promise<ResumeVersion>;
  updateCoverLetter(id: string, text: string): Promise<void>;
  /** Only when validation.ok (also enforced by DB constraint approved_needs_valid). */
  approveVersion(v: ResumeVersion): Promise<void>;
  rejectVersion(id: string): Promise<void>;
  requestGeneration(jobId: string, useAi: boolean): Promise<GenerationRequest>;
  listRequests(jobId?: string): Promise<GenerationRequest[]>;
  getSettings(): Promise<AiSettings>;
  saveSettings(s: AiSettings): Promise<void>;
  getUsage(): Promise<UsageSummary>;
  /** One entry per local day for the last `days` days (oldest first), zeros included. */
  getUsageHistory(days?: number): Promise<UsageDay[]>;
  /** Short-lived signed URL for a private file in bucket "resumes". */
  signedUrl(path: string): Promise<string>;
}

export const BUCKET = 'resumes';
const SIGNED_URL_SECONDS = 120;
const nowIso = () => new Date().toISOString();
const uid = () => (typeof globalThis.crypto?.randomUUID === "function" ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const ZERO: UsageTotals = { requests: 0, tokens_in: 0, tokens_out: 0 };

export function monthStart(d = new Date()): string {
  return localDay(new Date(d.getFullYear(), d.getMonth(), 1));
}

export function sumUsage(rows: (UsageTotals & { day: string })[], today = localDay(new Date())): UsageSummary {
  const add = (a: UsageTotals, b: UsageTotals) => ({ requests: a.requests + b.requests, tokens_in: a.tokens_in + b.tokens_in, tokens_out: a.tokens_out + b.tokens_out });
  return rows.reduce<UsageSummary>((acc, r) => ({ today: r.day === today ? add(acc.today, r) : acc.today, month: add(acc.month, r) }), { today: ZERO, month: ZERO });
}

const DAY_MS = 86_400_000;

export interface UsageDay {
  day: string;
  requests: number;
}

/** Fills a fixed window of `days` local days (oldest first) from per-day request counts. */
export function usageHistory(rows: { day: string; requests: number }[], days = 14, now = new Date()): UsageDay[] {
  const byDay = new Map<string, number>();
  for (const r of rows) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.requests);
  return Array.from({ length: days }, (_, i) => {
    const day = localDay(new Date(now.getTime() - (days - 1 - i) * DAY_MS));
    return { day, requests: byDay.get(day) ?? 0 };
  });
}

/** Paused by the AI quota: status 'quota_paused' (kept for old rows) or the result draft's jd_analysis.quota_paused. */
export function isQuotaPaused(r: GenerationRequest): boolean {
  return r.status === 'quota_paused' || r.quota_paused === true;
}

/** Copies each result draft's jd_analysis.quota_paused onto its request (see GenerationRequest.quota_paused). */
export function withQuotaPaused(requests: GenerationRequest[], versions: Pick<ResumeVersion, 'id' | 'jd_analysis'>[]): GenerationRequest[] {
  const paused = new Set(versions.filter((v) => v.jd_analysis?.quota_paused === true).map((v) => v.id));
  return requests.map((r) => ({ ...r, quota_paused: r.result_version_id !== null && paused.has(r.result_version_id) }));
}

/** Why AI generation is paused right now, or null. */
export function quotaState(s: AiSettings, u: UsageSummary, requests: GenerationRequest[], now = Date.now()): string | null {
  if (!s.ai_enabled) return 'AI generation is turned off.';
  if (u.today.requests >= s.ai_daily_request_limit) return 'Daily AI request limit reached — AI generation is paused until tomorrow.';
  if (u.month.requests >= s.ai_monthly_request_limit) return 'Monthly AI request limit reached — AI generation is paused until next month.';
  if (requests.some((r) => isQuotaPaused(r) && now - Date.parse(r.processed_at ?? r.requested_at) < DAY_MS)) return 'The AI provider reported its free-tier quota as exhausted — requests are paused.';
  return null;
}

function assertApprovable(v: ResumeVersion): void {
  if (!v.validation?.ok) throw new Error('Cannot approve: validation found possible fabricated content');
}

// ---------------- Mock (localStorage, DEMO) ----------------

const MOCK_KEY = 'hunting.mock.phase2.v1';
const MOCK_RESUME_ID = 'demo-master-resume';

interface MockState {
  master: MasterResume;
  versions: ResumeVersion[];
  requests: GenerationRequest[];
  settings: AiSettings;
}

export class MockPhase2Api implements Phase2Api {
  readonly mode = 'mock' as const;

  private load(): MockState {
    const fresh: MockState = { master: { resume_id: MOCK_RESUME_ID, structured: null, structured_confirmed_at: null }, versions: [], requests: [], settings: { ...DEFAULT_SETTINGS } };
    try {
      const raw = localStorage.getItem(MOCK_KEY);
      if (raw) return { ...fresh, ...(JSON.parse(raw) as Partial<MockState>) };
    } catch {
      /* corrupted -> fresh */
    }
    return fresh;
  }
  private update<T>(fn: (s: MockState) => T): T {
    const s = this.load();
    const out = fn(s);
    localStorage.setItem(MOCK_KEY, JSON.stringify(s));
    return out;
  }

  async getMaster() {
    return this.load().master;
  }
  async saveStructured(structured: StructuredResume) {
    this.update((s) => void (s.master = { ...s.master, structured, structured_confirmed_at: null }));
  }
  async confirmStructured(structured: StructuredResume) {
    this.update((s) => void (s.master = { ...s.master, structured, structured_confirmed_at: nowIso() }));
  }
  async listVersions(jobId?: string) {
    return this.load()
      .versions.filter((v) => !jobId || v.job_id === jobId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.version - a.version);
  }
  async saveVersion(v: NewVersion) {
    return this.update((s) => {
      const version = 1 + Math.max(0, ...s.versions.filter((x) => x.job_id === v.job_id).map((x) => x.version));
      const row: ResumeVersion = {
        ai_model: null, ...v, id: uid(), base_resume_id: s.master.resume_id, version, status: 'draft', approved_at: null, pdf_path: null, docx_path: null, created_at: nowIso(),
      };
      s.versions.push(row);
      return row;
    });
  }
  async updateCoverLetter(id: string, text: string) {
    this.update((s) => s.versions.filter((v) => v.id === id).forEach((v) => (v.cover_letter = text)));
  }
  async approveVersion(v: ResumeVersion) {
    assertApprovable(v);
    this.update((s) => s.versions.filter((x) => x.id === v.id).forEach((x) => Object.assign(x, { status: 'approved', approved_at: nowIso() })));
  }
  async rejectVersion(id: string) {
    this.update((s) => s.versions.filter((x) => x.id === id).forEach((x) => Object.assign(x, { status: 'rejected', approved_at: null })));
  }
  async requestGeneration(jobId: string, useAi: boolean) {
    return this.update((s) => {
      if (s.requests.some((r) => r.job_id === jobId && (r.status === 'pending' || r.status === 'running'))) throw new Error('A generation request for this job is already queued');
      // DEMO: there is no automation worker in mock mode, so the request stays pending.
      const r: GenerationRequest = { id: uid(), job_id: jobId, base_resume_id: s.master.resume_id, use_ai: useAi, status: 'pending', error: null, result_version_id: null, requested_at: nowIso(), processed_at: null };
      s.requests.push(r);
      return r;
    });
  }
  async listRequests(jobId?: string) {
    const s = this.load();
    const rows = s.requests.filter((r) => !jobId || r.job_id === jobId).sort((a, b) => b.requested_at.localeCompare(a.requested_at));
    return withQuotaPaused(rows, s.versions);
  }
  async getSettings() {
    return this.load().settings;
  }
  async saveSettings(settings: AiSettings) {
    this.update((s) => void (s.settings = settings));
  }
  async getUsage() {
    return { today: ZERO, month: ZERO }; // DEMO: no AI calls happen in mock mode
  }
  async getUsageHistory(days = 14) {
    // DEMO: no AI calls happen, so the history counts queued generation requests per day.
    return usageHistory(this.load().requests.map((r) => ({ day: localDay(r.requested_at), requests: 1 })), days);
  }
  async signedUrl(): Promise<string> {
    throw new Error('Server PDF/DOCX files are not available in DEMO mode');
  }
}

// ---------------- Supabase ----------------

type Sb = import('@supabase/supabase-js').SupabaseClient;

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new Error(res.error.code === '23505' ? 'A generation request for this job is already queued' : res.error.message);
  return res.data;
}

export class SupabasePhase2Api implements Phase2Api {
  readonly mode = 'supabase' as const;
  private sbPromise: Promise<Sb> | null = null;
  constructor(private readonly factory: () => Promise<Sb> = async () => (await import('../lib/supabaseClient')).getSupabase()) {}

  private sb(): Promise<Sb> {
    this.sbPromise ??= this.factory();
    return this.sbPromise;
  }
  private async uid(): Promise<string> {
    const { data } = await (await this.sb()).auth.getSession();
    if (!data.session) throw new Error('Not signed in');
    return data.session.user.id;
  }
  private async masterId(): Promise<string> {
    const m = await this.getMaster();
    if (!m) throw new Error('Upload a master resume on the Profile page first');
    return m.resume_id;
  }

  async getMaster(): Promise<MasterResume | null> {
    const row = check(await (await this.sb()).from('resumes').select('id,structured,structured_confirmed_at').eq('is_master', true).maybeSingle()) as
      | { id: string; structured: StructuredResume | null; structured_confirmed_at: string | null }
      | null;
    return row ? { resume_id: row.id, structured: row.structured, structured_confirmed_at: row.structured_confirmed_at } : null;
  }
  private async setStructured(structured: StructuredResume, confirmed: string | null) {
    const id = await this.masterId();
    check(await (await this.sb()).from('resumes').update({ structured, structured_confirmed_at: confirmed }).eq('id', id));
  }
  saveStructured(s: StructuredResume) {
    return this.setStructured(s, null);
  }
  confirmStructured(s: StructuredResume) {
    return this.setStructured(s, nowIso());
  }
  async listVersions(jobId?: string) {
    let q = (await this.sb()).from('resume_versions').select('*').order('created_at', { ascending: false }).limit(500);
    if (jobId) q = q.eq('job_id', jobId);
    return check(await q) as ResumeVersion[];
  }
  async saveVersion(v: NewVersion) {
    const sb = await this.sb();
    const [user_id, base_resume_id] = await Promise.all([this.uid(), this.masterId()]);
    let q = sb.from('resume_versions').select('version').order('version', { ascending: false }).limit(1);
    q = v.job_id ? q.eq('job_id', v.job_id) : q.is('job_id', null);
    const last = check(await q) as { version: number }[];
    const row = { ...v, user_id, base_resume_id, version: (last[0]?.version ?? 0) + 1, status: 'draft' };
    return check(await sb.from('resume_versions').insert(row).select('*').single()) as ResumeVersion;
  }
  async updateCoverLetter(id: string, text: string) {
    check(await (await this.sb()).from('resume_versions').update({ cover_letter: text }).eq('id', id));
  }
  async approveVersion(v: ResumeVersion) {
    assertApprovable(v);
    check(await (await this.sb()).from('resume_versions').update({ status: 'approved', approved_at: nowIso() }).eq('id', v.id));
  }
  async rejectVersion(id: string) {
    check(await (await this.sb()).from('resume_versions').update({ status: 'rejected', approved_at: null }).eq('id', id));
  }
  async requestGeneration(jobId: string, useAi: boolean) {
    const [user_id, base_resume_id] = await Promise.all([this.uid(), this.masterId()]);
    const row = { user_id, job_id: jobId, base_resume_id, use_ai: useAi, status: 'pending' };
    return check(await (await this.sb()).from('generation_requests').insert(row).select('*').single()) as GenerationRequest;
  }
  async listRequests(jobId?: string) {
    let q = (await this.sb()).from('generation_requests').select('*').order('requested_at', { ascending: false }).limit(100);
    if (jobId) q = q.eq('job_id', jobId);
    const rows = check(await q) as GenerationRequest[];
    const ids = [...new Set(rows.map((r) => r.result_version_id).filter((id): id is string => id !== null))];
    if (!ids.length) return withQuotaPaused(rows, []);
    const versions = check(await (await this.sb()).from('resume_versions').select('id,jd_analysis').in('id', ids)) as Pick<ResumeVersion, 'id' | 'jd_analysis'>[];
    return withQuotaPaused(rows, versions);
  }
  async getSettings() {
    const row = check(await (await this.sb()).from('settings').select('*').maybeSingle()) as Partial<AiSettings> | null;
    return { ...DEFAULT_SETTINGS, ...(row ?? {}) } as AiSettings;
  }
  async saveSettings(s: AiSettings) {
    const user_id = await this.uid();
    const { ai_enabled, ai_provider, ai_model, ai_daily_request_limit, ai_monthly_request_limit, auto_generate_for_excellent } = s;
    const row = { user_id, ai_enabled, ai_provider, ai_model: ai_model?.trim() || null, ai_daily_request_limit, ai_monthly_request_limit, auto_generate_for_excellent };
    check(await (await this.sb()).from('settings').upsert(row));
  }
  async getUsage() {
    const rows = check(await (await this.sb()).from('usage_metrics').select('day,requests,tokens_in,tokens_out').gte('day', monthStart())) as (UsageTotals & { day: string })[];
    return sumUsage(rows);
  }
  async getUsageHistory(days = 14) {
    const since = localDay(new Date(Date.now() - (days - 1) * DAY_MS));
    const rows = check(await (await this.sb()).from('usage_metrics').select('day,requests').gte('day', since)) as { day: string; requests: number }[];
    return usageHistory(rows, days);
  }
  async signedUrl(path: string) {
    const res = await (await this.sb()).storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
    if (res.error || !res.data) throw new Error(res.error?.message ?? 'Could not create download link');
    return res.data.signedUrl;
  }
}

export function createPhase2Api(mode: 'supabase' | 'mock'): Phase2Api {
  return mode === 'supabase' ? new SupabasePhase2Api() : new MockPhase2Api();
}
