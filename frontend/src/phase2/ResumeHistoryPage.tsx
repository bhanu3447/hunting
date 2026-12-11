import { useState } from 'react';
import { Link } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, PageHeader } from '../components/ui';
import { Skeleton } from './components';
import { fmtDateTime } from '../lib/format';
import { ResumeDiff } from './components';
import { builderUrl } from './paths';
import { StatusChip } from './VersionPanel';
import { usePhase2Api } from './util';

export function ResumeHistoryPage() {
  const { api } = useApp();
  const api2 = usePhase2Api();
  const data = useAsync(() => Promise.all([api2.listVersions(), api.listJobs()]), api.mode);
  const [picked, setPicked] = useState<string[]>([]);

  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  if (!data.data) return <Skeleton />;
  const [versions, jobs] = data.data;
  const jobName = new Map(jobs.map((j) => [j.id, `${j.title} — ${j.company_name}`]));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id]));
  const [a, b] = picked.map((id) => versions.find((v) => v.id === id)).filter((v) => v !== undefined);

  return (
    <div>
      <PageHeader title="Resume history" subtitle="Every tailored version. Select two to compare." actions={api.mode === 'mock' ? <DemoBadge /> : undefined} />
      {versions.length === 0 ? (
        <EmptyState title="No tailored resumes yet">
          Open the <Link className="underline tap-link" to="/resume/builder">Resume builder</Link> to create one.
        </EmptyState>
      ) : (
        <div className="card max-h-[70vh] overflow-auto p-0">
          <table className="table-premium w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-600 dark:border-slate-800">
              <tr>
                <th className="p-3">Compare</th>
                <th className="p-3">Job</th>
                <th className="p-3">Version</th>
                <th className="p-3">Generator</th>
                <th className="p-3">Status</th>
                <th className="p-3">Created</th>
                <th className="p-3">Score</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                  <td className="p-3">
                    <input type="checkbox" className="h-4 w-4 accent-indigo-600" aria-label={`Compare v${v.version}`} checked={picked.includes(v.id)} onChange={() => toggle(v.id)} />
                  </td>
                  <td className="p-3">{v.job_id ? (jobName.get(v.job_id) ?? 'Deleted job') : '—'}</td>
                  <td className="p-3">v{v.version}</td>
                  <td className="p-3">{v.generator}</td>
                  <td className="p-3">
                    <StatusChip status={v.status} />
                  </td>
                  <td className="p-3">{fmtDateTime(v.created_at)}</td>
                  <td className="p-3">{v.estimated_score ?? '—'}</td>
                  <td className="p-3">{v.job_id && <Link className="btn-ghost" to={builderUrl(v.job_id, v.id)}>Open</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {a && b && (
        <section className="card mt-4">
          <h2 className="mb-3 text-base font-semibold tracking-tight">
            Compare v{a.version} ({jobName.get(a.job_id ?? '') ?? '—'}) → v{b.version} ({jobName.get(b.job_id ?? '') ?? '—'})
          </h2>
          <ResumeDiff before={a.content} after={b.content} labels={[`v${a.version}`, `v${b.version}`]} />
        </section>
      )}
    </div>
  );
}
