// Mock implementation: everything in localStorage, seeded with DEMO data. Used when Supabase env is not set.
import type { DataApi } from './data';
import { demoJobs, DEMO_PREFS, DEMO_PROFILE } from './demoSeed';
import { scoreJob, type MatchResult } from './match';
import type {
  Application, ApplicationInput, AutomationRun, Job, JobMatch, JobWithMatch, NewJob, Preferences, Profile, Resume, Session,
  StatusHistory,
} from './types';
import { DEFAULT_PREFS } from './types';
import { validateResume } from './upload';

const KEY = 'hunting.mock.v1';
const SESSION_KEY = 'hunting.mock.session';
const DEMO_SESSION: Session = { userId: 'demo-user', email: 'demo@example.com' };

interface MockState {
  profile: Profile;
  prefs: Preferences;
  jobs: Job[];
  manualMatches: Record<string, JobMatch>;
  saved: string[];
  resumes: Resume[];
  applications: Application[];
  history: StatusHistory[];
  runs: AutomationRun[];
  pendingRequest: string | null;
}

function seed(): MockState {
  const now = Date.now();
  return {
    profile: DEMO_PROFILE,
    prefs: DEMO_PREFS,
    jobs: demoJobs(now),
    manualMatches: {},
    saved: ['demo-job-1'],
    resumes: [],
    applications: [],
    history: [],
    runs: [
      {
        id: 'demo-run-1',
        started_at: new Date(now - 3 * 3_600_000).toISOString(),
        finished_at: new Date(now - 3 * 3_600_000 + 95_000).toISOString(),
        status: 'success',
        trigger: 'schedule',
        stats: { demo: true, total_new: 2 },
        error: null,
      },
    ],
    pendingRequest: null,
  };
}

const uid = () => (typeof globalThis.crypto?.randomUUID === 'function' ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const nowIso = () => new Date().toISOString();

export class MockApi implements DataApi {
  readonly mode = 'mock' as const;
  private listeners = new Set<(s: Session | null) => void>();

  private load(): MockState {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return { ...seed(), ...(JSON.parse(raw) as Partial<MockState>) };
    } catch {
      /* corrupted -> reseed */
    }
    const s = seed();
    this.store(s);
    return s;
  }

  private store(s: MockState): void {
    localStorage.setItem(KEY, JSON.stringify(s));
  }

  private update(fn: (s: MockState) => void): void {
    const s = this.load();
    fn(s);
    this.store(s);
  }

  private emit(s: Session | null) {
    this.listeners.forEach((l) => l(s));
  }

  // ---- auth ----
  async getSession(): Promise<Session | null> {
    return localStorage.getItem(SESSION_KEY) ? DEMO_SESSION : null;
  }
  onAuthChange(cb: (s: Session | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  async signInWithPassword(): Promise<void> {
    throw new Error('Supabase is not configured — use demo mode.');
  }
  async signInWithMagicLink(): Promise<void> {
    throw new Error('Supabase is not configured — use demo mode.');
  }
  async signInDemo(): Promise<void> {
    localStorage.setItem(SESSION_KEY, '1');
    this.emit(DEMO_SESSION);
  }
  async signOut(): Promise<void> {
    localStorage.removeItem(SESSION_KEY);
    this.emit(null);
  }

  // ---- jobs ----
  async listJobs(): Promise<JobWithMatch[]> {
    const s = this.load();
    return s.jobs.map((job) => {
      const stored = s.manualMatches[job.id];
      const r = scoreJob(job, s.profile, s.prefs);
      const match: JobMatch = stored ?? {
        job_id: job.id, score: r.score, category: r.category, ineligible: r.ineligible, breakdown: r.breakdown, computed_at: nowIso(),
      };
      const enriched = stored ? {} : r.enriched;
      return { ...job, ...enriched, match, saved: s.saved.includes(job.id) };
    });
  }
  async findJobByDedupKey(key: string): Promise<JobWithMatch | null> {
    return (await this.listJobs()).find((j) => j.dedup_key === key) ?? null;
  }
  async insertJob(job: NewJob, match: MatchResult): Promise<string> {
    const id = uid();
    this.update((s) => {
      if (s.jobs.some((j) => j.dedup_key === job.dedup_key)) throw new Error('This job is already in your list');
      const at = nowIso();
      s.jobs.unshift({ ...job, ...match.enriched, id, is_expired: false, discovered_at: at, last_verified_at: at });
      s.manualMatches[id] = {
        job_id: id, score: match.score, category: match.category, ineligible: match.ineligible, breakdown: match.breakdown, computed_at: at,
      };
    });
    return id;
  }
  async setSaved(jobId: string, saved: boolean): Promise<void> {
    this.update((s) => {
      s.saved = s.saved.filter((x) => x !== jobId);
      if (saved) s.saved.push(jobId);
    });
  }

  // ---- profile / prefs ----
  async getProfile(): Promise<Profile | null> {
    return this.load().profile;
  }
  async saveProfile(p: Profile): Promise<void> {
    this.update((s) => void (s.profile = p));
  }
  async getPreferences(): Promise<Preferences | null> {
    // Demo state saved before a column existed (e.g. 0006 board fields) gets the defaults for it.
    return { ...DEFAULT_PREFS, ...this.load().prefs };
  }
  async savePreferences(p: Preferences): Promise<void> {
    this.update((s) => void (s.prefs = p));
  }

  // ---- resumes (metadata only in demo mode; file bytes are not stored) ----
  async listResumes(): Promise<Resume[]> {
    return [...this.load().resumes].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async uploadResume(file: File): Promise<void> {
    const check = validateResume(file);
    if (!check.ok) throw new Error(check.error);
    const id = uid();
    this.update((s) => {
      s.resumes.push({
        id, file_name: file.name, storage_path: `${DEMO_SESSION.userId}/${id}.${check.ext}`, mime_type: check.mime!,
        size_bytes: file.size, is_master: s.resumes.length === 0, created_at: nowIso(),
      });
    });
  }
  async setMasterResume(id: string): Promise<void> {
    this.update((s) => s.resumes.forEach((r) => (r.is_master = r.id === id)));
  }
  async deleteResume(r: Resume): Promise<void> {
    this.update((s) => void (s.resumes = s.resumes.filter((x) => x.id !== r.id)));
  }

  // ---- applications (history mimics the DB trigger) ----
  async listApplications(): Promise<Application[]> {
    return [...this.load().applications].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }
  async createApplication(a: ApplicationInput): Promise<string> {
    const id = uid();
    this.update((s) => {
      if (a.job_id && s.applications.some((x) => x.job_id === a.job_id)) throw new Error('This job is already tracked');
      if (!a.job_id && s.applications.some((x) => !x.job_id && x.company_name.toLowerCase() === a.company_name.toLowerCase() && x.job_title.toLowerCase() === a.job_title.toLowerCase())) {
        throw new Error('Already in your tracker (same company and title)');
      }
      const at = nowIso();
      const app: Application = {
        job_id: null, job_url: null, status: 'discovered', applied_at: null, resume_id: null, match_score: null,
        recruiter_name: null, recruiter_contact: null, follow_up_date: null, confirmation: null, salary_notes: null,
        offer_details: null, rejection_reason: null, notes: null, ...a, id, created_at: at, updated_at: at,
      };
      s.applications.push(app);
      s.history.push({ id: uid(), application_id: id, from_status: null, to_status: app.status, changed_at: at });
    });
    return id;
  }
  async updateApplication(id: string, patch: Partial<ApplicationInput>): Promise<void> {
    this.update((s) => {
      const app = s.applications.find((x) => x.id === id);
      if (!app) throw new Error('Application not found');
      const at = nowIso();
      if (patch.status && patch.status !== app.status) {
        s.history.push({ id: uid(), application_id: id, from_status: app.status, to_status: patch.status, changed_at: at });
      }
      Object.assign(app, patch, { updated_at: at });
    });
  }
  async deleteApplication(id: string): Promise<void> {
    this.update((s) => {
      s.applications = s.applications.filter((x) => x.id !== id);
      s.history = s.history.filter((h) => h.application_id !== id);
    });
  }
  async listStatusHistory(applicationId: string): Promise<StatusHistory[]> {
    return this.load()
      .history.filter((h) => h.application_id === applicationId)
      .sort((a, b) => a.changed_at.localeCompare(b.changed_at));
  }

  // ---- automation ----
  async lastRun(): Promise<AutomationRun | null> {
    return this.load().runs[0] ?? null;
  }
  async requestRun(): Promise<void> {
    this.update((s) => {
      if (s.pendingRequest) throw new Error('A discovery run is already queued');
      s.pendingRequest = nowIso();
    });
  }
  async hasPendingRequest(): Promise<boolean> {
    return Boolean(this.load().pendingRequest);
  }
}
