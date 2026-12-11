// Phase 5 data interface: Supabase (RLS, anon key) or Mock (localStorage, DEMO). Mode follows the Phase 1 DataApi.
import type { EmailEvent, EmailEventInput, Interview, InterviewInput, InterviewPrep, PrepInput } from './types';

export interface Phase5Api {
  readonly mode: 'supabase' | 'mock';
  listInterviews(): Promise<Interview[]>;
  createInterview(i: InterviewInput): Promise<Interview>;
  updateInterview(id: string, patch: Partial<InterviewInput>): Promise<void>;
  deleteInterview(id: string): Promise<void>;
  /** null when no prep row exists for the application yet. */
  getPrep(applicationId: string): Promise<InterviewPrep | null>;
  /** Insert or update the single prep row of an application. */
  savePrep(p: PrepInput): Promise<InterviewPrep>;
  listEmailEvents(): Promise<EmailEvent[]>;
  /** Rejects with a friendly error when the same Message-ID was already imported. */
  createEmailEvent(e: EmailEventInput): Promise<EmailEvent>;
  markEmailApplied(id: string): Promise<void>;
}

const nowIso = () => new Date().toISOString();
const uid = () => (typeof globalThis.crypto?.randomUUID === 'function' ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const DUP_EMAIL = 'This email was already imported';
const byDate = (a: Interview, b: Interview) => (a.scheduled_at ?? '9999').localeCompare(b.scheduled_at ?? '9999');

// ---------------- Mock (localStorage, DEMO) ----------------

const MOCK_KEY = 'hunting.mock.phase5.v1';

interface MockState {
  interviews: Interview[];
  prep: InterviewPrep[];
  emails: EmailEvent[];
}

export class MockPhase5Api implements Phase5Api {
  readonly mode = 'mock' as const;

  private load(): MockState {
    const fresh: MockState = { interviews: [], prep: [], emails: [] };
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

  async listInterviews() {
    return [...this.load().interviews].sort(byDate);
  }
  async createInterview(i: InterviewInput) {
    const row: Interview = { ...i, id: uid(), created_at: nowIso() };
    this.update((s) => s.interviews.push(row));
    return row;
  }
  async updateInterview(id: string, patch: Partial<InterviewInput>) {
    this.update((s) => s.interviews.filter((x) => x.id === id).forEach((x) => Object.assign(x, patch)));
  }
  async deleteInterview(id: string) {
    this.update((s) => void (s.interviews = s.interviews.filter((x) => x.id !== id)));
  }
  async getPrep(applicationId: string) {
    return this.load().prep.find((p) => p.application_id === applicationId) ?? null;
  }
  async savePrep(p: PrepInput) {
    return this.update((s) => {
      const at = nowIso();
      const cur = s.prep.find((x) => x.application_id === p.application_id);
      if (cur) return Object.assign(cur, p, { updated_at: at });
      const row: InterviewPrep = { ...p, id: uid(), created_at: at, updated_at: at };
      s.prep.push(row);
      return row;
    });
  }
  async listEmailEvents() {
    return [...this.load().emails].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async createEmailEvent(e: EmailEventInput) {
    return this.update((s) => {
      if (e.message_id && s.emails.some((x) => x.message_id === e.message_id)) throw new Error(DUP_EMAIL);
      const row: EmailEvent = { ...e, id: uid(), created_at: nowIso() };
      s.emails.push(row);
      return row;
    });
  }
  async markEmailApplied(id: string) {
    this.update((s) => s.emails.filter((x) => x.id === id).forEach((x) => (x.applied = true)));
  }
}

// ---------------- Supabase ----------------

type Sb = import('@supabase/supabase-js').SupabaseClient;

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new Error(res.error.code === '23505' ? DUP_EMAIL : res.error.message);
  return res.data;
}

export class SupabasePhase5Api implements Phase5Api {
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

  async listInterviews() {
    const q = (await this.sb()).from('interviews').select('*').order('scheduled_at', { ascending: true, nullsFirst: false }).limit(1000);
    return check(await q) as Interview[];
  }
  async createInterview(i: InterviewInput) {
    const row = { ...i, user_id: await this.uid() };
    return check(await (await this.sb()).from('interviews').insert(row).select('*').single()) as Interview;
  }
  async updateInterview(id: string, patch: Partial<InterviewInput>) {
    check(await (await this.sb()).from('interviews').update(patch).eq('id', id));
  }
  async deleteInterview(id: string) {
    check(await (await this.sb()).from('interviews').delete().eq('id', id));
  }
  async getPrep(applicationId: string) {
    return check(await (await this.sb()).from('interview_prep').select('*').eq('application_id', applicationId).maybeSingle()) as InterviewPrep | null;
  }
  async savePrep(p: PrepInput) {
    const row = { ...p, user_id: await this.uid() };
    const q = (await this.sb()).from('interview_prep').upsert(row, { onConflict: 'user_id,application_id' }).select('*').single();
    return check(await q) as InterviewPrep;
  }
  async listEmailEvents() {
    return check(await (await this.sb()).from('email_events').select('*').order('created_at', { ascending: false }).limit(500)) as EmailEvent[];
  }
  async createEmailEvent(e: EmailEventInput) {
    const row = { ...e, user_id: await this.uid() };
    return check(await (await this.sb()).from('email_events').insert(row).select('*').single()) as EmailEvent;
  }
  async markEmailApplied(id: string) {
    check(await (await this.sb()).from('email_events').update({ applied: true }).eq('id', id));
  }
}

export function createPhase5Api(mode: 'supabase' | 'mock'): Phase5Api {
  return mode === 'supabase' ? new SupabasePhase5Api() : new MockPhase5Api();
}
