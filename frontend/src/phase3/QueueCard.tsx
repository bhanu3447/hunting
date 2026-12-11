import { useState } from 'react';
import { Link } from 'react-router';
import { useApp } from '../app/context';
import { errorMessage } from '../lib/data';
import type { Job, Profile } from '../lib/types';
import { statusLabel } from '../lib/types';
import { ConfirmDialog } from '../phase2/components';
import { builderUrl } from '../phase2/paths';
import type { ResumeVersion } from '../phase2/types';
import { CopyButton, SensitiveChip } from './components';
import { buildPackage, duplicateOf } from './queue';
import { SubmitDialog } from './SubmitDialog';
import { prefillCommand } from './timeline';
import type { CandidateAnswer, PackageInput, QueueApplication, SubmitInput } from './types';
import { usePhase3Api } from './util';

export interface QueueCardProps {
  app: QueueApplication;
  all: QueueApplication[];
  versions: ResumeVersion[];
  answers: CandidateAnswer[];
  job: Job | null;
  profile: Profile | null;
  email: string | null;
  onChanged: () => void;
}

const APPROVAL_CLASS: Record<string, string> = {
  none: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  awaiting: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
  approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  rejected: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
};

function PackagePreview({ input }: { input: PackageInput }) {
  const p = input.package;
  if (!p) return null;
  return (
    <details className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
      <summary className="cursor-pointer py-1 font-semibold">Package preview</summary>
      <dl className="mt-2 grid gap-x-3 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]">
        {Object.entries(p.candidate).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-500">{k.replace(/_/g, ' ')}</dt>
            <dd className="break-words">{v ?? '—'}</dd>
          </div>
        ))}
        <dt className="text-slate-500">ATS</dt>
        <dd>{p.ats}</dd>
        <dt className="text-slate-500">Apply URL</dt>
        <dd className="break-all">{p.apply_url ?? '—'}</dd>
      </dl>
      <h4 className="mt-3 font-medium">Screening answers</h4>
      <ul className="mt-1 flex flex-col gap-1" aria-label="Package answers">
        {p.answers.map((a) => (
          <li key={a.question} className="break-words">
            <span className="text-slate-500">{a.question}:</span> {a.answer ?? <em className="text-rose-700 dark:text-rose-300">answer manually</em>}
          </li>
        ))}
      </ul>
      <h4 className="mt-3 font-medium">Checklist</h4>
      <ul className="mt-1 list-disc pl-5">
        {p.checklist.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </details>
  );
}

export function QueueCard({ app, all, versions, answers, job, profile, email, onChanged }: QueueCardProps) {
  const api3 = usePhase3Api();
  const { toast } = useApp();
  const forJob = versions.filter((v) => v.job_id && v.job_id === app.job_id && v.status === 'approved');
  const [versionId, setVersionId] = useState(app.resume_version_id ?? forJob[0]?.id ?? '');
  const version = forJob.find((v) => v.id === versionId) ?? null;
  const [cover, setCover] = useState(app.cover_letter ?? version?.cover_letter ?? '');
  const [included, setIncluded] = useState<string[]>(answers.map((a) => a.id));
  const [dialog, setDialog] = useState<'approve' | 'submit' | null>(null);
  const [busy, setBusy] = useState(false);

  const pkg = buildPackage({ app, job, profile, email, answers: answers.filter((a) => included.includes(a.id)), version });
  const input: PackageInput = { resume_version_id: version?.id ?? null, cover_letter: cover.trim() || null, package: pkg };
  const dup = duplicateOf(app, all);
  const dupWarning = dup ? `Possible duplicate: "${dup.job_title}" at ${dup.company_name} is already ${statusLabel(dup.status).toLowerCase()}.` : null;
  const approved = app.approval_status === 'approved';
  const titleId = `queue-${app.id}`;

  const run = async (fn: () => Promise<void>, ok: string) => {
    setDialog(null);
    setBusy(true);
    try {
      await fn();
      toast(ok, 'success');
      onChanged();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const pickVersion = (id: string) => {
    setVersionId(id);
    const v = forJob.find((x) => x.id === id);
    if (v?.cover_letter && !cover.trim()) setCover(v.cover_letter);
  };

  return (
    <article className="card flex min-w-0 flex-col gap-4" aria-labelledby={titleId}>
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-4 dark:border-white/10">
        <div className="min-w-0">
          <h2 id={titleId} className="break-words text-lg font-semibold tracking-tight">
            {app.job_title}
          </h2>
          <p className="mt-0.5 break-words text-sm text-slate-600 dark:text-slate-300">{app.company_name}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          <span className="chip bg-slate-100 dark:bg-slate-800">{statusLabel(app.status)}</span>
          <span className={`chip ${APPROVAL_CLASS[app.approval_status ?? 'none']}`}>Approval: {app.approval_status ?? 'none'}</span>
        </div>
      </header>

      {dupWarning && (
        <p role="alert" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {dupWarning}
        </p>
      )}

      <div>
        <label htmlFor={`${titleId}-version`} className="label">
          Approved resume version
        </label>
        {forJob.length === 0 ? (
          <p className="text-sm">
            No approved resume for this job.{' '}
            <Link className="text-indigo-600 underline tap-link dark:text-indigo-400" to={app.job_id ? builderUrl(app.job_id) : '/resume/builder'}>
              Open the resume builder
            </Link>
          </p>
        ) : (
          <select id={`${titleId}-version`} className="input" value={versionId} onChange={(e) => pickVersion(e.target.value)}>
            <option value="">— pick a version —</option>
            {forJob.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.version} ({v.generator}{v.estimated_score != null ? `, score ${v.estimated_score}` : ''})
              </option>
            ))}
          </select>
        )}
      </div>

      <div>
        <label htmlFor={`${titleId}-cover`} className="label">
          Cover letter
        </label>
        <textarea id={`${titleId}-cover`} className="input min-h-28" maxLength={8000} value={cover} onChange={(e) => setCover(e.target.value)} />
      </div>

      <fieldset>
        <legend className="label">Screening answers</legend>
        {answers.length === 0 ? (
          <p className="text-sm text-slate-500">
            No saved answers. Add them on the <Link className="underline tap-link" to="/answers">Screening answers</Link> page.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {answers.map((a) => (
              <li key={a.id} className={`rounded-lg border p-2 text-sm ${a.sensitive ? 'border-rose-300 bg-rose-50/50 dark:border-rose-900 dark:bg-rose-950/20' : 'border-slate-200 dark:border-slate-800'}`}>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-indigo-600"
                    checked={included.includes(a.id)}
                    onChange={(e) => setIncluded((x) => (e.target.checked ? [...x, a.id] : x.filter((y) => y !== a.id)))}
                  />
                  <span className="min-w-0">
                    <span className="block break-words font-medium">{a.question}</span>
                    {a.sensitive ? <SensitiveChip /> : <span className="block break-words text-slate-600 dark:text-slate-400">{a.answer}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <PackagePreview input={input} />

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4 dark:border-white/10">
        <button className="btn-secondary" disabled={busy} onClick={() => run(() => api3.savePackage(app.id, input), 'Package saved')}>
          Save package
        </button>
        {!approved && app.approval_status !== 'awaiting' && (
          <button className="btn-secondary" disabled={busy} onClick={() => run(() => api3.requestApproval(app, input), 'Approval requested')}>
            Request approval
          </button>
        )}
        {!approved && (
          <button className="btn-primary sm:ml-auto" disabled={busy || !version} title={version ? undefined : 'Pick an approved resume version first'} onClick={() => setDialog('approve')}>
            Approve package
          </button>
        )}
        {pkg.apply_url && (
          <a className="btn-secondary" href={pkg.apply_url} target="_blank" rel="noopener noreferrer">
            Open application page
          </a>
        )}
        {approved && (
          <button className="btn-primary sm:ml-auto" disabled={busy} onClick={() => setDialog('submit')}>
            Mark as submitted
          </button>
        )}
      </div>

      {approved && (
        <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/50">
          <p className="font-medium">Optional: local prefill helper (laptop only)</p>
          <p className="mt-1 text-slate-600 dark:text-slate-400">Run on your computer from the repo folder. It opens the form and fills non-sensitive fields; it never submits, never answers sensitive questions and never bypasses CAPTCHA.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 break-all rounded bg-white px-2 py-1 text-xs dark:bg-slate-900">{prefillCommand(app.id)}</code>
            <CopyButton text={prefillCommand(app.id)} />
          </div>
        </div>
      )}

      <ConfirmDialog
        open={dialog === 'approve'}
        title="Approve this application package?"
        confirmLabel="Approve"
        onCancel={() => setDialog(null)}
        onConfirm={() => run(() => api3.approvePackage(app, input, versions), 'Package approved — ready to apply')}
      >
        You will still submit the application yourself. Resume v{version?.version ?? '?'} and the answers shown will be used; sensitive questions stay blank.
      </ConfirmDialog>
      {dialog === 'submit' && (
        <SubmitDialog
          title={`${app.job_title} — ${app.company_name}`}
          duplicateWarning={dupWarning}
          onCancel={() => setDialog(null)}
          onSubmit={(s: SubmitInput) => run(() => api3.markSubmitted(app, s), 'Marked as submitted')}
        />
      )}
    </article>
  );
}
