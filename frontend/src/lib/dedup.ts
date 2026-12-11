// dedup_key = sha256 hex of normCompany(company)|norm(title)|norm(location).
// MUST match Python job_sources/normalize.py so manual imports dedup against discovered jobs.
const LEGAL_SUFFIXES = new Set(['inc', 'ltd', 'llc', 'gmbh', 'pvt', 'private', 'limited', 'corp', 'corporation', 'co', 'plc', 'ag', 'bv', 'sa', 'llp']);

/** NFKC, lowercase, every run of non-letter/non-digit chars (incl. "_") -> one space, trimmed. */
export function norm(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** norm() then drop trailing legal suffixes while more than one token remains. */
export function normCompany(s: string | null | undefined): string {
  const tokens = norm(s).split(' ').filter(Boolean);
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(' ');
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function dedupKey(company: string | null | undefined, title: string | null | undefined, location?: string | null): Promise<string> {
  return sha256Hex(`${normCompany(company)}|${norm(title)}|${norm(location)}`);
}

export interface ExistingMatch {
  kind: 'job' | 'application';
  title: string;
  company: string;
}

/** Same company+title after normalisation (location ignored) already in jobs or applications, else null. */
export function findExistingCompanyTitle(
  company: string,
  title: string,
  jobs: { title: string; company_name: string }[],
  apps: { job_title: string; company_name: string }[],
): ExistingMatch | null {
  const c = normCompany(company);
  const t = norm(title);
  if (!c || !t) return null;
  const job = jobs.find((j) => normCompany(j.company_name) === c && norm(j.title) === t);
  if (job) return { kind: 'job', title: job.title, company: job.company_name };
  const app = apps.find((a) => normCompany(a.company_name) === c && norm(a.job_title) === t);
  return app ? { kind: 'application', title: app.job_title, company: app.company_name } : null;
}
