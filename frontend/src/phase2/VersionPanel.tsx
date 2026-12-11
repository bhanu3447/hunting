// One resume version: preview, before/after, coverage, score, validation, cover letter, copy/print/download, approve/reject.
import { useState } from 'react';
import { useApp } from '../app/context';
import { ScoreBadge } from '../components/ui';
import { errorMessage } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { categoryFor } from '../lib/match';
import { ConfirmDialog, CoverageView, ResumeDiff, ResumePreview, ViolationList } from './components';
import { resumeText } from './rules';
import type { ResumeVersion, StructuredResume } from './types';
import { copyText, usePhase2Api } from './util';

const STATUS_CLASS: Record<string, string> = {
  draft: 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  rejected: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
};

export function StatusChip({ status }: { status: string }) {
  return <span className={`chip ${STATUS_CLASS[status] ?? STATUS_CLASS.draft}`}>{status}</span>;
}

function CoverLetter({ version, onSaved }: { version: ResumeVersion; onSaved: () => void }) {
  const { toast } = useApp();
  const api2 = usePhase2Api();
  const [text, setText] = useState(version.cover_letter ?? '');
  const srcKey = `${version.id}|${version.cover_letter ?? ''}`;
  const [src, setSrc] = useState(srcKey);
  if (src !== srcKey) {
    setSrc(srcKey);
    setText(version.cover_letter ?? '');
  }
  const save = async () => {
    try {
      await api2.updateCoverLetter(version.id, text);
      toast('Cover letter saved', 'success');
      onSaved();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  return (
    <section className="card">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold tracking-tight">Cover letter</h3>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => copyText(text).then(() => toast('Cover letter copied', 'success'))}>
            Copy
          </button>
          <button className="btn-secondary" disabled={text === (version.cover_letter ?? '')} onClick={save}>
            Save
          </button>
        </div>
      </div>
      <label className="sr-only" htmlFor={`cl-${version.id}`}>
        Cover letter text
      </label>
      <textarea id={`cl-${version.id}`} className="input" rows={12} value={text} onChange={(e) => setText(e.target.value)} />
      <p className="mt-1 text-xs text-slate-500">Uses only facts from your master resume plus the job title/company. Edit freely before sending.</p>
    </section>
  );
}

export function VersionPanel({ version, master, onChanged }: { version: ResumeVersion; master: StructuredResume; onChanged: () => void }) {
  const { toast } = useApp();
  const api2 = usePhase2Api();
  const [confirming, setConfirming] = useState(false);
  const ok = version.validation?.ok === true;

  const act = async (fn: () => Promise<void>, msg: string) => {
    try {
      await fn();
      toast(msg, 'success');
      onChanged();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const download = async (path: string) => {
    try {
      window.open(await api2.signedUrl(path), '_blank', 'noopener,noreferrer');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <strong>v{version.version}</strong>
          <span className="chip bg-indigo-50 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200">{version.generator}{version.ai_model ? ` · ${version.ai_model}` : ''}</span>
          <StatusChip status={version.status} />
          {version.estimated_score != null && <ScoreBadge score={version.estimated_score} category={categoryFor(version.estimated_score)} />}
          <span className="text-slate-500">{fmtDateTime(version.created_at)}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" onClick={() => copyText(resumeText(version.content)).then(() => toast('Resume text copied', 'success'))}>
            Copy resume text
          </button>
          <button className="btn-secondary" onClick={() => window.print()}>
            Print / Save as PDF
          </button>
          {version.pdf_path && (
            <button className="btn-secondary" onClick={() => download(version.pdf_path!)}>
              Download PDF
            </button>
          )}
          {version.docx_path && (
            <button className="btn-secondary" onClick={() => download(version.docx_path!)}>
              Download DOCX
            </button>
          )}
          <button className="btn-primary" disabled={!ok || version.status === 'approved'} title={ok ? undefined : 'Fix validation violations first'} onClick={() => setConfirming(true)}>
            Approve
          </button>
          <button className="btn-ghost text-rose-600" disabled={version.status === 'rejected'} onClick={() => act(() => api2.rejectVersion(version.id), 'Version rejected')}>
            Reject
          </button>
        </div>
      </div>

      <ViolationList validation={version.validation} />

      <div className="grid gap-4 xl:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">Live preview (single-column ATS)</h3>
          <ResumePreview resume={version.content} printable />
        </div>
        <div className="space-y-4">
          {version.keyword_coverage && (
            <section className="card">
              <h3 className="mb-2 text-base font-semibold tracking-tight">Keyword coverage</h3>
              <CoverageView coverage={version.keyword_coverage} />
              {version.keyword_coverage.missing.length > 0 && <p className="mt-2 text-xs text-slate-500">Missing keywords are not added: only skills in your master resume can appear.</p>}
            </section>
          )}
          <section className="card">
            <h3 className="mb-2 text-base font-semibold tracking-tight">Before / after</h3>
            <ResumeDiff before={master} after={version.content} />
          </section>
        </div>
      </div>

      <CoverLetter version={version} onSaved={onChanged} />

      <ConfirmDialog
        open={confirming}
        title="Approve this resume?"
        confirmLabel="Approve"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          act(() => api2.approveVersion(version), 'Resume approved for applications');
        }}
      >
        I have reviewed v{version.version} and confirm it contains only true information from my master resume.
      </ConfirmDialog>
    </div>
  );
}
