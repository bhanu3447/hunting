import { COMPONENT_KEYS } from './match';
import type { Preferences } from './types';

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

/** SmartRecruiters API filters allowed after `?` in a board, e.g. `BoschGroup?country=in&q=java`
 * (same list and rules as job_sources/smartrecruiters.py `parse_board`). */
export const SR_BOARD_FILTERS = ['q', 'country', 'region', 'city', 'locationType'] as const;
const SR_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SR_VALUE_RE = /^[A-Za-z0-9 .+#-]{1,60}$/;

/** `<companyId>[?key=value&...]` -> company id + API filters, or null when invalid. */
export function parseSmartRecruitersBoard(board: string): { company: string; filters: Record<string, string> } | null {
  const text = board.trim();
  const at = text.indexOf('?');
  const company = at < 0 ? text : text.slice(0, at);
  if (!SR_ID_RE.test(company)) return null;
  const filters: Record<string, string> = {};
  if (at < 0) return { company, filters };
  for (const pair of text.slice(at + 1).split('&')) {
    const eq = pair.indexOf('=');
    const key = eq < 0 ? pair : pair.slice(0, eq);
    const value = eq < 0 ? '' : pair.slice(eq + 1);
    if (eq < 0 || !(SR_BOARD_FILTERS as readonly string[]).includes(key) || key in filters || !SR_VALUE_RE.test(value)) return null;
    filters[key] = value;
  }
  return { company, filters };
}

export function validatePrefs(p: Preferences): string | null {
  if (!(p.min_experience >= 0 && p.max_experience <= 60)) return 'Experience must be between 0 and 60 years';
  if (p.min_experience > p.max_experience) return 'Min experience cannot exceed max experience';
  if (!Number.isInteger(p.daily_discover_limit) || p.daily_discover_limit < 0 || p.daily_discover_limit > 1000) return 'Daily limit must be 0–1000';
  const hours = p.run_hours_ist ?? [];
  if (hours.length === 0) return 'Pick at least one run hour';
  if (hours.some((h) => !Number.isInteger(h) || h < 0 || h > 23)) return 'Run hours must be whole hours between 0 and 23';
  if (p.salary_min !== null && !(p.salary_min >= 0)) return 'Minimum salary must be a positive number';
  if (p.salary_currency && !/^[A-Z]{3}$/.test(p.salary_currency)) return 'Currency must be a 3-letter code such as INR or USD';
  const boards = [p.greenhouse_boards, p.lever_boards, p.ashby_boards, p.workable_boards];
  const bad = boards.flatMap((b) => b ?? []).find((b) => !SLUG_RE.test(b));
  if (bad) return `Invalid board slug “${bad}” (letters, digits, - _ . only)`;
  const badSr = (p.smartrecruiters_boards ?? []).find((b) => !parseSmartRecruitersBoard(b));
  if (badSr) return `Invalid SmartRecruiters board “${badSr}” (company id, optionally ?${SR_BOARD_FILTERS.join('=…&')}=…)`;
  if (p.weights) {
    if (COMPONENT_KEYS.some((k) => !(p.weights![k] >= 0))) return 'Weights must be zero or positive numbers';
    if (COMPONENT_KEYS.reduce((s, k) => s + p.weights![k], 0) <= 0) return 'At least one weight must be above zero';
  }
  return null;
}
