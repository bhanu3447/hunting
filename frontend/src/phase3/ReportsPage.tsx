import { Badge } from '../components/Badge';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, PageHeader, StatCard } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { fmtDate } from '../lib/format';
import { builderUrl } from '../phase2/paths';
import { humanize } from './labels';
import type { DailyReport } from './types';
import { usePhase3Api } from './util';

const METRICS = ['new_jobs', 'excellent', 'good', 'verified_companies', 'awaiting_approval', 'interviews_upcoming', 'follow_ups_due'] as const;

function ReportDetail({ report }: { report: DailyReport }) {
  const s = report.summary;
  const sources = Object.entries(s.sources ?? {});
  return (
    <section className="card flex min-w-0 flex-col gap-4" aria-label={`Report ${report.day}`}>
      <h2 className="text-lg font-semibold tracking-tight">Summary for {fmtDate(report.day)}</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*:last-child:nth-child(odd)]:col-span-1">
        {METRICS.map((m) => (
          <StatCard key={m} label={humanize(m)} value={typeof s[m] === 'number' ? s[m] : '—'} />
        ))}
      </div>
      {s.top_jobs && s.top_jobs.length > 0 && (
        <div>
          <h3 className="mb-2 text-base font-semibold tracking-tight">Top jobs</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {s.top_jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap justify-between gap-2">
                <span className="min-w-0 break-words">
                  {j.title} — {j.company}
                </span>
                <span className="flex gap-2">
                  <strong>{j.score}</strong>
                  <Link className="text-indigo-600 underline tap-link dark:text-indigo-400" to={builderUrl(j.id)}>
                    Tailor
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {sources.length > 0 && (
        <div>
          <h3 className="mb-2 text-base font-semibold tracking-tight">Sources</h3>
          <ul className="flex flex-wrap gap-2 text-xs">
            {sources.map(([k, v]) => (
              <Badge as="li" key={k} tone="neutral" wrap>
                {k}: {typeof v === 'object' ? JSON.stringify(v) : String(v)}
              </Badge>
            ))}
          </ul>
        </div>
      )}
      {s.ai_usage && Object.keys(s.ai_usage).length > 0 && (
        <div>
          <h3 className="mb-2 text-base font-semibold tracking-tight">AI usage</h3>
          <ul className="flex flex-wrap gap-2 text-xs">
            {Object.entries(s.ai_usage).map(([k, v]) => (
              <Badge as="li" key={k} tone="neutral" wrap>
                {humanize(k)}: {typeof v === 'object' ? JSON.stringify(v) : String(v)}
              </Badge>
            ))}
          </ul>
        </div>
      )}
      {s.errors && s.errors.length > 0 && (
        <div role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <h3 className="text-base font-semibold tracking-tight">Errors</h3>
          <ul className="mt-1 list-disc pl-5">
            {s.errors.map((e, i) => (
              <li key={i} className="break-words">
                {e}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function ReportsPage() {
  const { api } = useApp();
  const api3 = usePhase3Api();
  const state = useAsync(() => api3.listReports(), api.mode);
  const [day, setDay] = useState<string | null>(null);

  if (state.error) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.data) return <Skeleton />;
  const reports = state.data;
  const selected = reports.find((r) => r.day === day) ?? reports[0];

  return (
    <div>
      <PageHeader title="Daily reports" subtitle="One summary per day, written by the scheduled run." actions={api.mode === 'mock' ? <DemoBadge /> : undefined} />
      {reports.length === 0 ? (
        <EmptyState title="No reports yet">The first report appears after a scheduled discovery run.</EmptyState>
      ) : (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          <ul className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible" aria-label="Reports">
            {reports.map((r) => (
              <li key={r.day} className="min-w-[11rem] shrink-0 lg:min-w-0">
                <button
                  className={`card w-full p-3 text-left text-sm ${selected?.day === r.day ? 'border-indigo-500' : ''}`}
                  aria-pressed={selected?.day === r.day}
                  onClick={() => setDay(r.day)}
                >
                  <span className="block font-medium">{fmtDate(r.day)}</span>
                  <span className="mt-0.5 block text-xs text-slate-500">
                    {r.summary.new_jobs ?? 0} new · {r.summary.excellent ?? 0} excellent
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {selected && <ReportDetail report={selected} />}
        </div>
      )}
    </div>
  );
}
