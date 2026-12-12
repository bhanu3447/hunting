// Pure helpers for the AI usage & quota page (meters, overall status, reset hints).
import type { BadgeTone } from '../lib/badge';
import { quotaState, type UsageDay } from './api';
import type { AiSettings, GenerationRequest, UsageSummary } from './types';

export type MeterLevel = 'ok' | 'high' | 'full' | 'off';

export interface Meter {
  used: number;
  limit: number;
  pct: number;
  remaining: number;
  level: MeterLevel;
}

/** Usage vs limit. A limit of 0 means AI is effectively off for that window. 80% and up is "high". */
export function meter(used: number, limit: number): Meter {
  const u = Math.max(0, used);
  if (limit <= 0) return { used: u, limit: 0, pct: 100, remaining: 0, level: 'off' };
  const pct = Math.min(100, Math.round((100 * u) / limit));
  const level: MeterLevel = u >= limit ? 'full' : pct >= 80 ? 'high' : 'ok';
  return { used: u, limit, pct, remaining: Math.max(0, limit - u), level };
}

export interface QuotaStatus {
  tone: BadgeTone;
  label: string;
  /** Why AI is paused (null when it is running). */
  reason: string | null;
  paused: boolean;
}

export function quotaStatus(s: AiSettings, u: UsageSummary, requests: GenerationRequest[], now = Date.now()): QuotaStatus {
  const reason = quotaState(s, u, requests, now);
  if (!s.ai_enabled) return { tone: 'neutral', label: 'AI off', reason, paused: true };
  if (reason) return { tone: 'danger', label: 'Paused', reason, paused: true };
  const near = [meter(u.today.requests, s.ai_daily_request_limit), meter(u.month.requests, s.ai_monthly_request_limit)].some((m) => m.level === 'high');
  return near ? { tone: 'warn', label: 'Near limit', reason: null, paused: false } : { tone: 'success', label: 'Active', reason: null, paused: false };
}

/** Human reset hints for the daily and monthly windows (local time, like the usage day). */
export function resetHints(now = new Date()): { day: string; month: string } {
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return { day: 'Resets at midnight', month: `Resets on 1 ${next.toLocaleString('en-GB', { month: 'short' })}` };
}

/** Nothing to show yet: no AI requests this month, none in the history and nothing queued. */
export function noUsageYet(u: UsageSummary, history: UsageDay[], requests: GenerationRequest[]): boolean {
  return u.month.requests === 0 && u.today.requests === 0 && history.every((d) => d.requests === 0) && requests.length === 0;
}
