// Browser-side discovery ("Fetch jobs now"): reads the public job APIs that allow cross-origin calls
// (Arbeitnow, Greenhouse, Lever, Ashby boards), keeps relevant jobs, de-duplicates against what the user already has,
// scores them with the same engine as the server, and saves them. Remotive, Remote OK and We Work Remotely do not
// send CORS headers, so those stay with the scheduled server run.
import type { DataApi } from './data';
import { dedupKey } from './dedup';
import { plainText } from './format';
import { enrich, scoreJob } from './match';
import type { NewJob, Preferences, Profile } from './types';
import { DEFAULT_PREFS, EMPTY_PROFILE } from './types';
import { safeHttpUrl } from './url';

export interface RawJob {
  source: string;
  id: string | number | null;
  company: string;
  title: string;
  description: string;
  location: string | null;
  remote: 'remote' | 'hybrid' | 'onsite' | 'unknown';
  employment: string;
  postedAt: string | null;
  url: string | null;
  tags: string[];
}

type Json = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const iso = (sec: unknown): string | null => (typeof sec === 'number' && sec > 0 ? new Date(sec * (sec < 1e11 ? 1000 : 1)).toISOString() : null);
const company = (slug: string) => slug.replace(/[-_]+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()) || slug;

export function parseArbeitnow(payload: unknown): RawJob[] {
  return arr(obj(payload).data).map(obj).filter((i) => str(i.title)).map((i) => ({
    source: 'arbeitnow', id: str(i.slug) || null, company: str(i.company_name), title: str(i.title), description: plainText(str(i.description)),
    location: str(i.location) || null, remote: i.remote === true ? 'remote' : 'unknown', employment: arr(i.job_types).join(' '),
    postedAt: iso(i.created_at), url: str(i.url) || null, tags: arr(i.tags).map(String),
  }));
}

export function parseGreenhouse(payload: unknown, slug: string): RawJob[] {
  return arr(obj(payload).jobs).map(obj).filter((i) => str(i.title)).map((i) => ({
    source: 'greenhouse', id: typeof i.id === 'number' || typeof i.id === 'string' ? i.id : null, company: str(i.company_name) || company(slug), title: str(i.title),
    description: plainText(plainText(str(i.content))), location: str(obj(i.location).name) || null, remote: 'unknown', employment: '',
    postedAt: str(i.first_published) || str(i.updated_at) || null, url: str(i.absolute_url) || null,
    tags: arr(i.departments).map((d) => str(obj(d).name)).filter(Boolean),
  }));
}

const WORKPLACE: Record<string, RawJob['remote']> = { remote: 'remote', hybrid: 'hybrid', onsite: 'onsite', 'on-site': 'onsite' };
export function parseLever(payload: unknown, slug: string): RawJob[] {
  return arr(payload).map(obj).filter((i) => str(i.text)).map((i) => {
    const cats = obj(i.categories);
    const lists = arr(i.lists).map(obj).map((b) => `${str(b.text)}\n${plainText(str(b.content))}`);
    const description = [str(i.descriptionPlain) || plainText(str(i.description)), ...lists, str(i.additionalPlain)].filter((p) => p.trim()).join('\n\n');
    return {
      source: 'lever', id: str(i.id) || null, company: company(slug), title: str(i.text), description, location: str(cats.location) || null,
      remote: WORKPLACE[str(i.workplaceType).toLowerCase()] ?? 'unknown', employment: str(cats.commitment), postedAt: iso(i.createdAt),
      url: str(i.hostedUrl) || str(i.applyUrl) || null, tags: [str(cats.team), str(cats.department)].filter(Boolean),
    } as RawJob;
  });
}

export function parseAshby(payload: unknown, slug: string): RawJob[] {
  return arr(obj(payload).jobs).map(obj).filter((i) => str(i.title) && i.isListed !== false).map((i) => ({
    source: 'ashby', id: str(i.id) || null, company: company(slug), title: str(i.title), description: str(i.descriptionPlain) || plainText(str(i.descriptionHtml)),
    location: str(i.location) || null, remote: i.isRemote === true ? 'remote' : 'unknown', employment: str(i.employmentType),
    postedAt: str(i.publishedAt) || null, url: str(i.jobUrl) || str(i.applyUrl) || null, tags: [str(i.department), str(i.team)].filter(Boolean),
  }));
}

/** Same rule as the server prefilter: title has a target role, or title/tags mention java/spring. */
export function isRelevant(job: RawJob, prefs: Pick<Preferences, 'target_roles'>): boolean {
  const title = job.title.toLowerCase();
  if (prefs.target_roles.some((r) => r.trim() && title.includes(r.trim().toLowerCase()))) return true;
  return /(^|[^a-z0-9+#])(java|spring)([^a-z0-9+#]|$)/.test(`${title} ${job.tags.join(' ').toLowerCase()}`);
}

export interface DiscoverResult {
  fetched: number;
  relevant: number;
  added: number;
  duplicates: number;
  failed: string[];
  bySource: Record<string, number>;
}

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const employmentOf = (s: string): string => {
  const t = s.toLowerCase();
  if (/full[\s_-]?time/.test(t)) return 'full_time';
  if (/part[\s_-]?time/.test(t)) return 'part_time';
  if (/contract|freelance/.test(t)) return 'contract';
  if (/intern/.test(t)) return 'internship';
  return 'unknown';
};

export async function discoverNow(api: DataApi, opts: { signal?: AbortSignal; onProgress?: (msg: string) => void } = {}): Promise<DiscoverResult> {
  const prefs: Preferences = (await api.getPreferences()) ?? DEFAULT_PREFS;
  const profile: Profile = (await api.getProfile()) ?? EMPTY_PROFILE;
  const enabled = new Set(prefs.enabled_sources);
  const say = opts.onProgress ?? (() => undefined);
  const result: DiscoverResult = { fetched: 0, relevant: 0, added: 0, duplicates: 0, failed: [], bySource: {} };
  const raw: RawJob[] = [];

  const jobs: [string, () => Promise<RawJob[]>][] = [];
  if (enabled.has('arbeitnow')) jobs.push(['arbeitnow', async () => parseArbeitnow(await getJson('https://www.arbeitnow.com/api/job-board-api', opts.signal))]);
  if (enabled.has('greenhouse')) for (const s of prefs.greenhouse_boards) jobs.push([`greenhouse/${s}`, async () => parseGreenhouse(await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(s)}/jobs?content=true`, opts.signal), s)]);
  if (enabled.has('lever')) for (const s of prefs.lever_boards) jobs.push([`lever/${s}`, async () => parseLever(await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(s)}?mode=json`, opts.signal), s)]);
  if (enabled.has('ashby')) for (const s of prefs.ashby_boards) jobs.push([`ashby/${s}`, async () => parseAshby(await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(s)}?includeCompensation=true`, opts.signal), s)]);

  say(`Fetching from ${jobs.length} source${jobs.length === 1 ? '' : 's'}…`);
  await Promise.all(jobs.map(async ([name, run]) => {
    try {
      const got = (await run()).slice(0, 300);
      raw.push(...got);
    } catch (e) {
      result.failed.push(`${name}: ${e instanceof Error ? e.message : 'failed'}`);
    }
  }));
  result.fetched = raw.length;

  const relevant = raw.filter((j) => isRelevant(j, prefs));
  result.relevant = relevant.length;
  const have = new Set((await api.listJobs()).map((j) => j.dedup_key));
  const room = Math.max(0, prefs.daily_discover_limit);
  say(`Scoring ${relevant.length} relevant jobs…`);
  for (const j of relevant) {
    if (result.added >= room) break;
    const key = await dedupKey(j.company, j.title, j.location);
    if (have.has(key)) { result.duplicates++; continue; }
    have.add(key);
    const base = { title: j.title, description: j.description, tags: j.tags, required_skills: [] as string[], remote_status: j.remote, employment_type: employmentOf(j.employment) };
    const e = enrich(base);
    const job: NewJob = {
      source: j.source, source_job_id: j.id === null ? null : String(j.id), dedup_key: key, company_name: j.company || 'Unknown', company_website: null, title: j.title,
      description: j.description, required_skills: [], min_experience: e.min_experience, max_experience: e.max_experience, salary_min: null, salary_max: null,
      salary_currency: null, location: j.location, remote_status: e.remote_status, india_eligibility: e.india_eligibility, employment_type: e.employment_type,
      payroll_type: e.payroll_type, posted_at: j.postedAt, apply_url: safeHttpUrl(j.url), tags: j.tags,
    };
    await api.insertJob(job, scoreJob({ ...base, ...e }, profile, prefs));
    result.added++;
    result.bySource[j.source] = (result.bySource[j.source] ?? 0) + 1;
  }
  return result;
}
