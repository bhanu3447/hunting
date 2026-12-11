import { COMPONENT_KEYS } from './match';
import type { Preferences } from './types';

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/i;

export function validatePrefs(p: Preferences): string | null {
  if (!(p.min_experience >= 0 && p.max_experience <= 60)) return 'Experience must be between 0 and 60 years';
  if (p.min_experience > p.max_experience) return 'Min experience cannot exceed max experience';
  if (!Number.isInteger(p.daily_discover_limit) || p.daily_discover_limit < 0 || p.daily_discover_limit > 1000) return 'Daily limit must be 0–1000';
  const hours = p.run_hours_ist ?? [];
  if (hours.length === 0) return 'Pick at least one run hour';
  if (hours.some((h) => !Number.isInteger(h) || h < 0 || h > 23)) return 'Run hours must be whole hours between 0 and 23';
  if (p.salary_min !== null && !(p.salary_min >= 0)) return 'Minimum salary must be a positive number';
  if (p.salary_currency && !/^[A-Z]{3}$/.test(p.salary_currency)) return 'Currency must be a 3-letter code such as INR or USD';
  const bad = [...p.greenhouse_boards, ...p.lever_boards, ...p.ashby_boards].find((b) => !SLUG_RE.test(b));
  if (bad) return `Invalid board slug “${bad}” (letters, digits, - _ . only)`;
  if (p.weights) {
    if (COMPONENT_KEYS.some((k) => !(p.weights![k] >= 0))) return 'Weights must be zero or positive numbers';
    if (COMPONENT_KEYS.reduce((s, k) => s + p.weights![k], 0) <= 0) return 'At least one weight must be above zero';
  }
  return null;
}
