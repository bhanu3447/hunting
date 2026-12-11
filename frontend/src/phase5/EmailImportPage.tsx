import { useState, type ChangeEvent } from 'react';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, EmptyState, ErrorState, Field, PageHeader } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { errorMessage } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { statusLabel, type Application } from '../lib/types';
import { ApplicationSelect } from './components';
import { classifyEmail, excerptOf, MAX_EML_BYTES, maskPii, parseEmail, suggestApplication, suggestedStatus, suggestionBlockReason, suggestionPatch, type Classification, type ParsedEmail } from './email';
import { EMAIL_CLASSES, label, type EmailClass, type EmailEvent } from './types';
import { usePhase5Api } from './util';

interface Draft {
  email: ParsedEmail;
  result: Classification;
  cls: EmailClass;
  appId: string;
  saved: EmailEvent | null;
}

export function EmailImportPage() {
  const { api, toast } = useApp();
  const p5 = usePhase5Api();
  const { data, error, reload } = useAsync(async () => {
    const [apps, events] = await Promise.all([api.listApplications(), p5.listEmailEvents()]);
    return { apps, events };
  });
  const [raw, setRaw] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const analyse = (text: string) => {
    if (!text.trim()) return;
    const email = parseEmail(text);
    const result = classifyEmail(email.subject, email.body);
    const app = suggestApplication(email, data?.apps ?? []);
    setDraft({ email, result, cls: result.classification, appId: app?.id ?? '', saved: null });
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > MAX_EML_BYTES) return toast('File is larger than 1 MB', 'error');
    if (!/\.(eml|txt)$/i.test(f.name) && !/^(message\/rfc822|text\/plain)$/.test(f.type)) return toast('Choose an .eml (or .txt) file', 'error');
    const text = await f.text();
    setRaw('');
    analyse(text);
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

  const save = () =>
    run(async () => {
      if (!draft) return;
      const { email, result, cls, appId } = draft;
      const row = await p5.createEmailEvent({
        message_id: email.messageId, received_at: email.date, from_domain: email.fromDomain, subject: maskPii(email.subject).slice(0, 300) || null,
        classification: cls, confidence: cls === result.classification ? result.confidence : 1, application_id: appId || null, excerpt: excerptOf(email.body) || null, applied: false,
      });
      setDraft({ ...draft, saved: row });
      toast('Email saved (excerpt only, emails/phones masked)', 'success');
      reload();
    });

  const apply = (ev: EmailEvent, app: Application, text: string) =>
    run(async () => {
      const status = suggestedStatus(ev.classification, text);
      if (!status) return;
      const blocked = suggestionBlockReason(app, status, ev.classification);
      if (blocked) return toast(blocked, 'error');
      await api.updateApplication(app.id, suggestionPatch(app, status, ev));
      await p5.markEmailApplied(ev.id);
      if (draft?.saved?.id === ev.id) setDraft({ ...draft, saved: { ...ev, applied: true } });
      toast(`${app.company_name}: status set to ${statusLabel(status)}`, 'success');
      reload();
    });

  const header = <PageHeader title="Email import" subtitle="Paste a recruiter/ATS email or upload an .eml. Parsed in your browser; only a masked excerpt is stored." actions={p5.mode === 'mock' ? <DemoBadge /> : undefined} />;
  if (error) return (<>{header}<ErrorState message={error} onRetry={reload} /></>);
  if (!data) return (<>{header}<Skeleton /></>);
  const appsById = new Map(data.apps.map((a) => [a.id, a]));

  return (
    <>
      {header}
      <div className="card mb-4 space-y-3">
        <Field label="Email text" hint="Headers optional. HTML is stripped; nothing is rendered as HTML.">
          {(id) => <textarea id={id} className="input min-h-40 font-mono text-xs" value={raw} onChange={(e) => setRaw(e.target.value)} maxLength={MAX_EML_BYTES} placeholder={'Subject: Interview invitation\nFrom: Talent Team <jobs@example.com>\n\nHi, we would like to schedule an interview…'} />}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" onClick={() => analyse(raw)} disabled={!raw.trim()}>Analyse</button>
          <label className="btn-secondary cursor-pointer">
            Upload .eml
            <input type="file" accept=".eml,.txt,message/rfc822,text/plain" className="sr-only" onChange={onFile} />
          </label>
          <span className="text-xs text-slate-500">≤ 1 MB</span>
        </div>
      </div>

      {draft && (
        <section className="card mb-6 space-y-3" aria-labelledby="res-h">
          <h2 id="res-h" className="text-base font-semibold tracking-tight">Result</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-slate-500">Subject</dt>
            <dd className="break-words">{draft.email.subject || '—'}</dd>
            <dt className="text-slate-500">From</dt>
            <dd className="break-words">{draft.email.fromDomain ?? '—'}</dd>
            <dt className="text-slate-500">Date</dt>
            <dd>{fmtDateTime(draft.email.date)}</dd>
            <dt className="text-slate-500">Detected</dt>
            <dd>{label(draft.result.classification)} ({Math.round(draft.result.confidence * 100)}%)</dd>
          </dl>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Classification">
              {(id) => (
                <select id={id} className="input" value={draft.cls} disabled={!!draft.saved} onChange={(e) => setDraft({ ...draft, cls: e.target.value as EmailClass })}>
                  {EMAIL_CLASSES.map((c) => <option key={c} value={c}>{label(c)}</option>)}
                </select>
              )}
            </Field>
            <Field label="Application" hint={draft.appId ? 'Suggested from company name — change if wrong.' : 'No confident match — pick one or leave empty.'}>
              {(id) => <ApplicationSelect id={id} apps={data.apps} value={draft.appId} onChange={(v) => setDraft({ ...draft, appId: v })} allowEmpty="No application" />}
            </Field>
          </div>
          <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-950">{excerptOf(draft.email.body) || '(empty body)'}</p>
          <SuggestionBar draft={draft} app={appsById.get(draft.appId)} busy={busy} onSave={save} onApply={(ev, app) => apply(ev, app, `${draft.email.subject}\n${draft.email.body}`)} />
        </section>
      )}

      <section aria-labelledby="hist-h">
        <h2 id="hist-h" className="mb-2 text-lg font-semibold tracking-tight">Imported emails</h2>
        {data.events.length === 0 ? (
          <EmptyState title="No emails imported yet" />
        ) : (
          <ul className="space-y-2">
            {data.events.map((ev) => {
              const app = ev.application_id ? appsById.get(ev.application_id) : undefined;
              const status = suggestedStatus(ev.classification, `${ev.subject ?? ''}\n${ev.excerpt ?? ''}`);
              return (
                <li key={ev.id} className="card flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium">{ev.subject || '(no subject)'}</p>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {label(ev.classification)} · {ev.from_domain ?? 'unknown sender'} · {fmtDateTime(ev.received_at ?? ev.created_at)}
                      {app ? ` · ${app.company_name}` : ''}
                    </p>
                  </div>
                  {ev.applied ? (
                    <span className="chip bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">Applied</span>
                  ) : (
                    app && status && <button className="btn-secondary" disabled={busy} onClick={() => apply(ev, app, `${ev.subject ?? ''}\n${ev.excerpt ?? ''}`)}>Apply: {statusLabel(status)}</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

function SuggestionBar({ draft, app, busy, onSave, onApply }: { draft: Draft; app?: Application; busy: boolean; onSave: () => void; onApply: (ev: EmailEvent, app: Application) => void }) {
  const status = suggestedStatus(draft.cls, `${draft.email.subject}\n${draft.email.body}`);
  if (!draft.saved)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-primary" onClick={onSave} disabled={busy}>Save email</button>
        {app && status && <span className="text-sm text-slate-500">Suggested: {statusLabel(app.status)} → {statusLabel(status)} (you confirm after saving)</span>}
      </div>
    );
  if (draft.saved.applied) return <p className="text-sm text-emerald-700 dark:text-emerald-300">Saved and suggestion applied.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm">Saved.</span>
      {app && status && status !== app.status ? (
        <button className="btn-primary" onClick={() => onApply(draft.saved!, app)} disabled={busy}>
          Apply suggestion: {statusLabel(app.status)} → {statusLabel(status)}
        </button>
      ) : (
        <span className="text-sm text-slate-500">No status change suggested.</span>
      )}
    </div>
  );
}
