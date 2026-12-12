// Recommended (score ≥ 70, eligible) and Remote job views over the Phase 1 data API.
import { Badge } from '../components/Badge';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, PageHeader, ScoreBadge } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { errorMessage } from '../lib/data';
import { displayLabel, fmtDate } from '../lib/format';
import type { JobWithMatch } from '../lib/types';
import { safeHttpUrl } from '../lib/url';
import { isRecommended, isRemote, RECOMMENDED_MIN_SCORE } from './jobFilters';

function JobList({ title, subtitle, filter, empty }: { title: string; subtitle: string; filter: (j: JobWithMatch) => boolean; empty: string }) {
  const { api, toast } = useApp();
  const { data, error, reload } = useAsync(() => api.listJobs());
  const rows = useMemo(() => (data ?? []).filter(filter).sort((a, b) => (b.match?.score ?? -1) - (a.match?.score ?? -1)), [data, filter]);
  const toggleSave = async (j: JobWithMatch) => {
    try {
      await api.setSaved(j.id, !j.saved);
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const header = <PageHeader title={title} subtitle={subtitle} actions={<>{api.mode === 'mock' && <DemoBadge />}<Link to="/jobs" className="btn-secondary">All jobs</Link></>} />;
  if (error) return (<>{header}<ErrorState message={error} onRetry={reload} /></>);
  if (!data) return (<>{header}<Skeleton label="Loading jobs" /></>);
  return (
    <>
      {header}
      {rows.length === 0 ? (
        <EmptyState title="Nothing here yet">{empty}</EmptyState>
      ) : (
        <ul className="space-y-2">
          {rows.map((j) => {
            const url = safeHttpUrl(j.apply_url);
            return (
              <li key={j.id} className="card flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">{j.title}</p>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {j.company_name} · {j.location || 'Location not stated'} · {fmtDate(j.posted_at ?? j.discovered_at)}
                  </p>
                  <p className="mt-1.5"><Badge tone="info">{displayLabel(j.remote_status)}</Badge></p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {j.match && <ScoreBadge score={j.match.score} category={j.match.category} />}
                  {url && <a className="btn-ghost" href={url} target="_blank" rel="noopener noreferrer">Apply ↗</a>}
                  <button className="btn-ghost" onClick={() => toggleSave(j)} aria-pressed={j.saved} aria-label={`${j.saved ? 'Unsave' : 'Save'} ${j.title}`}>
                    {j.saved ? '★ Saved' : '☆ Save'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function RecommendedJobsPage() {
  return <JobList title="Recommended jobs" subtitle={`Score ${RECOMMENDED_MIN_SCORE}+ and not ineligible, best first.`} filter={isRecommended} empty="No eligible job scores 70 or more yet. Update your profile skills or run discovery." />;
}

export function RemoteJobsPage() {
  return <JobList title="Remote jobs" subtitle="Jobs detected as fully remote (check India eligibility on each)." filter={isRemote} empty="No fully remote jobs yet." />;
}
