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
