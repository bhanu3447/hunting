// Phase 3/4 data interface: Supabase (RLS, anon key) or Mock (localStorage, DEMO). Applications go through the
// Phase 1 DataApi (same row, extra 0003 columns), so both modes share the queue rules below.
import type { DataApi } from '../lib/data';
import type { ApplicationInput, AutomationRun } from '../lib/types';
import type { ResumeVersion } from '../phase2/types';
import { assertApprovable, assertSubmittable } from './queue';
import { phase3Seed, type Phase3MockState } from './seed';
import type {
  AnswerInput, AppNotification, AuditLog, CandidateAnswer, Company, DailyReport, NewAudit, PackageInput, QueueApplication, SubmitInput,
} from './types';

export interface Phase3Api {
  readonly mode: 'supabase' | 'mock';
  listCompanies(): Promise<Company[]>;
  updateCompanyNotes(id: string, notes: string): Promise<void>;
  /** Queues an automation_requests row (kind 'verify', payload {company_id}); throws if one is already pending. */
  requestVerify(companyId: string): Promise<void>;
  /** company ids with a pending (unprocessed) verify request. */
  pendingVerifies(): Promise<string[]>;
  listNotifications(): Promise<AppNotification[]>;
  markRead(id: string): Promise<void>;
  markAllRead(): Promise<void>;
  listReports(): Promise<DailyReport[]>;
  listAudit(): Promise<AuditLog[]>;
  listRuns(): Promise<AutomationRun[]>;
  addAudit(a: NewAudit): Promise<void>;
  listAnswers(): Promise<CandidateAnswer[]>;
  saveAnswer(a: AnswerInput, id?: string): Promise<void>;
  deleteAnswer(id: string): Promise<void>;
  // application queue (Phase 4)
  listApplications(): Promise<QueueApplication[]>;
  savePackage(id: string, p: PackageInput): Promise<void>;
  requestApproval(app: QueueApplication, p: PackageInput): Promise<void>;
  /** Needs an APPROVED resume version (checked here, before any write). */
  approvePackage(app: QueueApplication, p: PackageInput, versions: ResumeVersion[]): Promise<void>;
  /** Needs approval + confirmation text or explicit "I confirm" + date. */
  markSubmitted(app: QueueApplication, s: SubmitInput): Promise<void>;
}

const nowIso = () => new Date().toISOString();
const uid = () => (typeof globalThis.crypto?.randomUUID === 'function' ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
export const answerKey = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
const byNewest = <T extends { created_at: string }>(rows: T[]) => [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));

/** Queue operations shared by both modes. */
abstract class BasePhase3 {
  constructor(protected readonly data: DataApi) {}
  abstract addAudit(a: NewAudit): Promise<void>;

  private patch(id: string, p: Record<string, unknown>) {
    return this.data.updateApplication(id, p as Partial<ApplicationInput>);
  }
  async listApplications() {
    return (await this.data.listApplications()) as QueueApplication[];
  }
  savePackage(id: string, p: PackageInput) {
    return this.patch(id, { ...p });
  }
  async requestApproval(app: QueueApplication, p: PackageInput) {
    await this.patch(app.id, { ...p, approval_status: 'awaiting', status: 'awaiting_approval' });
    await this.addAudit({ action: 'application.approval_requested', entity: 'application', entity_id: app.id });
  }
  async approvePackage(app: QueueApplication, p: PackageInput, versions: ResumeVersion[]) {
    assertApprovable({ ...app, resume_version_id: p.resume_version_id }, versions);
    await this.patch(app.id, { ...p, approval_status: 'approved', approved_at: nowIso(), status: 'ready_to_apply' });
    await this.addAudit({ action: 'application.approved', entity: 'application', entity_id: app.id, details: { resume_version_id: p.resume_version_id } });
  }
  async markSubmitted(app: QueueApplication, s: SubmitInput) {
    assertSubmittable(app, s);
    const confirmation = s.confirmation.trim() || null;
    await this.patch(app.id, {
      status: 'application_submitted', submitted_via: 'manual', submitted_confirmed_at: nowIso(), applied_at: s.date, ...(confirmation ? { confirmation } : {}),
    });
    await this.addAudit({ action: 'application.submitted', entity: 'application', entity_id: app.id, details: { via: 'manual', applied_at: s.date, confirmation, user_confirmed: s.confirmed } });
  }
}

// ---------------- Mock (localStorage, DEMO) ----------------

const MOCK_KEY = 'hunting.mock.phase3.v1';

export class MockPhase3Api extends BasePhase3 implements Phase3Api {
  readonly mode = 'mock' as const;

  private load(): Phase3MockState {
    try {
      const raw = localStorage.getItem(MOCK_KEY);
      if (raw) return { ...phase3Seed(), ...(JSON.parse(raw) as Partial<Phase3MockState>) };
    } catch {
      /* corrupted -> reseed */
    }
    return phase3Seed();
  }
  private update<T>(fn: (s: Phase3MockState) => T): T {
    const s = this.load();
    const out = fn(s);
    localStorage.setItem(MOCK_KEY, JSON.stringify(s));
    return out;
  }

  async listCompanies() {
    return [...this.load().companies].sort((a, b) => a.name.localeCompare(b.name));
  }
  async updateCompanyNotes(id: string, notes: string) {
    this.update((s) => s.companies.filter((c) => c.id === id).forEach((c) => (c.notes = notes)));
  }
  async requestVerify(companyId: string) {
    this.update((s) => {
      s.verifyRequests ??= {};
      if (s.verifyRequests[companyId]) throw new Error('A re-verification is already queued for this company');
      s.verifyRequests[companyId] = nowIso(); // DEMO: no worker runs in mock mode, so it stays pending
    });
  }
  async pendingVerifies() {
    return Object.keys(this.load().verifyRequests ?? {});
  }
  async listNotifications() {
    return byNewest(this.load().notifications);
  }
  async markRead(id: string) {
    this.update((s) => s.notifications.filter((n) => n.id === id && !n.read_at).forEach((n) => (n.read_at = nowIso())));
  }
  async markAllRead() {
    this.update((s) => s.notifications.filter((n) => !n.read_at).forEach((n) => (n.read_at = nowIso())));
  }
  async listReports() {
    return [...this.load().reports].sort((a, b) => b.day.localeCompare(a.day));
  }
  async listAudit() {
    return byNewest(this.load().audit);
  }
  async listRuns() {
    const r = await this.data.lastRun(); // DEMO: Phase 1 mock keeps one seeded run
    return r ? [r] : [];
  }
  async addAudit(a: NewAudit) {
    this.update((s) => s.audit.push({ entity: null, entity_id: null, details: {}, ...a, id: uid(), actor: 'user', created_at: nowIso() }));
  }
  async listAnswers() {
    return [...this.load().answers].sort((a, b) => a.question_key.localeCompare(b.question_key));
  }
  async saveAnswer(a: AnswerInput, id?: string) {
    this.update((s) => {
      const key = answerKey(a.question_key);
      if (!key) throw new Error('Key is required');
      if (s.answers.some((x) => x.question_key === key && x.id !== id)) throw new Error(`An answer with key "${key}" already exists`);
      const row = { ...a, question_key: key, updated_at: nowIso() };
      const existing = id ? s.answers.find((x) => x.id === id) : undefined;
      if (existing) Object.assign(existing, row);
      else s.answers.push({ ...row, id: uid() });
    });
  }
  async deleteAnswer(id: string) {
    this.update((s) => void (s.answers = s.answers.filter((x) => x.id !== id)));
  }
}

// ---------------- Supabase ----------------

type Sb = import('@supabase/supabase-js').SupabaseClient;

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new Error(res.error.code === '23505' ? 'An answer with this key already exists' : res.error.message);
  return res.data;
}

export class SupabasePhase3Api extends BasePhase3 implements Phase3Api {
  readonly mode = 'supabase' as const;
  private sbPromise: Promise<Sb> | null = null;
  constructor(data: DataApi, private readonly factory: () => Promise<Sb> = async () => (await import('../lib/supabaseClient')).getSupabase()) {
    super(data);
  }
  private sb(): Promise<Sb> {
    this.sbPromise ??= this.factory();
    return this.sbPromise;
  }
  private async uid(): Promise<string> {
    const { data } = await (await this.sb()).auth.getSession();
    if (!data.session) throw new Error('Not signed in');
    return data.session.user.id;
  }

  async listCompanies() {
    return check(await (await this.sb()).from('companies').select('*').order('name').limit(1000)) as Company[];
  }
  async updateCompanyNotes(id: string, notes: string) {
    check(await (await this.sb()).from('companies').update({ notes }).eq('id', id));
  }
  async requestVerify(companyId: string) {
    const user_id = await this.uid();
    const { error } = await (await this.sb()).from('automation_requests').insert({ user_id, kind: 'verify', payload: { company_id: companyId } });
    if (error) throw new Error(error.code === '23505' ? 'A re-verification is already queued for this company' : error.message);
  }
  async pendingVerifies() {
    const rows = check(await (await this.sb()).from('automation_requests').select('payload').eq('kind', 'verify').is('processed_at', null).limit(500)) as { payload: { company_id?: string } | null }[];
    return (rows ?? []).map((r) => r.payload?.company_id).filter((x): x is string => !!x);
  }
  async listNotifications() {
    return check(await (await this.sb()).from('notifications').select('id,kind,title,body,link,read_at,created_at').order('created_at', { ascending: false }).limit(200)) as AppNotification[];
  }
  async markRead(id: string) {
    check(await (await this.sb()).from('notifications').update({ read_at: nowIso() }).eq('id', id).is('read_at', null));
  }
  async markAllRead() {
    check(await (await this.sb()).from('notifications').update({ read_at: nowIso() }).is('read_at', null));
  }
  async listReports() {
    return check(await (await this.sb()).from('daily_reports').select('day,summary,created_at').order('day', { ascending: false }).limit(90)) as DailyReport[];
  }
  async listAudit() {
    return check(await (await this.sb()).from('audit_logs').select('id,actor,action,entity,entity_id,details,created_at').order('created_at', { ascending: false }).limit(300)) as AuditLog[];
  }
  async listRuns() {
    return check(await (await this.sb()).from('automation_runs').select('id,started_at,finished_at,status,trigger,stats,error').order('started_at', { ascending: false }).limit(100)) as AutomationRun[];
  }
  async addAudit(a: NewAudit) {
    const user_id = await this.uid();
    check(await (await this.sb()).from('audit_logs').insert({ details: {}, ...a, user_id, actor: 'user' }));
  }
  async listAnswers() {
    return check(await (await this.sb()).from('candidate_answers').select('id,question_key,question,answer,sensitive,updated_at').order('question_key')) as CandidateAnswer[];
  }
  async saveAnswer(a: AnswerInput, id?: string) {
    const key = answerKey(a.question_key);
    if (!key) throw new Error('Key is required');
    const row = { question_key: key, question: a.question, answer: a.answer, sensitive: a.sensitive };
    const sb = await this.sb();
    if (id) check(await sb.from('candidate_answers').update(row).eq('id', id));
    else check(await sb.from('candidate_answers').insert({ ...row, user_id: await this.uid() }));
  }
  async deleteAnswer(id: string) {
    check(await (await this.sb()).from('candidate_answers').delete().eq('id', id));
  }
}

export function createPhase3Api(data: DataApi): Phase3Api {
  return data.mode === 'supabase' ? new SupabasePhase3Api(data) : new MockPhase3Api(data);
}
