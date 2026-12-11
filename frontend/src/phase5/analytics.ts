// Pure aggregations for the Analytics page (real data only — nothing is invented to fill gaps).
import { localDay } from '../lib/format';
import type { Application, ApplicationStatus, JobWithMatch } from '../lib/types';
import { label, OUTCOMES, type Interview } from './types';

export interface Datum {
  label: string;
  value: number;
}

const DAY = 86_400_000;

/** One bucket per local day for the last `days` days (oldest first), counting `dates`. */
export function dailySeries(dates: (string | null | undefined)[], days = 30, now = new Date()): Datum[] {
  const counts = new Map<string, number>();
  for (const d of dates) if (d) counts.set(localDay(d), (counts.get(localDay(d)) ?? 0) + 1);
  return Array.from({ length: days }, (_, i) => {
    const day = localDay(new Date(now.getTime() - (days - 1 - i) * DAY));
    return { label: day.slice(5), value: counts.get(day) ?? 0 };
  });
}

/** Weekly buckets (weeks starting Monday, local time) for the last `weeks` weeks, oldest first. */
export function weeklySeries(dates: (string | null | undefined)[], weeks = 12, now = new Date()): Datum[] {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const starts = Array.from({ length: weeks }, (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - (weeks - 1 - i) * 7));
  const out = starts.map((s) => ({ label: localDay(s).slice(5), value: 0 }));
  for (const d of dates) {
    if (!d) continue;
    const t = new Date(d.length === 10 ? `${d}T00:00:00` : d).getTime();
    for (let i = weeks - 1; i >= 0; i--) {
      if (t >= starts[i].getTime()) {
        if (i < weeks - 1 || t < monday.getTime() + 7 * DAY) out[i].value++;
        break;
      }
    }
  }
  return out;
}

const PRE_APPLY: ApplicationStatus[] = ['discovered', 'shortlisted', 'saved', 'resume_generated', 'awaiting_approval', 'ready_to_apply'];
const INTERVIEW: ApplicationStatus[] = ['screening_scheduled', 'technical_interview', 'managerial_interview', 'hr_interview'];
const OFFER: ApplicationStatus[] = ['offer_received', 'offer_accepted'];

export const isApplied = (a: Application) => !!a.applied_at || !PRE_APPLY.includes(a.status);
const reachedInterview = (a: Application, withInterviews: Set<string>) => withInterviews.has(a.id) || INTERVIEW.includes(a.status) || OFFER.includes(a.status);

/** discovered (jobs) → applied → interview → offer. Rejected/withdrawn apps still count for the stages they reached. */
export function funnel(jobs: JobWithMatch[], apps: Application[], interviews: Interview[]): Datum[] {
  const withInt = new Set(interviews.map((i) => i.application_id));
  return [
    { label: 'Discovered', value: jobs.length },
    { label: 'Applied', value: apps.filter(isApplied).length },
    { label: 'Interview', value: apps.filter((a) => reachedInterview(a, withInt)).length },
    { label: 'Offer', value: apps.filter((a) => OFFER.includes(a.status)).length },
  ];
}

export function countBy<T>(rows: T[], key: (r: T) => string | null | undefined, top = 10): Datum[] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = key(r);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].map(([l, value]) => ({ label: l, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)).slice(0, top);
}

export const jobSources = (jobs: JobWithMatch[]) => countBy(jobs, (j) => j.source);

export function interviewOutcomes(interviews: Interview[]): Datum[] {
  return OUTCOMES.map((o) => ({ label: label(o), value: interviews.filter((i) => i.outcome === o).length })).filter((d) => d.value > 0);
}

/** Top skills across jobs' matched + missing skills (each skill counted once per job). */
export function skillDemand(jobs: JobWithMatch[], top = 10): Datum[] {
  const rows = jobs.flatMap((j) => [...new Set([...(j.match?.breakdown?.matched_skills ?? []), ...(j.match?.breakdown?.missing_skills ?? [])])]);
  return countBy(rows, (s) => s, top);
}

export const total = (d: Datum[]) => d.reduce((s, x) => s + x.value, 0);
