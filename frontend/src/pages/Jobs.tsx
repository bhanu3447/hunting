import { Badge } from '../components/Badge';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { MatchView } from '../components/MatchView';
import { Drawer, EmptyState, ErrorState, PageHeader, ScoreBadge, Spinner } from '../components/ui';
import { errorMessage } from '../lib/data';
import { displayLabel, fmtDate, plainText } from '../lib/format';
import { RULES } from '../lib/match';
import type { JobWithMatch } from '../lib/types';
import { safeHttpUrl } from '../lib/url';
import { JobTailorButton } from '../phase2';

const PAGE_SIZE = 20;

interface Filters {
  q: string;
  remote: string;
  category: string;
  source: string;
  india: IndiaFilter;
  sort: 'score' | 'date';
}

type IndiaFilter = 'not_ruled_out' | 'confirmed' | 'all';
const INDIA_LABELS: Record<IndiaFilter, string> = {
  not_ruled_out: 'Hide jobs not open to India',
  confirmed: 'Only jobs that say India is OK',
  all: 'Show all jobs',
};

const INITIAL: Filters = { q: '', remote: '', category: '', source: '', india: 'not_ruled_out', sort: 'score' };

function indiaOk(j: JobWithMatch, f: IndiaFilter): boolean {
  if (f === 'all') return true;
  if (f === 'confirmed') return j.india_eligibility === 'eligible' && !j.match?.ineligible;
  return !j.match?.ineligible;
}

function filterJobs(jobs: JobWithMatch[], f: Filters): JobWithMatch[] {
  const q = f.q.trim().toLowerCase();
  const out = jobs.filter(
    (j) =>
      (!q || `${j.title} ${j.company_name} ${j.location ?? ''}`.toLowerCase().includes(q)) &&
      (!f.remote || j.remote_status === f.remote) &&
      (!f.category || j.match?.category === f.category) &&
      (!f.source || j.source === f.source) &&
      indiaOk(j, f.india),
  );
  return out.sort((a, b) =>
    f.sort === 'score'
      ? (b.match?.score ?? -1) - (a.match?.score ?? -1) || b.discovered_at.localeCompare(a.discovered_at)
      : (b.posted_at ?? b.discovered_at).localeCompare(a.posted_at ?? a.discovered_at),
  );
}

export function Jobs({ savedOnly = false }: { savedOnly?: boolean }) {
  const { api, toast } = useApp();
  const { data, error, loading, reload } = useAsync(() => api.listJobs());
  const [f, setF] = useState<Filters>(INITIAL);
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  const all = useMemo(() => (data ?? []).filter((j) => !savedOnly || j.saved), [data, savedOnly]);
  const sources = useMemo(() => [...new Set(all.map((j) => j.source))].sort(), [all]);
  const rows = useMemo(() => filterJobs(all, f), [all, f]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const cur = Math.min(page, pages - 1);
  const visible = rows.slice(cur * PAGE_SIZE, cur * PAGE_SIZE + PAGE_SIZE);
  const open = all.find((j) => j.id === openId) ?? null;

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    setPage(0);
  };

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, 'success');
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const toggleSave = (j: JobWithMatch) => act(() => api.setSaved(j.id, !j.saved), j.saved ? 'Removed from saved' : 'Saved');
  const track = (j: JobWithMatch) =>
    act(
      () =>
        api.createApplication({
          job_id: j.id, company_name: j.company_name, job_title: j.title, job_url: safeHttpUrl(j.apply_url), match_score: j.match?.score ?? null, status: 'shortlisted',
        }),
      'Added to tracker',
    );

  const title = savedOnly ? 'Saved jobs' : 'Jobs';
  return (
    <>
      <PageHeader title={title} subtitle={savedOnly ? 'Your shortlist.' : 'Discovered and imported jobs, scored against your profile.'} actions={<Link to="/import" className="btn-secondary">Import job</Link>} />

      <div className="card mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          <label htmlFor="f-q" className="label">Search</label>
          <input id="f-q" className="input" placeholder="Title, company, location" value={f.q} onChange={(e) => set('q', e.target.value)} />
        </div>
        <Select id="f-remote" label="Work mode" value={f.remote} onChange={(v) => set('remote', v)} options={['remote', 'hybrid', 'onsite', 'unknown']} />
        <Select id="f-cat" label="Category" value={f.category} onChange={(v) => set('category', v)} options={RULES.categories.map((c) => c.id)} labels={Object.fromEntries(RULES.categories.map((c) => [c.id, c.label]))} />
        <Select id="f-src" label="Source" value={f.source} onChange={(v) => set('source', v)} options={sources} />
        <div>
          <label htmlFor="f-sort" className="label">Sort by</label>
          <select id="f-sort" className="input" value={f.sort} onChange={(e) => set('sort', e.target.value as Filters['sort'])}>
            <option value="score">Score</option>
            <option value="date">Date</option>
          </select>
        </div>
        <div className="sm:col-span-2 lg:col-span-2">
          <label htmlFor="f-india" className="label">Open to India</label>
          <select id="f-india" className="input" value={f.india} onChange={(e) => set('india', e.target.value as IndiaFilter)}>
            {(Object.keys(INDIA_LABELS) as IndiaFilter[]).map((k) => (
              <option key={k} value={k}>{INDIA_LABELS[k]}</option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <Spinner label="Loading jobs" />
      ) : rows.length === 0 ? (
        <EmptyState
          title={all.length ? 'No jobs match these filters' : savedOnly ? 'No saved jobs yet' : 'No jobs yet'}
          action={all.length ? <button className="btn-secondary" onClick={() => { setF(INITIAL); setPage(0); }}>Clear filters</button> : <Link to={savedOnly ? '/jobs' : '/import'} className="btn-primary">{savedOnly ? 'Browse jobs' : 'Import a job'}</Link>}
        >
          {all.length ? 'Try clearing some filters.' : 'Press “Fetch jobs now” on the Dashboard or import a job manually.'}
        </EmptyState>
      ) : (
        <>
          <p className="mb-2 text-sm text-slate-500" aria-live="polite">
            {rows.length} job{rows.length === 1 ? '' : 's'}
            {loading ? ' · refreshing…' : ''}
          </p>
          <ul className="grid gap-3 2xl:grid-cols-2">
            {visible.map((j) => (
              <li key={j.id} className="card flex flex-col gap-3 !p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <button className="text-left text-[15px] font-semibold tracking-tight text-white hover:text-cyan-300" onClick={() => setOpenId(j.id)}>
                    {j.title}
                  </button>
                  <p className="mt-0.5 text-[13px] text-slate-400">
                    {j.company_name} · {j.location || 'Location not stated'} · {fmtDate(j.posted_at ?? j.discovered_at)}
                  </p>
                  <p className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge tone="info">{displayLabel(j.remote_status)}</Badge>
                    <Badge tone="neutral">{displayLabel(j.source)}</Badge>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {j.match && <ScoreBadge score={j.match.score} category={j.match.category} />}
                  {j.match?.ineligible && <Badge tone="danger">Ineligible</Badge>}
                  <button className="btn-ghost" onClick={() => toggleSave(j)} aria-pressed={j.saved} aria-label={`${j.saved ? 'Unsave' : 'Save'} ${j.title}`}>
                    {j.saved ? <span className="text-yellow-300">★ Saved</span> : '☆ Save'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <nav className="mt-4 flex items-center justify-between text-sm" aria-label="Pagination">
            <button className="btn-secondary" disabled={cur === 0} onClick={() => setPage(cur - 1)}>
              Previous
            </button>
            <span>
              Page {cur + 1} of {pages}
            </span>
            <button className="btn-secondary" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>
              Next
            </button>
          </nav>
        </>
      )}

      <Drawer title={open ? `${open.title} — ${open.company_name}` : ''} open={!!open} onClose={() => setOpenId(null)}>
        {open && <JobDetail job={open} onSave={() => toggleSave(open)} onTrack={() => track(open)} />}
      </Drawer>
    </>
  );
}

function Select({ id, label, value, onChange, options, labels }: { id: string; label: string; value: string; onChange: (v: string) => void; options: string[]; labels?: Record<string, string> }) {
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {labels?.[o] ?? o}
          </option>
        ))}
      </select>
    </div>
  );
}

function JobDetail({ job, onSave, onTrack }: { job: JobWithMatch; onSave: () => void; onTrack: () => void }) {
  const url = safeHttpUrl(job.apply_url);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {url ? (
          <a className="btn-primary" href={url} target="_blank" rel="noopener noreferrer">
            Open apply link ↗
          </a>
        ) : (
          <span className="text-sm text-slate-500">No apply link</span>
        )}
        <button className="btn-secondary" onClick={onSave}>
          {job.saved ? 'Unsave' : 'Save'}
        </button>
        <button className="btn-secondary" onClick={onTrack}>
          Track application
        </button>
        <JobTailorButton job={job} />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <dt className="text-slate-500">Location</dt>
        <dd>{job.location || '—'}</dd>
        <dt className="text-slate-500">Work mode</dt>
        <dd>{displayLabel(job.remote_status)}</dd>
        <dt className="text-slate-500">India</dt>
        <dd>{displayLabel(job.india_eligibility)}</dd>
        <dt className="text-slate-500">Employment</dt>
        <dd>{displayLabel(job.employment_type)}</dd>
        <dt className="text-slate-500">Payroll</dt>
        <dd>{displayLabel(job.payroll_type)}</dd>
        <dt className="text-slate-500">Experience</dt>
        <dd>{job.min_experience === null ? '—' : `${job.min_experience}${job.max_experience === null ? '+' : `–${job.max_experience}`} yrs`}</dd>
        <dt className="text-slate-500">Source</dt>
        <dd>{displayLabel(job.source)}</dd>
        <dt className="text-slate-500">Posted</dt>
        <dd>{fmtDate(job.posted_at)}</dd>
      </dl>
      {job.match ? (
        <MatchView score={job.match.score} category={job.match.category} ineligible={job.match.ineligible} breakdown={job.match.breakdown} />
      ) : (
        <p className="text-sm text-slate-500">Not scored yet.</p>
      )}
      <section>
        <h3 className="mb-1 font-medium">Description</h3>
        <p className="whitespace-pre-wrap break-words text-sm text-slate-700 dark:text-slate-300">{plainText(job.description) || 'No description.'}</p>
      </section>
    </div>
  );
}
