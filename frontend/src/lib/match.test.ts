import { describe, expect, it } from 'vitest';
import {
  categoryFor, cleanText, COMPONENT_KEYS, enrich, hasKeyword, jobText, normalizeSkill, parseExperience, scoreJob, titleText, weightedScore,
  type ComponentResult, type ComponentKey,
} from './match';

const PROFILE = { years_experience: 3, skills: ['Java', 'Spring Boot', 'SQL'] };
const PREFS = { target_roles: ['java developer'], work_modes: ['remote'], employment_types: ['full_time'] };

describe('keyword boundaries', () => {
  it('java does not hit javascript', () => {
    expect(hasKeyword('we use javascript', 'java')).toBe(false);
    expect(hasKeyword('we use java, and js', 'java')).toBe(true);
  });
  it('ts does not hit tests / its', () => {
    expect(hasKeyword('write tests for its features', 'ts')).toBe(false);
    expect(hasKeyword('react + ts', 'ts')).toBe(true);
  });
  it('+ and # count as word characters', () => {
    expect(hasKeyword('c++ developer', 'c')).toBe(false);
    expect(hasKeyword('c# developer', 'c')).toBe(false);
  });
  it('escapes special characters in aliases', () => {
    expect(hasKeyword('ci/cd pipelines', 'ci/cd')).toBe(true);
    expect(hasKeyword('remotexcom', 'remote.com')).toBe(false);
    expect(hasKeyword('100% remote', '100% remote')).toBe(true);
  });
});

describe('text', () => {
  it('strips html, decodes the 6 entities, lowercases, collapses whitespace', () => {
    expect(cleanText('<p>Java&nbsp;&amp;  <b>Go</b></p>\n\n')).toBe('java & go');
    expect(cleanText('a &#169; b')).toBe('a &#169; b');
  });
  it('joins title, description, tags and required skills', () => {
    expect(jobText({ title: 'Dev', description: 'X', tags: ['a', 'b'], required_skills: ['Kafka'] })).toBe('dev x a b kafka');
  });
  it('NFKC-folds math-bold/italic and fullwidth text like engine.py (test_job_text_nfkc_folds_math_bold_and_fullwidth)', () => {
    const boldJava = '\u{1d5dd}\u{1d5ee}\u{1d603}\u{1d5ee}';
    const boldSalary = '\u{1d5e6}\u{1d5ee}\u{1d5f9}\u{1d5ee}\u{1d5ff}\u{1d606}';
    expect(jobText({ title: `${boldJava} Dev`, description: `${boldSalary}: \uff2b\uff41\uff46\uff4b\uff41, \u{1d7f0}+ years` })).toBe('java dev salary: kafka, 4+ years');
    const e = enrich({ title: 'Dev', description: `${boldJava}. \u{1d7ef}-\u{1d7f1} yrs. \u{1d5e5}emote` });
    expect([e.min_experience, e.max_experience, e.remote_status]).toEqual([3, 5, 'remote']);
    expect(titleText({ title: `Senior ${boldJava} Developer` })).toBe('senior java developer');
    const r = scoreJob({ title: `${boldJava} Developer`, description: 'Remote.' }, { skills: ['Java'] }, { target_roles: ['Java Developer'], work_modes: ['remote'], employment_types: ['full_time'] });
    expect(r.breakdown.components.role.score).toBe(100);
    expect(r.breakdown.matched_skills).toEqual(['java']);
  });
});

describe('experience regex', () => {
  it.each([
    ['3-5 years', 3, 5],
    ['2+ years', 2, null],
    ['2 to 4 yrs', 2, 4],
    ['1.5 – 3 year', 1.5, 3],
    ['5 plus years', 5, null],
  ])('%s', (t, min, max) => expect(parseExperience(t)).toEqual({ min, max }));
  it('no match', () => expect(parseExperience('lots of experience')).toBeNull());
});

describe('enrich', () => {
  it('onsite beats hybrid beats remote', () => {
    expect(enrich({ title: 'x', description: 'remote or hybrid or onsite' }).remote_status).toBe('onsite');
    expect(enrich({ title: 'x', description: 'remote or hybrid' }).remote_status).toBe('hybrid');
  });
  it('does not overwrite known source fields', () => {
    const e = enrich({ title: 'x', description: 'remote, us only, 2-3 years', remote_status: 'onsite', min_experience: 1 });
    expect(e.remote_status).toBe('onsite');
    expect(e.india_eligibility).toBe('ineligible');
    expect(e.min_experience).toBe(1);
    expect(e.max_experience).toBe(3);
  });
});

describe('skills', () => {
  it('normalizes aliases and canonical keys', () => {
    expect(normalizeSkill(' SpringBoot ')).toBe('spring boot');
    expect(normalizeSkill('Go')).toBe('go');
    expect(normalizeSkill('Elixir')).toBe('elixir');
  });
  it('matched / missing are sorted; javascript job does not count java', () => {
    const r = scoreJob({ title: 'JavaScript Developer', description: 'javascript and sql' }, PROFILE, PREFS);
    expect(r.breakdown.matched_skills).toEqual(['sql']);
    expect(r.breakdown.missing_skills).toEqual(['javascript']);
  });
});

describe('scoring', () => {
  const comps = (scores: Partial<Record<ComponentKey, number>>) =>
    Object.fromEntries(COMPONENT_KEYS.map((k) => [k, { score: scores[k] ?? 0, status: 'match', detail: '' } satisfies ComponentResult])) as Record<ComponentKey, ComponentResult>;

  it('rounds half up (floor(x + 0.5))', () => {
    expect(weightedScore(comps({ experience: 100, role: 30 }), { experience: 1, role: 1 })).toBe(65);
    expect(weightedScore(comps({ experience: 50, role: 30 }), { experience: 1, role: 1 })).toBe(40);
    expect(weightedScore(comps({ experience: 85, role: 0 }), { experience: 1, role: 1 })).toBe(43); // 42.5 -> 43
    expect(weightedScore(comps({ experience: 84.9, role: 0 }), { experience: 1, role: 1 })).toBe(42); // 42.45 -> 42
  });
  it('zero total weight scores 0', () => {
    expect(weightedScore(comps({ skills: 100 }), { skills: 0 })).toBe(0);
  });
  it('category boundaries', () => {
    expect(categoryFor(85)).toBe('excellent');
    expect(categoryFor(84)).toBe('good');
    expect(categoryFor(70)).toBe('good');
    expect(categoryFor(69)).toBe('partial');
    expect(categoryFor(50)).toBe('partial');
    expect(categoryFor(49)).toBe('low');
  });
  it('unknown is not negative: nothing known -> unknown statuses, no reasons to avoid from them', () => {
    const r = scoreJob({ title: 'Team Member', description: 'Join us.' }, { skills: [], years_experience: null }, {});
    for (const k of ['skills', 'experience', 'remote', 'employment', 'benefits', 'salary'] as const) {
      expect(r.breakdown.components[k].status).toBe('unknown');
    }
    expect(r.breakdown.reasons_avoid).toEqual(['Title does not match your target roles']);
    expect(r.breakdown.flags).toEqual([]);
    expect(r.ineligible).toBe(false);
  });
  it('flags: ineligible vs warning-only', () => {
    const r = scoreJob({ title: 'Java Developer', description: 'Remote 1099 contractor. Immediate joiners. 8+ years.' }, PROFILE, PREFS);
    expect(r.breakdown.flags).toEqual(['contractor', 'experience_gap', 'short_notice']);
    expect(r.ineligible).toBe(true); // experience_gap is ineligible; contractor/short_notice alone are not
    const r2 = scoreJob({ title: 'Java Developer', description: 'Remote. Immediate joiners. 3 years.' }, PROFILE, PREFS);
    expect(r2.breakdown.flags).toEqual(['short_notice']);
    expect(r2.ineligible).toBe(false);
  });
});

describe('role rule (role_mismatch_keywords + seniority_keywords, KB §4)', () => {
  const prefs = { target_roles: ['Java Developer', 'Software Engineer', 'Backend Engineer', 'Spring Boot Developer'] };
  const prof = { years_experience: 3.5, skills: ['Java', 'Spring Boot', 'Kafka'] };
  it.each([
    ['Manager, Software Engineering', 'manager'],
    ['Senior Data Engineer', 'data engineer'],
    ['QA Automation Engineer', 'qa'],
    ['Senior Android Software Engineer', 'android'],
    ['Java Developer', null],
    ['Software Engineer (Java)', null],
    ['Spring Boot Developer', null],
    ['Software Engineer, Data Platform', null],
    ['Frontend Software Engineer', 'frontend software engineer'],
    ['UI Software Engineer', 'ui software engineer'],
    ['Senior Software Engineer - Frontend', 'frontend'],
  ])('%s', (title, kw) => {
    const r = scoreJob({ title, description: 'Remote. Java, Spring Boot, Kafka. Full-time.' }, prof, prefs);
    expect(r.breakdown.flags.includes('role_mismatch')).toBe(kw !== null);
    expect(r.breakdown.components.role.score).toBe(kw ? 0 : 100);
    if (kw) {
      expect(r.score).toBeLessThanOrEqual(49);
      expect(r.category).toBe('low');
      expect(r.ineligible).toBe(false);
      expect(r.breakdown.reasons_avoid).toContain(`Title is a "${kw}" role, not one of your target roles`);
    }
  });
  it.each(['Backend/Frontend Engineer', 'Full Stack (Java + React)', 'Full-Stack Frontend Developer', 'Java Backend + Frontend Developer'])(
    'role_mismatch_unless: %s is a mixed role, not frontend-only', (title) => {
      const r = scoreJob({ title }, prof, prefs);
      expect(r.breakdown.flags).not.toContain('role_mismatch');
      expect(r.breakdown.components.role.score).toBeGreaterThan(0);
      expect(scoreJob({ title: `Engineering Manager, ${title}` }, prof, prefs).breakdown.flags).toContain('role_mismatch');
    },
  );
  it('seniority: only when years are known and below the threshold', () => {
    const job = { title: 'Staff Software Engineer' };
    expect(scoreJob(job, { years_experience: 3.5 }, prefs).breakdown.components.role.score).toBe(20);
    expect(scoreJob(job, { years_experience: 7 }, prefs).breakdown.components.role.score).toBe(100);
    const unknown = scoreJob(job, { years_experience: null }, prefs);
    expect(unknown.breakdown.components.role.score).toBe(100);
    expect(unknown.breakdown.flags).toEqual([]);
  });
});
