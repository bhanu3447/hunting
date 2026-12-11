import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, ErrorState, PageHeader } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { dailySeries, funnel, interviewOutcomes, isApplied, jobSources, skillDemand, weeklySeries } from './analytics';
import { BarChart, ColumnChart } from './charts';
import { usePhase5Api } from './util';

export function AnalyticsPage() {
  const { api } = useApp();
  const p5 = usePhase5Api();
  const { data, error, reload } = useAsync(async () => {
    const [jobs, apps, interviews] = await Promise.all([api.listJobs(), api.listApplications(), p5.listInterviews()]);
    return { jobs, apps, interviews };
  });
  const header = (
    <PageHeader
      title="Analytics"
      subtitle={api.mode === 'mock' ? 'Charts of the DEMO data in this browser — not real statistics.' : 'Computed from your own data only.'}
      actions={api.mode === 'mock' ? <DemoBadge /> : undefined}
    />
  );
  if (error) return (<>{header}<ErrorState message={error} onRetry={reload} /></>);
  if (!data) return (<>{header}<Skeleton label="Loading analytics" /></>);
  const { jobs, apps, interviews } = data;

  return (
    <>
      {header}
      <div className="grid gap-4 lg:grid-cols-2">
        <ColumnChart title="Jobs discovered per day (last 30 days)" desc="Number of jobs first discovered on each of the last 30 days." data={dailySeries(jobs.map((j) => j.discovered_at))} unit="jobs" empty="No jobs discovered in the last 30 days." />
        <ColumnChart
          title="Applications per week (last 12 weeks)"
          desc="Applications by week of the applied date, or the tracked date when not yet applied."
          data={weeklySeries(apps.map((a) => (isApplied(a) ? a.applied_at ?? a.created_at : a.created_at)))}
          unit="applications"
          empty="No applications tracked in the last 12 weeks."
        />
        <BarChart title="Conversion funnel" desc="Jobs discovered, then applications applied, reaching interview, and reaching an offer." data={funnel(jobs, apps, interviews)} unit="" empty="No jobs or applications yet." />
        <BarChart title="Jobs by source" desc="Number of jobs per discovery source or manual import." data={jobSources(jobs)} unit="jobs" empty="No jobs yet." />
        <BarChart title="Interview outcomes" desc="Interviews grouped by outcome: scheduled, completed, passed, failed, cancelled or no-show." data={interviewOutcomes(interviews)} unit="interviews" empty="No interviews recorded yet." />
        <BarChart title="Technical skill demand (top 10)" desc="How many jobs mention each skill, counting the job's matched and missing skills." data={skillDemand(jobs)} unit="jobs" empty="No skills detected in jobs yet." />
      </div>
    </>
  );
}
