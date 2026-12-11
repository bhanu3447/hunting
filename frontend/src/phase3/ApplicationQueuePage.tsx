import { Link } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, PageHeader } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { createPhase2Api } from '../phase2/api';
import { inQueue } from './queue';
import { QueueCard } from './QueueCard';
import { usePhase3Api } from './util';

export function ApplicationQueuePage() {
  const { api, session } = useApp();
  const api3 = usePhase3Api();
  const state = useAsync(
    () => Promise.all([api3.listApplications(), createPhase2Api(api.mode).listVersions(), api3.listAnswers(), api.getProfile(), api.listJobs()]),
    api.mode,
  );

  if (state.error) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.data) return <Skeleton />;
  const [apps, versions, answers, profile, jobs] = state.data;
  const queue = apps.filter(inQueue);
  const jobById = new Map(jobs.map((j) => [j.id, j]));

  return (
    <div>
      <PageHeader
        title="Application queue"
        subtitle="Prepare, approve, then apply yourself. Nothing is submitted automatically."
        actions={api.mode === 'mock' ? <DemoBadge /> : undefined}
      />
      {queue.length === 0 ? (
        <EmptyState title="Nothing in the queue">
          Shortlist or save a job in the <Link className="underline tap-link" to="/tracker">Tracker</Link> to prepare an application.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-4">
          {queue.map((a) => (
            <QueueCard
              key={`${a.id}-${a.updated_at}`}
              app={a}
              all={apps}
              versions={versions}
              answers={answers}
              job={a.job_id ? (jobById.get(a.job_id) ?? null) : null}
              profile={profile}
              email={session?.email ?? null}
              onChanged={state.reload}
            />
          ))}
        </div>
      )}
    </div>
  );
}
