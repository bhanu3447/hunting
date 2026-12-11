import { Link } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import type { DataApi } from '../lib/data';
import type { Phase3Api } from './api';
import { CompanyStatusBadge } from './components';
import { companyUrl } from './paths';
import type { Company } from './types';
import { usePhase3Api } from './util';

// One shared company list per app DataApi for 30 s, so a list of jobs with badges makes one request.
const TTL_MS = 30_000;
const cache = new WeakMap<DataApi, { at: number; p: Promise<Map<string, Company>> }>();

function companyMap(owner: DataApi, api: Phase3Api): Promise<Map<string, Company>> {
  const hit = cache.get(owner);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.p;
  const p = api.listCompanies().then((cs) => new Map(cs.map((c) => [c.id, c])));
  p.catch(() => cache.delete(owner));
  cache.set(owner, { at: Date.now(), p });
  return p;
}

/** Verification status chip for a job's company (jobs.company_id); renders nothing when unknown. Links to the company page. */
export function CompanyBadge({ companyId }: { companyId: string | null | undefined }) {
  const { api } = useApp();
  const api3 = usePhase3Api();
  const state = useAsync(() => (companyId ? companyMap(api, api3).then((m) => m.get(companyId) ?? null) : Promise.resolve(null)), `${companyId ?? ''}|${api3.mode}`);
  const c = state.data;
  if (!c) return null;
  return (
    <Link to={companyUrl(c.id)} title={`Company verification: ${c.name}`} className="inline-flex">
      <CompanyStatusBadge status={c.status} />
    </Link>
  );
}
