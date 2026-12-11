import { useState } from 'react';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { EmptyState, ErrorState, PageHeader, Spinner, StatCard } from '../components/ui';
import { errorMessage } from '../lib/data';
import { fmtDateTime, localDay } from '../lib/format';
import { APPLICATION_STATUSES, statusLabel } from '../lib/types';

export function Dashboard() {
  const { api, toast } = useApp();
  const { data, error, loading, reload } = useAsync(async () => {
    const [jobs, apps, run, pending] = await Promise.all([api.listJobs(), api.listApplications(), api.lastRun(), api.hasPendingRequest()]);
    return { jobs, apps, run, pending };
  });
  const [busy, setBusy] = useState(false);

  const requestRun = async () => {
    setBusy(true);
    try {
      await api.requestRun();
      toast('Discovery queued — the scheduled workflow will pick it up shortly', 'success');
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <PageHeader
      title="Dashboard"
      subtitle="Counts come from your data only."
      actions={
        <button className="btn-primary" onClick={requestRun} disabled={busy || data?.pending}>
          {data?.pending ? 'Discovery queued' : 'Run discovery now'}
        </button>
      }
    />
  );
  if (error) return (<>{header}<ErrorState message={error} onRetry={reload} /></>);
  if (!data) return (<>{header}<Spinner /></>);

  const today = localDay(new Date());
  const { jobs, apps, run } = data;
  const byStatus = APPLICATION_STATUSES.map((s) => ({ s, n: apps.filter((a) => a.status === s).length })).filter((x) => x.n > 0);

  return (
    <>
      {header}
      {loading && <p className="sr-only">Refreshing</p>}
      <section aria-label="Job counts" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Total jobs" value={jobs.length} />
        <StatCard label="New today" value={jobs.filter((j) => localDay(j.discovered_at) === today).length} />
        <StatCard label="Remote" value={jobs.filter((j) => j.remote_status === 'remote').length} />
        <StatCard label="Excellent matches" value={jobs.filter((j) => j.match?.category === 'excellent' && !j.match.ineligible).length} />
        <StatCard label="Saved" value={jobs.filter((j) => j.saved).length} />
      </section>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <section className="card" aria-labelledby="apps-h">
          <h2 id="apps-h" className="mb-3 font-semibold">
            Applications by status <span className="text-sm font-normal text-slate-500">({apps.length} total)</span>
          </h2>
          {byStatus.length === 0 ? (
            <p className="text-sm text-slate-500">No applications tracked yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {byStatus.map(({ s, n }) => (
                <li key={s} className="flex items-center gap-3 text-sm">
                  <span className="w-44 shrink-0">{statusLabel(s)}</span>
                  <span className="h-2 rounded bg-indigo-500" style={{ width: `${Math.max(4, (n / apps.length) * 100)}%` }} aria-hidden="true" />
                  <span className="tabular-nums">{n}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card" aria-labelledby="run-h">
          <h2 id="run-h" className="mb-3 font-semibold">
            Last automation run
          </h2>
          {!run ? (
            <EmptyState title="No runs yet">Discovery runs 3× daily via GitHub Actions, or queue one with “Run discovery now”.</EmptyState>
          ) : (
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-slate-500">Status</dt>
              <dd className="font-medium">{run.status}</dd>
              <dt className="text-slate-500">Trigger</dt>
              <dd>{run.trigger}</dd>
              <dt className="text-slate-500">Started</dt>
              <dd>{fmtDateTime(run.started_at)}</dd>
              <dt className="text-slate-500">Finished</dt>
              <dd>{fmtDateTime(run.finished_at)}</dd>
              {run.error && (
                <>
                  <dt className="text-slate-500">Error</dt>
                  <dd className="text-rose-600">{run.error}</dd>
                </>
              )}
            </dl>
          )}
        </section>
      </div>
    </>
  );
}
