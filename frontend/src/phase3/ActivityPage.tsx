import { useState } from 'react';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, PageHeader } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { fmtDateTime } from '../lib/format';
import { timeline } from './timeline';
import { usePhase3Api } from './util';

export function ActivityPage() {
  const { api } = useApp();
  const api3 = usePhase3Api();
  const state = useAsync(() => Promise.all([api3.listAudit(), api3.listRuns()]), api.mode);
  const [actor, setActor] = useState<'all' | 'user' | 'automation'>('all');

  if (state.error) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.data) return <Skeleton />;
  const items = timeline(...state.data).filter((i) => actor === 'all' || i.actor === actor);

  return (
    <div>
      <PageHeader title="Activity" subtitle="Your actions and automation runs." actions={api.mode === 'mock' ? <DemoBadge /> : undefined} />
      <div className="mb-4 max-w-xs">
        <label htmlFor="actor-filter" className="label">
          Actor
        </label>
        <select id="actor-filter" className="input" value={actor} onChange={(e) => setActor(e.target.value as typeof actor)}>
          <option value="all">All</option>
          <option value="user">Me</option>
          <option value="automation">Automation</option>
        </select>
      </div>
      {items.length === 0 ? (
        <EmptyState title="No activity" />
      ) : (
        <ol className="relative flex flex-col gap-3 border-l border-slate-200 pl-4 dark:border-slate-800" aria-label="Activity timeline">
          {items.map((i) => (
            <li key={i.key} className="card min-w-0 p-3">
              <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className={`chip ${i.actor === 'user' ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200' : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
                  {i.actor === 'user' ? 'You' : 'Automation'}
                </span>
                <time dateTime={i.at}>{fmtDateTime(i.at)}</time>
              </p>
              <p className="mt-1 break-words font-medium">{i.title}</p>
              {i.detail && <p className="mt-1 break-all text-xs text-slate-500">{i.detail}</p>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
