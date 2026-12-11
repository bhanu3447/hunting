import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, PageHeader, ScoreBadge } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { errorMessage } from '../lib/data';
import { normCompany } from '../lib/dedup';
import { fmtDate, fmtDateTime } from '../lib/format';
import type { JobWithMatch } from '../lib/types';
import { builderUrl } from '../phase2/paths';
import { BenefitStatusBadge, CompanyStatusBadge, CopyButton, SafeLink } from './components';
import { benefitLabel, suggestedQuestions } from './labels';
import { companyUrl } from './paths';
import { BENEFIT_KEYS, type Company } from './types';
import { usePhase3Api } from './util';

const RESULT_CLASS: Record<string, string> = {
  pass: 'text-emerald-700 dark:text-emerald-300',
  fail: 'text-rose-700 dark:text-rose-300',
  unknown: 'text-slate-500',
};

export const DISCLAIMER =
  'Verification status reflects only the public evidence listed below. It is not a guarantee of financial stability or job security, and benefits are never assumed.';

const jobsOf = (c: Company, jobs: JobWithMatch[]) =>
  jobs.filter((j) => (j as JobWithMatch & { company_id?: string | null }).company_id === c.id || normCompany(j.company_name) === c.norm_name);

function Notes({ company, onSaved }: { company: Company; onSaved: () => void }) {
  const api3 = usePhase3Api();
  const { toast } = useApp();
  const [text, setText] = useState(company.notes ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api3.updateCompanyNotes(company.id, text.trim());
      toast('Notes saved', 'success');
      onSaved();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <label htmlFor={`notes-${company.id}`} className="label">
        Your notes
      </label>
      <textarea id={`notes-${company.id}`} className="input min-h-24" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
      <button className="btn-secondary mt-2" disabled={busy || text === (company.notes ?? '')} onClick={save}>
        Save notes
      </button>
    </section>
  );
}

function ReverifyButton({ company, pending, onQueued }: { company: Company; pending: boolean; onQueued: () => void }) {
  const api3 = usePhase3Api();
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await api3.requestVerify(company.id);
      toast('Re-verification queued', 'success');
      onQueued();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="btn-secondary" disabled={busy || pending} onClick={run}>
      {pending ? 'Re-verify queued' : 'Re-verify now'}
    </button>
  );
}

function CompanyDetail({ company, jobs, pending, onSaved }: { company: Company; jobs: JobWithMatch[]; pending: boolean; onSaved: () => void }) {
  const questions = suggestedQuestions(company);
  const own = jobsOf(company, jobs);
  return (
    <article className="card flex min-w-0 flex-col gap-5" aria-label={`Company ${company.name}`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold tracking-tight">{company.name}</h2>
          <p className="text-xs text-slate-500">Last checked {fmtDateTime(company.last_verified_at)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CompanyStatusBadge status={company.status} />
          <ReverifyButton company={company} pending={pending} onQueued={onSaved} />
        </div>
      </header>
      <p role="note" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        {DISCLAIMER}
      </p>
      <div className="flex flex-col gap-1 text-sm">
        {company.website && <SafeLink href={company.website}>Official website</SafeLink>}
        {company.careers_url && <SafeLink href={company.careers_url}>Careers page</SafeLink>}
      </div>

      <section>
        <h3 className="mb-2 text-base font-semibold tracking-tight">Evidence</h3>
        {company.evidence.length === 0 ? (
          <p className="text-sm text-slate-500">No evidence collected yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {company.evidence.map((e, i) => (
              <li key={`${e.check}-${i}`} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{e.check}</span>
                  <span className={`text-xs font-semibold uppercase ${RESULT_CLASS[e.result] ?? RESULT_CLASS.unknown}`}>{e.result}</span>
                </div>
                {e.detail && <p className="mt-1 break-words text-slate-600 dark:text-slate-400">{e.detail}</p>}
                <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                  {e.source_url && <SafeLink href={e.source_url}>Source</SafeLink>}
                  <span>Checked {fmtDate(e.checked_at)}</span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-base font-semibold tracking-tight">Benefits</h3>
        <ul className="grid gap-2 sm:grid-cols-2">
          {BENEFIT_KEYS.map((k) => (
            <li key={k} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
              <span>{benefitLabel(k)}</span>
              <BenefitStatusBadge status={company.benefits[k]} />
            </li>
          ))}
        </ul>
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold tracking-tight">Questions to ask the recruiter</h3>
          {questions.length > 0 && <CopyButton text={questions.map((q) => `- ${q}`).join('\n')} label="Copy all" className="btn-secondary" />}
        </div>
        <ul className="flex flex-col gap-1">
          {questions.map((q) => (
            <li key={q} className="flex items-start justify-between gap-2 text-sm">
              <span className="min-w-0 break-words">{q}</span>
              <CopyButton text={q} />
            </li>
          ))}
        </ul>
      </section>

      <Notes key={company.id} company={company} onSaved={onSaved} />

      <section>
        <h3 className="mb-2 text-base font-semibold tracking-tight">Jobs from this company ({own.length})</h3>
        {own.length === 0 ? (
          <p className="text-sm text-slate-500">No tracked jobs.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {own.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 break-words">{j.title}</span>
                <span className="flex flex-wrap items-center gap-2">
                  {j.match && <ScoreBadge score={j.match.score} category={j.match.category} />}
                  <SafeLink href={j.apply_url}>Posting</SafeLink>
                  <Link className="text-indigo-600 underline tap-link dark:text-indigo-400" to={builderUrl(j.id)}>
                    Tailor resume
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        )}
        <Link className="mt-2 inline-block text-sm text-indigo-600 underline tap-link dark:text-indigo-400" to={`/jobs?company=${encodeURIComponent(company.name)}`}>
          Open in Jobs
        </Link>
      </section>
    </article>
  );
}

export function CompaniesPage() {
  const { api } = useApp();
  const api3 = usePhase3Api();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const data = useAsync(() => Promise.all([api3.listCompanies(), api.listJobs(), api3.pendingVerifies()]), api.mode);

  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  if (!data.data) return <Skeleton />;
  const [companies, jobs, pendingIds] = data.data;
  const shown = companies.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));
  const selected = companies.find((c) => c.id === params.get('id')) ?? null;

  return (
    <div>
      <PageHeader title="Company verification" subtitle="Public evidence, benefits and questions for recruiters." actions={api.mode === 'mock' ? <DemoBadge /> : undefined} />
      {companies.length === 0 ? (
        <EmptyState title="No companies verified yet">The scheduled verification run adds companies from your discovered jobs.</EmptyState>
      ) : (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-2">
            <input className="input" type="search" placeholder="Search companies" aria-label="Search companies" value={q} onChange={(e) => setQ(e.target.value)} />
            <ul className="flex w-full flex-col gap-2" aria-label="Companies">
              {shown.map((c) => (
                <li key={c.id}>
                  <Link
                    to={companyUrl(c.id)}
                    aria-current={selected?.id === c.id ? 'true' : undefined}
                    className={`card flex w-full flex-wrap items-center justify-between gap-2 p-3 text-sm hover:border-indigo-400 ${selected?.id === c.id ? 'border-indigo-500' : ''}`}
                  >
                    <span className="min-w-0 break-words font-medium">{c.name}</span>
                    <CompanyStatusBadge status={c.status} />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          {selected ? (
            <CompanyDetail company={selected} jobs={jobs} pending={pendingIds.includes(selected.id)} onSaved={data.reload} />
          ) : (
            <EmptyState title="Select a company">Pick a company to see its evidence, benefits and recruiter questions.</EmptyState>
          )}
        </div>
      )}
    </div>
  );
}
