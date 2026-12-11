import { describe, expect, it } from 'vitest';
import { isRelevant, parseArbeitnow, parseAshby, parseGreenhouse, parseLever } from './discover';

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
