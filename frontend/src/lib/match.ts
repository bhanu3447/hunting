// TS port of KB §4 (matching spec). Python `matching/engine.py` must agree; parity is checked
// against shared/match_vectors.json by match.parity.test.ts. Spec-detail resolutions follow the
// "Parity notes" docstring in matching/engine.py (entities, experience fill, weights order, status cut-offs).
import rulesJson from '../../../shared/match_rules.json';

export type Rules = typeof rulesJson;
export const RULES: Rules = rulesJson;

export type RemoteStatus = 'remote' | 'hybrid' | 'onsite' | 'unknown';
export type IndiaEligibility = 'eligible' | 'ineligible' | 'unknown';
export type ComponentStatus = 'match' | 'partial' | 'mismatch' | 'unknown';
export type ComponentKey = 'skills' | 'experience' | 'remote' | 'role' | 'employment' | 'benefits' | 'salary';
export type CategoryId = 'excellent' | 'good' | 'partial' | 'low';
export type Weights = Record<ComponentKey, number>;

export const COMPONENT_KEYS: ComponentKey[] = ['skills', 'experience', 'remote', 'role', 'employment', 'benefits', 'salary'];
// Source of truth: shared/match_rules.json (`contractor` is ineligible since 2026-12-12).
export const INELIGIBLE_FLAGS: string[] = RULES.ineligible_flags;

export interface MatchJob {
  title: string;
  description?: string | null;
  tags?: string[] | null;
  required_skills?: string[] | null;
  remote_status?: string | null;
  india_eligibility?: string | null;
  employment_type?: string | null;
  payroll_type?: string | null;
  min_experience?: number | null;
  max_experience?: number | null;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
}

export interface MatchProfile {
  years_experience?: number | null;
  skills?: string[] | null;
}

export interface MatchPrefs {
  target_roles?: string[] | null;
  work_modes?: string[] | null;
  employment_types?: string[] | null;
  salary_min?: number | null;
  salary_currency?: string | null;
  excluded_keywords?: string[] | null;
  weights?: Partial<Weights> | null;
}

export interface Enriched {
  remote_status: string;
  india_eligibility: string;
  employment_type: string;
  payroll_type: string;
  min_experience: number | null;
  max_experience: number | null;
}

export interface ComponentResult {
  score: number;
  status: ComponentStatus;
  detail: string;
}

export interface Breakdown {
  components: Record<ComponentKey, ComponentResult>;
  matched_skills: string[];
  missing_skills: string[];
  flags: string[];
  reasons_apply: string[];
  reasons_avoid: string[];
  next_action: string;
}

export interface MatchResult {
  enriched: Enriched;
  score: number;
  category: CategoryId;
  ineligible: boolean;
  breakdown: Breakdown;
}

// ---------- text helpers ----------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    const lower = e.toLowerCase();
    if (lower.startsWith('#x')) return safeChar(parseInt(lower.slice(2), 16), m);
    if (lower.startsWith('#')) return safeChar(parseInt(lower.slice(1), 10), m);
    return ENTITIES[lower] ?? m;
  });
}

function safeChar(code: number, fallback: string): string {
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback;
}

const MATCH_ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

/** Matching text: NFKC first (math-bold "𝗝𝗮𝘃𝗮" -> "Java", engine.py `clean_text`), tags -> " ", only the 6 entities of
 * engine.py decoded, lowercased, whitespace collapsed. */
export function cleanText(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => MATCH_ENTITIES[m])
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** T = lowercase(NFKC(title \n description \n tags \n required_skills)), HTML stripped, whitespace collapsed. */
export function jobText(job: MatchJob): string {
  return cleanText(
    [job.title ?? '', job.description ?? '', (job.tags ?? []).join(' '), (job.required_skills ?? []).join(' ')].join('\n'),
  );
}

/** Lowercase title for the role rules: NFKC + lowercase (engine.py `title_text`). */
export function titleText(job: MatchJob): string {
  return (job.title ?? '').normalize('NFKC').toLowerCase();
}

const reCache = new Map<string, RegExp>();
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

/** Alias hit with boundaries: not preceded/followed by [a-z0-9+#]. */
export function hasKeyword(text: string, alias: string): boolean {
  const a = alias.toLowerCase().trim();
  if (!a) return false;
  let re = reCache.get(a);
  if (!re) {
    re = new RegExp(`(?<![a-z0-9+#])${escapeRe(a)}(?![a-z0-9+#])`);
    reCache.set(a, re);
  }
  return re.test(text);
}

export function anyKeyword(text: string, aliases: readonly string[]): boolean {
  return aliases.some((a) => hasKeyword(text, a));
}

const EXP_RE = /([0-9]+(?:\.[0-9]+)?)\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*([0-9]+(?:\.[0-9]+)?))?\s*(?:years|yrs|year)/;

export function parseExperience(text: string): { min: number; max: number | null } | null {
  const m = EXP_RE.exec(text);
  if (!m) return null;
  return { min: parseFloat(m[1]), max: m[2] !== undefined ? parseFloat(m[2]) : null };
}

function isUnknown(v: string | null | undefined): boolean {
  return v === null || v === undefined || v === '' || v === 'unknown';
}

// ---------- skills ----------

let aliasMapCache: { rules: Rules; map: Map<string, string> } | null = null;
function aliasMap(rules: Rules): Map<string, string> {
  if (aliasMapCache?.rules === rules) return aliasMapCache.map;
  const map = new Map<string, string>();
  const put = (k: string, canon: string) => void (map.has(k) || map.set(k, canon));
  for (const [canon, aliases] of Object.entries(rules.skills)) {
    put(canon.toLowerCase(), canon);
    for (const a of aliases) put(a.toLowerCase(), canon);
  }
  aliasMapCache = { rules, map };
  return map;
}

/** canonical key or alias → canonical, else lowercase trimmed. */
export function normalizeSkill(s: string, rules: Rules = RULES): string {
  const k = s.toLowerCase().trim();
  return aliasMap(rules).get(k) ?? k;
}

function normalizeSkills(list: string[] | null | undefined, rules: Rules): Set<string> {
  const out = new Set<string>();
  for (const s of list ?? []) {
    const n = normalizeSkill(s, rules);
    if (n) out.add(n);
  }
  return out;
}

/** C = normalized candidate skills plus one level of rules.implies (e.g. spring boot -> spring). */
export function candidateSkills(skills: string[] | null | undefined, rules: Rules = RULES): Set<string> {
  const c = normalizeSkills(skills, rules);
  const implies = ((rules as { implies?: Record<string, string[]> }).implies ?? {}) as Record<string, string[]>;
  for (const s of [...c]) for (const imp of implies[s] ?? []) c.add(imp);
  return c;
}

export function jobSkills(job: MatchJob, text: string, rules: Rules = RULES): Set<string> {
  const j = normalizeSkills(job.required_skills, rules);
  for (const [canon, aliases] of Object.entries(rules.skills)) if (anyKeyword(text, aliases)) j.add(canon);
  return j;
}

// ---------- enrich ----------

export function enrich(job: MatchJob, rules: Rules = RULES, text = jobText(job)): Enriched {
  const e: Enriched = {
    remote_status: job.remote_status ?? 'unknown',
    india_eligibility: job.india_eligibility ?? 'unknown',
    employment_type: job.employment_type ?? 'unknown',
    payroll_type: job.payroll_type ?? 'unknown',
    min_experience: job.min_experience ?? null,
    max_experience: job.max_experience ?? null,
  };
  if (isUnknown(e.remote_status)) e.remote_status = detectRemote(text, rules);
  if (isUnknown(e.india_eligibility)) e.india_eligibility = detectIndia(text, rules);
  if (isUnknown(e.employment_type)) e.employment_type = detectEmployment(text, rules);
  if (isUnknown(e.payroll_type)) e.payroll_type = detectPayroll(text, rules);
  if (e.min_experience === null || e.max_experience === null) {
    const exp = parseExperience(text);
    if (exp) {
      if (e.min_experience === null) e.min_experience = exp.min;
      if (e.max_experience === null && exp.max !== null) e.max_experience = exp.max;
    }
  }
  return e;
}

function detectRemote(t: string, r: Rules): string {
  if (anyKeyword(t, r.onsite_keywords)) return 'onsite';
  if (anyKeyword(t, r.hybrid_keywords)) return 'hybrid';
  if (anyKeyword(t, r.remote_keywords)) return 'remote';
  return 'unknown';
}

function detectIndia(t: string, r: Rules): string {
  if (anyKeyword(t, r.india_ineligible_keywords)) return 'ineligible';
  if (anyKeyword(t, r.india_eligible_keywords)) return 'eligible';
  return 'unknown';
}

function detectEmployment(t: string, r: Rules): string {
  for (const [key, aliases] of Object.entries(r.employment_keywords)) if (anyKeyword(t, aliases)) return key;
  return 'unknown';
}

function detectPayroll(t: string, r: Rules): string {
  if (anyKeyword(t, r.contractor_keywords)) return 'contractor';
  if (anyKeyword(t, r.eor_keywords)) return 'eor';
  if (anyKeyword(t, r.india_entity_keywords)) return 'india_entity';
  return 'unknown';
}

// ---------- components ----------

function statusOf(score: number): ComponentStatus {
  if (score >= 80) return 'match';
  if (score >= 40) return 'partial';
  return 'mismatch';
}

function comp(score: number, detail: string, status: ComponentStatus = statusOf(score)): ComponentResult {
  return { score, status, detail };
}

function lowerList(xs: string[] | null | undefined): string[] {
  return (xs ?? []).map((x) => x.toLowerCase().trim()).filter(Boolean);
}

interface Ctx {
  job: MatchJob;
  e: Enriched;
  text: string;
  profile: MatchProfile;
  prefs: MatchPrefs;
  rules: Rules;
  J: Set<string>;
  C: Set<string>;
  matched: string[];
}

function skillsComp(c: Ctx): ComponentResult {
  if (c.J.size === 0) return comp(50, 'No recognizable skills in the posting', 'unknown');
  const s = (100 * c.matched.length) / c.J.size;
  return comp(s, `${c.matched.length} of ${c.J.size} job skills match your profile`);
}

function experienceComp(c: Ctx): ComponentResult {
  const cand = c.profile.years_experience ?? null;
  const { min_experience: min, max_experience: max } = c.e;
  if (cand === null) return comp(50, 'Your years of experience are not set', 'unknown');
  if (min === null) return comp(50, 'Required experience not stated', 'unknown');
  const range = `${min}${max === null ? '+' : `-${max}`} years`;
  if (cand < min) return comp(Math.max(0, 100 - 25 * (min - cand)), `Asks ${range}; you have ${cand}`);
  if (max === null || cand <= max + 1) return comp(100, `Asks ${range}; you have ${cand}`);
  return comp(70, `Asks ${range}; you have ${cand} (overqualified)`);
}

function remoteComp(c: Ctx): ComponentResult {
  if (c.e.india_eligibility === 'ineligible') return comp(0, 'Not open to candidates in India');
  const m = c.e.remote_status;
  if (m === 'unknown') return comp(50, 'Work mode not stated', 'unknown');
  const M = m.charAt(0).toUpperCase() + m.slice(1);
  if ((c.prefs.work_modes ?? []).includes(m)) {
    return c.e.india_eligibility === 'eligible' ? comp(100, `${M} and open to India`) : comp(80, `${M}; India eligibility not stated`);
  }
  return comp(20, `${M} is not one of your work modes`);
}

/** First rules[key] keyword hit in the lowercase title that no target role contains (engine.py `_role_mismatch`). */
export function roleMismatch(title: string, prefs: MatchPrefs, rules: Rules, key: 'role_mismatch_keywords' | 'seniority_keywords'): string | null {
  const targets = lowerList(prefs.target_roles);
  const skip = key === 'role_mismatch_keywords' ? unlessSkipped(title, rules) : new Set<string>();
  return rules[key].find((k) => !skip.has(k) && hasKeyword(title, k) && !targets.some((r) => hasKeyword(r, k))) ?? null;
}

/** role_mismatch_unless groups: their keywords do not count when the title also hits a group `unless` keyword
 *  ("Backend/Frontend Engineer" is not frontend-only; engine.py `_unless_skipped`). */
function unlessSkipped(title: string, rules: Rules): Set<string> {
  const groups = rules.role_mismatch_unless ?? [];
  return new Set(groups.filter((g) => anyKeyword(title, g.unless)).flatMap((g) => g.keywords));
}

function roleComp(c: Ctx): ComponentResult {
  const title = titleText(c.job);
  const off = roleMismatch(title, c.prefs, c.rules, 'role_mismatch_keywords');
  if (off) return comp(0, `Title is a "${off}" role, not one of your target roles`);
  const cand = c.profile.years_experience ?? null;
  const senior = roleMismatch(title, c.prefs, c.rules, 'seniority_keywords');
  const need = c.rules.seniority_min_years;
  if (senior && cand !== null && cand < need) {
    return comp(20, `"${senior.charAt(0).toUpperCase() + senior.slice(1)}" title usually needs ${need}+ years; you have ${cand}`);
  }
  if (lowerList(c.prefs.target_roles).some((r) => title.includes(r))) return comp(100, 'Title matches a target role');
  if (anyKeyword(title, c.rules.role_words) && c.matched.length > 0) return comp(60, 'Developer/engineer role with overlapping skills');
  return comp(30, 'Title does not match your target roles');
}

function employmentComp(c: Ctx): ComponentResult {
  const { employment_type: emp, payroll_type: pay } = c.e;
  if (pay === 'contractor' || c.rules.bad_employment.includes(emp)) return comp(0, 'Contractor / internship / freelance engagement');
  if ((c.prefs.employment_types ?? []).includes(emp)) return comp(100, `Employment type ${emp} matches`);
  if (emp === 'unknown') {
    return pay === 'eor' || pay === 'india_entity'
      ? comp(70, `Employment type not stated; payroll via ${pay}`, 'unknown')
      : comp(50, 'Employment type not stated', 'unknown');
  }
  return comp(40, `Employment type ${emp} is not one you prefer`);
}

function benefitsComp(c: Ctx): ComponentResult {
  const hits = Object.entries(c.rules.benefit_keywords)
    .filter(([, aliases]) => anyKeyword(c.text, aliases))
    .map(([k]) => k);
  if (hits.length === 0) return comp(50, 'No benefits mentioned', 'unknown');
  return comp(Math.min(100, 60 + 10 * hits.length), `Mentions ${hits.join(', ')}`);
}

function salaryComp(c: Ctx): ComponentResult {
  const want = c.prefs.salary_min ?? null;
  const { salary_min: jmin, salary_max: jmax } = c.job;
  const pc = c.prefs.salary_currency;
  const jc = c.job.salary_currency;
  const noJob = (jmax ?? null) === null && (jmin ?? null) === null;
  if (want === null || noJob || (jc && pc && jc.toUpperCase() !== pc.toUpperCase())) {
    return comp(50, 'Salary not comparable (missing or different currency)', 'unknown');
  }
  const top = (jmax ?? jmin) as number;
  return top >= want ? comp(100, 'Salary range reaches your minimum') : comp(30, 'Salary range is below your minimum');
}

const COMPONENT_FNS: Record<ComponentKey, (c: Ctx) => ComponentResult> = {
  skills: skillsComp,
  experience: experienceComp,
  remote: remoteComp,
  role: roleComp,
  employment: employmentComp,
  benefits: benefitsComp,
  salary: salaryComp,
};

// ---------- score / flags ----------

export function effectiveWeights(prefs: MatchPrefs, rules: Rules = RULES): Partial<Weights> {
  const w = prefs.weights;
  return w && typeof w === 'object' && Object.keys(w).length > 0 ? w : rules.weights;
}

/** floor(Σ w·s / Σ w + 0.5), summed in rules.weights key order; a missing custom weight counts as 0. */
export function weightedScore(components: Record<ComponentKey, ComponentResult>, weights: Partial<Weights>, rules: Rules = RULES): number {
  let num = 0;
  let den = 0;
  for (const k of Object.keys(rules.weights) as ComponentKey[]) {
    const w = Number(weights[k] ?? 0) || 0;
    den += w;
    num += w * components[k].score;
  }
  return den > 0 ? Math.floor(num / den + 0.5) : 0;
}

export function categoryFor(score: number, rules: Rules = RULES): CategoryId {
  return (rules.categories.find((c) => score >= c.min)?.id ?? 'low') as CategoryId;
}

export function categoryLabel(id: string, rules: Rules = RULES): string {
  return rules.categories.find((c) => c.id === id)?.label ?? id;
}

function computeFlags(c: Ctx): string[] {
  const flags: string[] = [];
  const cand = c.profile.years_experience ?? null;
  if (c.e.india_eligibility === 'ineligible') flags.push('india_ineligible');
  if (anyKeyword(c.text, lowerList(c.prefs.excluded_keywords))) flags.push('excluded_keyword');
  if (c.rules.bad_employment.includes(c.e.employment_type)) flags.push('bad_employment');
  if (cand !== null && c.e.min_experience !== null && c.e.min_experience >= cand + 3) flags.push('experience_gap');
  if (anyKeyword(c.text, c.rules.short_notice_patterns)) flags.push('short_notice');
  if (anyKeyword(c.text, c.rules.scam_keywords)) flags.push('scam_signal');
  if (c.e.payroll_type === 'contractor') flags.push('contractor');
  if (roleMismatch(titleText(c.job), c.prefs, c.rules, 'role_mismatch_keywords')) flags.push('role_mismatch');
  return flags.sort();
}

export const FLAG_LABELS: Record<string, string> = {
  india_ineligible: 'Not open to candidates based in India',
  excluded_keyword: 'Contains one of your excluded keywords',
  bad_employment: 'Internship / freelance engagement',
  experience_gap: 'Requires 3+ more years than you have',
  short_notice: 'Asks for immediate / short-notice joiners',
  scam_signal: 'Mentions fees or deposits (possible scam)',
  contractor: 'Contractor engagement (no employee benefits)',
  role_mismatch: 'Not a developer role you target (score capped at Low)',
};

function reasons(c: Ctx, components: Record<ComponentKey, ComponentResult>, flags: string[]) {
  const apply = c.matched.length ? [`Skills you have: ${c.matched.join(', ')}`] : [];
  for (const k of COMPONENT_KEYS) if (k !== 'skills' && components[k].status === 'match') apply.push(components[k].detail);
  const avoid = flags.map((f) => FLAG_LABELS[f] ?? f);
  // unknown never counts as negative: only 'mismatch' components become reasons to avoid
  for (const k of COMPONENT_KEYS) {
    const r = components[k];
    if (r.status === 'mismatch' && !avoid.includes(r.detail)) avoid.push(r.detail);
  }
  return { apply, avoid };
}

function nextAction(score: number, ineligible: boolean, flags: string[]): string {
  if (ineligible) return 'Skip: ' + FLAG_LABELS[flags.find((f) => INELIGIBLE_FLAGS.includes(f))!];
  const note = flags.includes('short_notice') ? ' Confirm the notice-period requirement first.' : '';
  if (score >= 85) return 'Apply now: tailor your resume to the matched skills.' + note;
  if (score >= 70) return 'Shortlist: review the missing skills, then apply.' + note;
  if (score >= 50) return 'Review the details (unknowns) before deciding.' + note;
  return 'Low priority: apply only if the company interests you.' + note;
}

export function scoreJob(job: MatchJob, profile: MatchProfile, prefs: MatchPrefs, rules: Rules = RULES): MatchResult {
  const text = jobText(job);
  const e = enrich(job, rules, text);
  const J = jobSkills(job, text, rules);
  const C = candidateSkills(profile.skills, rules);
  const matched = [...J].filter((s) => C.has(s)).sort();
  const missing = [...J].filter((s) => !C.has(s)).sort();
  const ctx: Ctx = { job, e, text, profile, prefs, rules, J, C, matched };
  const components = Object.fromEntries(COMPONENT_KEYS.map((k) => [k, COMPONENT_FNS[k](ctx)])) as Record<ComponentKey, ComponentResult>;
  const flags = computeFlags(ctx);
  const raw = weightedScore(components, effectiveWeights(prefs, rules), rules);
  // e.g. "Manager, Software Engineering": never above Low, whatever the skills (engine.py match())
  const score = flags.includes('role_mismatch') ? Math.min(raw, rules.role_mismatch_max_score) : raw;
  const ineligible = flags.some((f) => INELIGIBLE_FLAGS.includes(f));
  const r = reasons(ctx, components, flags);
  return {
    enriched: e,
    score,
    category: categoryFor(score, rules),
    ineligible,
    breakdown: {
      components,
      matched_skills: matched,
      missing_skills: missing,
      flags,
      reasons_apply: r.apply,
      reasons_avoid: r.avoid,
      next_action: nextAction(score, ineligible, flags),
    },
  };
}
