import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, Field, PageHeader } from '../components/ui';
import { Skeleton } from './components';
import { errorMessage } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import type { JobWithMatch } from '../lib/types';
import { isQuotaPaused } from './api';
import { buildRulesVersion, buildVersion, type GenContext } from './generate';
import { builderUrl } from './paths';
import { analyzeJd, buildTailorPrompt, parseAiResume } from './rules';
import type { GenerationRequest, NewVersion } from './types';
import { copyText, usePhase2Api } from './util';
import { VersionPanel } from './VersionPanel';

const POLL_MS = 10_000;

function ManualAiPanel({ ctx, onSave }: { ctx: GenContext; onSave: (v: NewVersion) => Promise<void> }) {
  const { toast } = useApp();
  const [raw, setRaw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const prompt = useMemo(() => buildTailorPrompt(ctx.master, ctx.job, analyzeJd(ctx.job)), [ctx]);
  const submit = async () => {
    try {
      const content = parseAiResume(raw);
      setError(null);
      await onSave(buildVersion(ctx, 'manual', content));
      setRaw('');
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <details className="card">
      <summary className="cursor-pointer py-1 font-semibold">Manual AI (any chat assistant, ₹0)</summary>
      <ol className="ml-5 mt-2 list-decimal space-y-1 text-sm text-slate-600 dark:text-slate-400">
        <li>Copy the prompt and paste it into an AI chat of your choice.</li>
        <li>Paste the JSON it returns below. It is validated against your master resume before saving.</li>
      </ol>
      <button className="btn-secondary mt-2" onClick={() => copyText(prompt).then(() => toast('Prompt copied', 'success'))}>
        Copy prompt
      </button>
      <Field label="AI JSON output">
        {(id) => <textarea id={id} className="input mt-2 font-mono text-xs" rows={8} value={raw} onChange={(e) => setRaw(e.target.value)} placeholder='{"name": "...", ...}' />}
      </Field>
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-600">
          {error}
        </p>
      )}
      <button className="btn-primary mt-2" disabled={!raw.trim()} onClick={submit}>
        Validate &amp; save
      </button>
    </details>
  );
}

function RequestStatus({ requests, mock }: { requests: GenerationRequest[]; mock: boolean }) {
  const r = requests[0];
  if (!r) return null;
  const text: Record<string, string> = {
    pending: mock ? 'Queued (DEMO: no automation worker in mock mode — use rules or Manual AI)' : 'Queued — the scheduled workflow will pick it up',
    running: 'Generating…',
    done: 'Done',
    failed: `Failed: ${r.error ?? 'unknown error'}`,
    quota_paused: 'Paused: AI quota reached. Use "Generate instantly" or Manual AI meanwhile.',
  };
  return (
    <p className="text-sm text-slate-600 dark:text-slate-400" role="status">
      AI request ({fmtDateTime(r.requested_at)}): <strong>{text[isQuotaPaused(r) ? 'quota_paused' : r.status] ?? r.status}</strong>
    </p>
  );
}

function JobPicker({ jobs, value }: { jobs: JobWithMatch[]; value: string }) {
  const navigate = useNavigate();
  const sorted = [...jobs].sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0));
  return (
    <Field label="Job">
      {(id) => (
        <select id={id} className="input max-w-xl" value={value} onChange={(e) => e.target.value && navigate(builderUrl(e.target.value))}>
          <option value="">Select a job…</option>
          {sorted.map((j) => (
            <option key={j.id} value={j.id}>
              {j.match ? `[${j.match.score}] ` : ''}
              {j.title} — {j.company_name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function ResumeBuilderPage() {
  const { jobId = '' } = useParams();
  const [search] = useSearchParams();
  const { api, toast } = useApp();
  const api2 = usePhase2Api();
  const base = useAsync(() => Promise.all([api.listJobs(), api2.getMaster(), api.getProfile(), api.getPreferences()]), api.mode);
  const versions = useAsync(() => (jobId ? api2.listVersions(jobId) : Promise.resolve([])), jobId);
  const requests = useAsync(() => (jobId ? api2.listRequests(jobId) : Promise.resolve([])), jobId);
  const [selected, setSelected] = useState<string | null>(search.get('v'));
  const [busy, setBusy] = useState(false);

  const active = requests.data?.some((r) => r.status === 'pending' || r.status === 'running') ?? false;
  const reloadVersions = versions.reload;
  const reloadRequests = requests.reload;
  useEffect(() => {
    if (!active || api.mode === 'mock') return;
    const t = setInterval(() => {
      reloadRequests();
      reloadVersions();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [active, api.mode, reloadRequests, reloadVersions]);

  if (base.error) return <ErrorState message={base.error} onRetry={base.reload} />;
  if (!base.data) return <Skeleton />;
  const [jobs, master, profile, prefs] = base.data;
  const job = jobs.find((j) => j.id === jobId);
  const structured = master?.structured ?? null;
  const confirmed = Boolean(structured && master?.structured_confirmed_at);
  const ctx: GenContext | null = job && structured ? { job, master: structured, profile, prefs } : null;
  const list = versions.data ?? [];
  const current = list.find((v) => v.id === selected) ?? list[0];

  const save = async (v: NewVersion) => {
    const row = await api2.saveVersion(v);
    setSelected(row.id);
    versions.reload();
    toast(`Saved v${row.version} (${row.generator})${row.validation?.ok ? '' : ' — validation found issues'}`, row.validation?.ok ? 'success' : 'error');
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="Resume builder" subtitle="Tailor your confirmed master resume to one job — reorder and reword only, never new facts." actions={api.mode === 'mock' ? <DemoBadge /> : undefined} />
      <div className="card mb-4 space-y-3">
        <JobPicker jobs={jobs} value={job ? jobId : ''} />
        {jobId && !job && <p className="text-sm text-rose-600">Job not found.</p>}
        {!confirmed && (
          <p className="text-sm text-amber-700 dark:text-amber-300">
            Confirm your master resume first: <Link className="underline tap-link" to="/resume">Master resume</Link>.
          </p>
        )}
        {ctx && confirmed && (
          <>
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary" disabled={busy || active} onClick={() => run(async () => {
                await api2.requestGeneration(ctx.job.id, true);
                toast('AI generation queued', 'success');
                requests.reload();
              })}>
                Generate with AI (queued)
              </button>
              <button className="btn-secondary" disabled={busy} onClick={() => run(() => save(buildRulesVersion(ctx)))}>
                Generate instantly (rules, no AI)
              </button>
            </div>
            <RequestStatus requests={requests.data ?? []} mock={api.mode === 'mock'} />
            <ManualAiPanel ctx={ctx} onSave={save} />
          </>
        )}
      </div>

      {job && list.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-500">Versions:</span>
          {list.map((v) => (
            <button key={v.id} className={v.id === current?.id ? 'btn-primary' : 'btn-secondary'} onClick={() => setSelected(v.id)}>
              v{v.version} · {v.generator} · {v.status}
            </button>
          ))}
        </div>
      )}
      {versions.loading && !versions.data ? (
        <Skeleton />
      ) : current && structured ? (
        <VersionPanel version={current} master={structured} onChanged={versions.reload} />
      ) : (
        job && <EmptyState title="No tailored resume for this job yet">Generate one above — rules work offline without any AI.</EmptyState>
      )}
    </div>
  );
}
