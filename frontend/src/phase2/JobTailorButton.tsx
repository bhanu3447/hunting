import { Link } from 'react-router';
import { builderUrl } from './paths';

/** For the Phase 1 job detail drawer: opens the resume builder for this job. */
export function JobTailorButton({ job }: { job: { id: string } }) {
  return (
    <Link className="btn-secondary" to={builderUrl(job.id)}>
      Tailor resume
    </Link>
  );
}
