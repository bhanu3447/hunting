import { useState } from 'react';
import { Link } from 'react-router';
import { discoverNow, type DiscoverResult } from '../lib/discover';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { EmptyState, ErrorState, PageHeader, Spinner, StatCard } from '../components/ui';
import { errorMessage } from '../lib/data';
import { fmtDateTime, localDay } from '../lib/format';
import { SPECTRUM, spectrumAt } from '../lib/spectrum';
import { APPLICATION_STATUSES, statusLabel } from '../lib/types';

function FetchSummary({ r, onClose }: { r: DiscoverResult; onClose: () => void }) {
  return (
    <div className="card mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm" role="status">
      <strong>Fetch finished</strong>
      <span>{r.fetched} read</span>
      <span>{r.relevant} relevant</span>
      <span className="text-emerald-300">{r.added} new</span>
      <span>{r.duplicates} already saved</span>
      {Object.entries(r.bySource).map(([k, n]) => (
        <span key={k} className="badge badge-neutral">{k}: {n}</span>
      ))}
      {r.failed.length > 0 && <span className="text-amber-300" title={r.failed.join('\n')}>{r.failed.length} source{r.failed.length === 1 ? '' : 's'} failed (hover)</span>}
      <button className="btn-ghost tap-target ml-auto" onClick={onClose} aria-label="Dismiss">✕</button>
    </div>
  );
}

/** Counts per local day for the last n days (oldest first). */
function lastDays(stamps: string[], n: number): { label: string; value: number }[] {
  const counts = new Map<string, number>();
  for (const t of stamps) counts.set(localDay(t), (counts.get(localDay(t)) ?? 0) + 1);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (n - 1 - i));
    const key = localDay(d);
    return { label: key.slice(5), value: counts.get(key) ?? 0 };
  });
}

function Activity({ days }: { days: { label: string; value: number }[] }) {
  const W = 600, H = 96, max = Math.max(1, ...days.map((d) => d.value));
  const slot = W / days.length;
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} className="h-auto w-full" role="img" aria-label={`Jobs discovered per day, last ${days.length} days; peak ${max}`}>
      <defs>
        <linearGradient id="dash-act" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={W} y2="0">
          {SPECTRUM.map((c, i) => <stop key={c} offset={`${(i / (SPECTRUM.length - 1)) * 100}%`} stopColor={c} />)}
        </linearGradient>
      </defs>
      <line x1="0" x2={W} y1={H} y2={H} stroke="rgba(255,255,255,0.18)" />
      {days.map((d, i) => {
        const h = d.value ? Math.max(4, (d.value / max) * (H - 8)) : 0;
        return (
          <g key={d.label}>
            <title>{`${d.label}: ${d.value} job${d.value === 1 ? '' : 's'}`}</title>
            <rect x={i * slot} y="0" width={slot} height={H} fill="transparent" />
            {h > 0 && <rect x={i * slot + 3} y={H - h} width={slot - 6} height={h} rx="3" fill="url(#dash-act)" />}
            {(i === 0 || i === days.length - 1 || i === 7) && (
              <text x={i * slot + slot / 2} y={H + 14} textAnchor={i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'} fontSize="12" fill="#d4d4dc">{d.label}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function Dashboard() {
  const { api, toast } = useApp();
  const { data, error, loading, reload } = useAsync(async () => {
    const [jobs, apps, run, pending] = await Promise.all([api.listJobs(), api.listApplications(), api.lastRun(), api.hasPendingRequest()]);
    return { jobs, apps, run, pending };
  });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [summary, setSummary] = useState<DiscoverResult | null>(null);

  /** One button: fetch now in the browser, then queue the server run for the sources browsers cannot read. */
  const fetchJobs = async () => {
    setBusy(true);
    setSummary(null);
    try {
      const res = await discoverNow(api, { onProgress: setProgress });
      setSummary(res);
      let queued = false;
      if (!data?.pending) {
        try {
          await api.requestRun();
          queued = true;
        } catch {
          /* a run may already be queued; the browser fetch above is what matters */
        }
      }
      toast(res.added ? `${res.added} new job${res.added === 1 ? '' : 's'} added${queued ? '; server sources queued' : ''}` : `No new jobs found (${res.duplicates} already saved)`, res.added ? 'success' : 'info');
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const header = (
    <PageHeader
      title="Dashboard"
      subtitle="A live overview of your search. Counts come from your data only."
      actions={
        <button className="btn-primary" onClick={fetchJobs} disabled={busy} aria-busy={busy}>
          {busy ? 'Fetching…' : 'Fetch jobs now'}
        </button>
      }
    />
  );
  if (error) return (<>{header}<ErrorState message={error} onRetry={reload} /></>);
  if (!data) return (<>{header}<Spinner /></>);

  const today = localDay(new Date());
  const { jobs, apps, run } = data;
  const days = lastDays(jobs.map((j) => j.discovered_at), 14);
  const byStatus = APPLICATION_STATUSES.map((s) => ({ s, n: apps.filter((a) => a.status === s).length })).filter((x) => x.n > 0);

  return (
    <>
      {header}
      {busy && progress && <p role="status" className="mb-4 text-sm text-slate-400">{progress}</p>}
      {summary && <FetchSummary r={summary} onClose={() => setSummary(null)} />}
      {loading && <p className="sr-only">Refreshing</p>}
      <section aria-label="Job counts" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5 [&>*:last-child:nth-child(odd)]:col-span-2 lg:[&>*:last-child:nth-child(odd)]:col-span-1">
        <StatCard label="Total jobs" value={jobs.length} />
        <StatCard label="New today" value={jobs.filter((j) => localDay(j.discovered_at) === today).length} />
        <StatCard label="Remote" value={jobs.filter((j) => j.remote_status === 'remote').length} />
        <StatCard label="Excellent matches" value={jobs.filter((j) => j.match?.category === 'excellent' && !j.match.ineligible).length} />
        <StatCard label="Saved" value={jobs.filter((j) => j.saved).length} />
      </section>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <section className="card lg:col-span-2" aria-labelledby="apps-h">
          <h2 id="apps-h" className="mb-4 font-semibold">
            Pipeline <span className="text-sm font-normal text-slate-500">({apps.length} application{apps.length === 1 ? '' : 's'})</span>
          </h2>
          {byStatus.length === 0 ? (
            <EmptyState title="No applications tracked yet" action={<Link to="/jobs" className="btn-primary">Browse jobs</Link>}>
              Save a job, then use “Track application” to start your pipeline.
            </EmptyState>
          ) : (
            <>
              <div className="mb-5 flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label="Applications by status">
                {byStatus.map(({ s, n }, i) => (
                  <span key={s} title={`${statusLabel(s)}: ${n}`} style={{ flex: n, background: spectrumAt(i) }} />
                ))}
              </div>
              <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {byStatus.map(({ s, n }, i) => (
                  <li key={s} className="flex items-center gap-2.5 text-sm">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: spectrumAt(i), boxShadow: `0 0 10px ${spectrumAt(i)}` }} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{statusLabel(s)}</span>
                    <span className="font-semibold tabular-nums">{n}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3 className="section-title mb-3 mt-7">Jobs discovered, last 14 days</h3>
          <Activity days={days} />
        </section>
        <section className="card" aria-labelledby="run-h">
          <h2 id="run-h" className="mb-4 font-semibold">
            Last automation run
          </h2>
          {!run ? (
            <EmptyState title="No runs yet">Discovery runs 3× daily via GitHub Actions, or press “Fetch jobs now”.</EmptyState>
          ) : (
            <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-3 text-sm">
              <dt className="text-slate-500">Status</dt>
              <dd><span className={`badge ${run.status === 'success' || run.status === 'completed' ? 'badge-success' : run.status === 'failed' ? 'badge-danger' : 'badge-info'}`}>{run.status}</span></dd>
              <dt className="text-slate-500">Trigger</dt>
              <dd>{run.trigger}</dd>
              <dt className="text-slate-500">Started</dt>
              <dd>{fmtDateTime(run.started_at)}</dd>
              <dt className="text-slate-500">Finished</dt>
              <dd>{fmtDateTime(run.finished_at)}</dd>
              {run.error && (
                <>
                  <dt className="text-slate-500">Error</dt>
                  <dd className="text-rose-300">{run.error}</dd>
                </>
              )}
            </dl>
          )}
        </section>
      </div>
    </>
  );
}
