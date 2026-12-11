// Merges audit_logs and automation_runs into one newest-first timeline.
import { fmtDateTime } from '../lib/format';
import type { AutomationRun } from '../lib/types';
import { humanize } from './labels';
import type { AppNotification, AuditLog } from './types';

export interface TimelineItem {
  key: string;
  at: string;
  actor: 'user' | 'automation';
  title: string;
  detail: string;
}

const runTitle = (r: AutomationRun) => `Discovery run ${r.status} (${r.trigger})`;

export function timeline(audit: AuditLog[], runs: AutomationRun[]): TimelineItem[] {
  const a = audit.map((l) => ({
    key: `a-${l.id}`, at: l.created_at, actor: l.actor, title: humanize(l.action),
    detail: [l.entity && `${l.entity} ${l.entity_id ?? ''}`.trim(), Object.keys(l.details ?? {}).length ? JSON.stringify(l.details) : ''].filter(Boolean).join(' · '),
  }));
  const r = runs.map((x) => ({
    key: `r-${x.id}`, at: x.started_at, actor: 'automation' as const, title: runTitle(x),
    detail: [x.finished_at ? `finished ${fmtDateTime(x.finished_at)}` : 'not finished', x.error ?? ''].filter(Boolean).join(' · '),
  }));
  return [...a, ...r].sort((x, y) => y.at.localeCompare(x.at));
}

export const unreadCount = (ns: AppNotification[]) => ns.filter((n) => !n.read_at).length;

export const prefillCommand = (id: string) => `python -m applications.prefill --application ${id}`;
