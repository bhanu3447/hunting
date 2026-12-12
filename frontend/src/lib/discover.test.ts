import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  discoverNow, fetchSmartRecruiters, isRelevant, parseArbeitnow, parseAshby, parseGreenhouse, parseLever, parseSmartRecruitersPosting, parseWorkable,
  SOURCE_CAP, SR_DETAIL_CAP, SR_MAX_SCAN, SR_PAGE, type RawJob,
} from './discover';
import { MockApi } from './mockApi';
import { parseSmartRecruitersBoard, validatePrefs } from './prefs';
import { DEFAULT_PREFS } from './types';

// recorded Python adapter fixtures (vitest runs from frontend/)
const fixture = (name: string): unknown => JSON.parse(readFileSync(resolve(process.cwd(), '../tests/fixtures/sources_p5', name), 'utf-8'));
afterEach(() => vi.unstubAllGlobals());

const prefs = { target_roles: ['Backend Engineer'] };

describe('discover parsers', () => {
  it('parses Arbeitnow with HTML stripped and unix time', () => {
    const [j] = parseArbeitnow({ data: [{ slug: 's', title: 'Java Dev', company_name: 'A', description: '<p>Hi &amp; bye</p>', remote: true, job_types: ['Full Time'], created_at: 1765440000, url: 'u', tags: ['java'] }, { title: '' }] });
    expect(j).toMatchObject({ source: 'arbeitnow', title: 'Java Dev', remote: 'remote', employment: 'Full Time' });
    expect(j.description).toContain('Hi & bye');
    expect(j.postedAt).toMatch(/^2025-12-/);
  });
  it('parses Greenhouse (double-escaped content) and falls back to the slug for the company', () => {
    const [j] = parseGreenhouse({ jobs: [{ id: 7, title: 'Dev', content: '&lt;p&gt;Spring&lt;/p&gt;', location: { name: 'Pune' }, absolute_url: 'u', departments: [{ name: 'Eng' }] }] }, 'acme-corp');
    expect(j).toMatchObject({ company: 'Acme Corp', location: 'Pune', tags: ['Eng'] });
    expect(j.description).toContain('Spring');
  });
  it('parses Lever workplace type, lists and millisecond timestamps', () => {
    const [j] = parseLever([{ id: 'x', text: 'Dev', descriptionPlain: 'Intro', lists: [{ text: 'Needs', content: '<li>Java</li>' }], workplaceType: 'remote', categories: { location: 'Remote', team: 'Core', commitment: 'Full-time' }, createdAt: 1765440000000, hostedUrl: 'u' }], 'lever-co');
    expect(j).toMatchObject({ remote: 'remote', company: 'Lever Co', tags: ['Core'] });
    expect(j.description).toContain('Needs');
    expect(j.postedAt).toMatch(/^2025-12-/);
  });
  it('skips unlisted Ashby jobs', () => {
    expect(parseAshby({ jobs: [{ id: '1', title: 'A', isListed: false }, { id: '2', title: 'B' }] }, 'x').map((j) => j.title)).toEqual(['B']);
  });
});

describe('isRelevant', () => {
  const job = (title: string, tags: string[] = []) => ({ source: 's', id: 1, company: 'c', title, description: '', location: null, remote: 'unknown' as const, employment: '', postedAt: null, url: null, tags });
  it('matches target roles, java/spring in title or tags, but not javascript', () => {
    expect(isRelevant(job('Backend Engineer II'), prefs)).toBe(true);
    expect(isRelevant(job('Platform Dev', ['Spring Boot']), prefs)).toBe(true);
    expect(isRelevant(job('Java Developer'), { target_roles: [] })).toBe(true);
    expect(isRelevant(job('JavaScript Developer'), { target_roles: [] })).toBe(false);
    expect(isRelevant(job('Line Cook'), prefs)).toBe(false);
  });
});

describe('Workable (same parsing as job_sources/workable.py)', () => {
  it('parses the live weekday-1 sample newest first, like tests/test_sources_p5_adapters.py', () => {
    const jobs = parseWorkable(fixture('workable_weekday-1.live_2026-12-12.json'), 'weekday-1');
    expect(jobs.map((j) => j.title)).toEqual(['Backend Engineer', '2D Event Visualiser', 'Backend Engineer, AI Expert']);
    const [a, , us] = jobs;
    expect(a).toMatchObject({ source: 'workable', company: 'Weekday AI', id: '649CCB017F', location: 'Bengaluru, Karnataka, India', remote: 'unknown', url: 'https://apply.workable.com/j/649CCB017F' });
    expect(a.description).toContain('Bengaluru');
    expect(a.description).not.toContain('<');
    expect(us).toMatchObject({ location: 'United States', remote: 'remote' });
  });
  it('maps workplace, hidden locations and falls back to the slug', () => {
    const [q, h] = parseWorkable({ jobs: [
      { title: 'QA', shortcode: 'Q1', employment_type: 'Contract', workplace: 'on_site', locations: [{ country: 'Hidden', hidden: true }, { city: 'Berlin', region: 'Berlin', country: 'Germany' }] },
      { title: 'Java Dev', shortcode: 'H1', workplace: 'hybrid', city: 'Pune', country: 'India' }, { shortcode: 'no title' }] }, 'acme-co');
    expect(q).toMatchObject({ employment: 'Contract', remote: 'onsite', location: 'Berlin, Berlin, Germany', company: 'Acme Co' });
    expect(h).toMatchObject({ remote: 'hybrid', location: 'Pune, India' });
  });
});

describe('SmartRecruiters (same parsing as job_sources/smartrecruiters.py)', () => {
  it('parses the recorded BoschGroup posting with its detail', () => {
    const list = fixture('smartrecruiters_BoschGroup.json') as { content: Record<string, unknown>[] };
    const detail = fixture('smartrecruiters_BoschGroup_744000166611348.json') as Record<string, unknown>;
    const j = parseSmartRecruitersPosting(list.content[0], 'BoschGroup', detail);
    expect(j).toMatchObject({ source: 'smartrecruiters', id: '744000166611348', company: 'Bosch Group', location: 'bangalore, India' });
    expect(j.url!.startsWith('https://jobs.smartrecruiters.com/BoschGroup/744000166611348')).toBe(true);
    expect(j.description).toContain('Job Description');
    expect(j.tags).toContain('Engineering');
    expect(parseSmartRecruitersPosting(list.content[0], 'BoschGroup').url).toBe('https://jobs.smartrecruiters.com/BoschGroup/744000166611348');
  });
  it('validates board filters like parse_board', () => {
    expect(parseSmartRecruitersBoard('BoschGroup')).toEqual({ company: 'BoschGroup', filters: {} });
    expect(parseSmartRecruitersBoard(' BoschGroup?country=in&q=java developer ')).toEqual({ company: 'BoschGroup', filters: { country: 'in', q: 'java developer' } });
    expect(parseSmartRecruitersBoard('Acme?city=Bangalore&region=Karnataka&locationType=REMOTE&q=c++')?.filters).toEqual({ city: 'Bangalore', region: 'Karnataka', locationType: 'REMOTE', q: 'c++' });
    for (const bad of ['', '?q=java', 'Bosch Group', 'Bosch?', 'Bosch?q', 'Bosch?q=', 'Bosch?foo=1', 'Bosch?q=a&q=b', 'Bosch?q=java;drop', 'Bosch?q=a=b', 'Bosch?country=in&', '-x?q=a', `Bosch?q=${'a'.repeat(61)}`]) {
      expect(parseSmartRecruitersBoard(bad)).toBeNull();
    }
    expect(validatePrefs({ ...DEFAULT_PREFS, smartrecruiters_boards: ['BoschGroup?country=in&q=java'] })).toBeNull();
    expect(validatePrefs({ ...DEFAULT_PREFS, smartrecruiters_boards: ['BoschGroup?foo=1'] })).toMatch(/SmartRecruiters board “BoschGroup\?foo=1”/);
    expect(validatePrefs({ ...DEFAULT_PREFS, workable_boards: ['weekday-1?q=java'] })).toMatch(/slug/);
  });
  it('sends filters, fetches details only for relevant postings and stops at the cap', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      const u = new URL(url);
      if (u.pathname.endsWith('/postings')) {
        const off = Number(u.searchParams.get('offset'));
        const content = Array.from({ length: SR_PAGE }, (_, i) => ({ id: String(off + i), name: (off + i) % 10 === 0 ? 'Java Developer' : 'Nurse' }));
        return { ok: true, json: async () => ({ totalFound: 5000, content }) };
      }
      return { ok: true, json: async () => ({ jobAd: { sections: { jobDescription: { title: 'About', text: '<p>Java</p>' } } } }) };
    });
    const relevant = (j: RawJob) => j.title.includes('Java');
    const jobs = await fetchSmartRecruiters('BoschGroup?country=in&q=java', relevant, 12);
    expect(jobs).toHaveLength(12);
    expect(jobs.every((j) => j.title === 'Java Developer' && j.description.includes('About'))).toBe(true);
    const lists = urls.filter((u) => new URL(u).pathname.endsWith('/postings'));
    expect(lists).toHaveLength(2);
    expect(new URL(lists[0]).searchParams.toString()).toBe('country=in&q=java&limit=100&offset=0');
    expect(urls.length - lists.length).toBe(12);
    urls.length = 0;
    const many = await fetchSmartRecruiters('Acme', relevant, 1000);
    expect(urls.filter((u) => new URL(u).pathname.endsWith('/postings'))).toHaveLength(SR_MAX_SCAN / SR_PAGE);
    expect(many.filter((j) => j.description)).toHaveLength(SR_DETAIL_CAP);
    await expect(fetchSmartRecruiters('bad id', relevant, 5)).rejects.toThrow('invalid board');
  });
});

describe('discoverNow', () => {
  it('applies the prefilter before the per-source cap (big Workable board)', async () => {
    const other = Array.from({ length: SOURCE_CAP + 50 }, (_, i) => ({ title: `Sales Rep ${i}`, shortcode: `S${i}`, published_on: '2026-12-11' }));
    const java = Array.from({ length: 4 }, (_, i) => ({ title: `Java Developer ${i}`, shortcode: `J${i}`, published_on: '2026-12-01', description: '<p>Remote. Java.</p>' }));
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      seen.push(url);
      return { ok: true, json: async () => ({ name: 'BigCo', jobs: [...other, ...java] }) };
    });
    const api = new MockApi();
    await api.signInDemo();
    await api.savePreferences({ ...DEFAULT_PREFS, enabled_sources: ['workable'], workable_boards: ['bigco'], target_roles: [] });
    const res = await discoverNow(api);
    expect(seen).toEqual(['https://apply.workable.com/api/v1/widget/accounts/bigco?details=true']);
    expect(res).toMatchObject({ fetched: SOURCE_CAP + 54, relevant: 4, added: 4, failed: [] });
  });
});

describe('isRelevant NFKC', () => {
  it('folds math-bold titles and fullwidth tags', () => {
    const job = (title: string, tags: string[] = []): RawJob => ({ source: 's', id: 1, company: 'c', title, description: '', location: null, remote: 'unknown', employment: '', postedAt: null, url: null, tags });
    expect(isRelevant(job('\u{1d5dd}\u{1d5ee}\u{1d603}\u{1d5ee} Engineer'), { target_roles: [] })).toBe(true);
    expect(isRelevant(job('Platform', ['\uff33\uff50\uff52\uff49\uff4e\uff47']), { target_roles: [] })).toBe(true);
  });
});
