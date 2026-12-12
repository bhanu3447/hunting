import { decodeEntities } from './match';

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** YYYY-MM-DD of a date in local time. */
export function localDay(d: Date | string): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

/** Untrusted job HTML -> plain text for display (rendered as text, never as HTML). */
export function plainText(html: string | null | undefined): string {
  if (!html) return '';
  const withBreaks = html.replace(/<\s*(br|\/p|\/li|\/h\d|\/div)\s*\/?>/gi, '\n').replace(/<\s*li[^>]*>/gi, '\n• ');
  return decodeEntities(withBreaks.replace(/<[^>]*>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

const ACRONYMS = new Set(['sql', 'aws', 'api', 'ci', 'cd', 'ui', 'ux', 'ml', 'ai', 'gcp', 'rest', 'html', 'css', 'ats', 'ctc', 'india']);
const NAMES: Record<string, string> = { weworkremotely: 'We Work Remotely', remoteok: 'Remote OK', remotive: 'Remotive', arbeitnow: 'Arbeitnow', greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', smartrecruiters: 'SmartRecruiters', workable: 'Workable', india: 'India' };

/** Raw enum / source / skill value -> readable label: "full_time" -> "Full time", "weworkremotely" -> "We Work Remotely", "sql" -> "SQL". */
export function displayLabel(raw: string | null | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return '—';
  const known = NAMES[s.toLowerCase()];
  if (known) return known;
  const words = s.replace(/[_]+/g, ' ').split(/\s+/);
  return words
    .map((w, i) => (ACRONYMS.has(w.toLowerCase()) && w.toLowerCase() !== 'india' ? w.toUpperCase() : i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}
