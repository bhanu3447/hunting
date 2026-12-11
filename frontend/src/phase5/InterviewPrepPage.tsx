import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, Field, PageHeader } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { errorMessage } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { ApplicationSelect, ProgressBar } from './components';
import { generatePrep, groupTopics, prepProgress } from './prep';
import type { InterviewPrep, PrepInput } from './types';
import { usePhase5Api } from './util';

export function InterviewPrepPage() {
  const { api } = useApp();
  const [params, setParams] = useSearchParams();
  const apps = useAsync(() => api.listApplications());
  const appId = params.get('app') ?? '';
  const app = apps.data?.find((a) => a.id === appId) ?? null;

  const header = (
    <PageHeader title="Interview preparation" subtitle="Topics per category and a checklist from the job's missing skills. Rules-based, no AI." actions={api.mode === 'mock' ? <DemoBadge /> : undefined} />
  );
  if (apps.error) return (<>{header}<ErrorState message={apps.error} onRetry={apps.reload} /></>);
  if (!apps.data) return (<>{header}<Skeleton /></>);
  if (!apps.data.length) return (<>{header}<EmptyState title="No applications yet">Track an application first, then prepare for its interviews here.</EmptyState></>);

  return (
    <>
      {header}
      <div className="card mb-4">
        <Field label="Application">{(id) => <ApplicationSelect id={id} apps={apps.data!} value={appId} onChange={(v) => setParams(v ? { app: v } : {})} />}</Field>
      </div>
      {app ? <PrepPanel key={app.id} applicationId={app.id} jobId={app.job_id} /> : <EmptyState title="Pick an application">Choose one above to see or generate its prep plan.</EmptyState>}
    </>
  );
}

function PrepPanel({ applicationId, jobId }: { applicationId: string; jobId: string | null }) {
  const { api, toast } = useApp();
  const p5 = usePhase5Api();
  const { data, error, reload } = useAsync(async () => {
    const [prep, jobs] = await Promise.all([p5.getPrep(applicationId), jobId ? api.listJobs() : Promise.resolve([])]);
    return { prep, job: jobs.find((j) => j.id === jobId) ?? null };
  }, applicationId);
  const [local, setLocal] = useState<InterviewPrep | null>(null);
  const [busy, setBusy] = useState(false);
  const prep = local ?? data?.prep ?? null;

  const save = async (p: PrepInput, ok?: string) => {
    setBusy(true);
    try {
      const row = await p5.savePrep({ ...p, progress: prepProgress(p) });
      setLocal(row);
      if (ok) toast(ok, 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
      reload();
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Skeleton label="Loading prep" />;
  const generate = () => save(generatePrep(applicationId, data.job), 'Prep plan generated');

  if (!prep)
    return (
      <EmptyState title="No prep plan yet">
        <p className="mb-3">{data.job ? 'Questions are picked from the job description; the checklist comes from its missing skills.' : 'No linked job — a general question set will be used.'}</p>
        <button className="btn-primary" onClick={generate} disabled={busy}>Generate prep</button>
      </EmptyState>
    );

  const toggleTopic = (index: number) => save({ ...prep, topics: prep.topics.map((t, i) => (i === index ? { ...t, done: !t.done } : t)) });
  const toggleItem = (index: number) => save({ ...prep, checklist: prep.checklist.map((t, i) => (i === index ? { ...t, done: !t.done } : t)) });
  const regenerate = () => window.confirm('Regenerate? Done marks will be reset.') && generate();

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <ProgressBar value={prep.progress} label="Preparation progress" />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Generator: {prep.generator} · updated {fmtDateTime(prep.updated_at)}</span>
          <button className="btn-ghost" onClick={regenerate} disabled={busy}>Regenerate</button>
        </div>
      </div>

      <section className="card" aria-labelledby="chk-h">
        <h2 id="chk-h" className="mb-2 text-base font-semibold tracking-tight">Checklist from missing skills</h2>
        {prep.checklist.length ? (
          <ul className="space-y-1">
            {prep.checklist.map((c, i) => (
              <li key={c.skill + i}>
                <Check checked={c.done} onChange={() => toggleItem(i)} disabled={busy} text={c.item} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No missing skills recorded for this job.</p>
        )}
      </section>

      {groupTopics(prep.topics).map((g) => {
        const done = g.items.filter((x) => x.t.done).length;
        return (
          <details key={g.category} className="card" open={done < g.items.length}>
            <summary className="flex min-h-10 cursor-pointer items-center justify-between gap-2 font-semibold">
              <span>{g.category}</span>
              <span className="text-sm font-normal text-slate-500">{done}/{g.items.length}</span>
            </summary>
            <ul className="mt-2 space-y-1">
              {g.items.map(({ t, index }) => (
                <li key={index}>
                  <Check checked={t.done} onChange={() => toggleTopic(index)} disabled={busy} text={t.question} />
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

function Check({ checked, onChange, disabled, text }: { checked: boolean; onChange: () => void; disabled: boolean; text: string }) {
  return (
    <label className="flex min-h-10 cursor-pointer items-start gap-3 rounded-lg px-1 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/50">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" checked={checked} onChange={onChange} disabled={disabled} />
      <span className={checked ? 'text-slate-500 line-through' : ''}>{text}</span>
    </label>
  );
}
