import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { Drawer, EmptyState, ErrorState, Field, PageHeader, Spinner } from '../components/ui';
import { downloadText, toCsv } from '../lib/csv';
import { errorMessage } from '../lib/data';
import { fmtDate, fmtDateTime, localDay } from '../lib/format';
import { APPLICATION_STATUSES, QUEUE_ONLY_HINT, QUEUE_ONLY_STATUSES, isBlockedStatusChange, statusLabel, type Application, type ApplicationInput, type ApplicationStatus } from '../lib/types';
import { safeHttpUrl } from '../lib/url';

const CSV_COLUMNS: { key: keyof Application & string; label: string }[] = [
  { key: 'company_name', label: 'Company' },
  { key: 'job_title', label: 'Job title' },
  { key: 'job_url', label: 'Job URL' },
  { key: 'status', label: 'Status' },
  { key: 'applied_at', label: 'Applied on' },
  { key: 'match_score', label: 'Match score' },
  { key: 'follow_up_date', label: 'Follow-up' },
  { key: 'recruiter_name', label: 'Recruiter' },
  { key: 'recruiter_contact', label: 'Recruiter contact' },
  { key: 'salary_notes', label: 'Salary notes' },
  { key: 'rejection_reason', label: 'Rejection reason' },
  { key: 'offer_details', label: 'Offer details' },
  { key: 'notes', label: 'Notes' },
  { key: 'created_at', label: 'Created' },
  { key: 'updated_at', label: 'Updated' },
];

const TEXT_FIELDS: { key: keyof ApplicationInput & string; label: string; area?: boolean }[] = [
  { key: 'recruiter_name', label: 'Recruiter name' },
  { key: 'recruiter_contact', label: 'Recruiter contact' },
  { key: 'confirmation', label: 'Confirmation / reference' },
  { key: 'salary_notes', label: 'Salary discussion', area: true },
  { key: 'offer_details', label: 'Offer details', area: true },
  { key: 'rejection_reason', label: 'Rejection reason', area: true },
  { key: 'notes', label: 'Notes', area: true },
];

export function Tracker() {
  const { api, toast } = useApp();
  const { data, error, reload } = useAsync(() => api.listApplications());
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data ?? []).filter(
      (a) =>
        (!statusFilter || a.status === statusFilter) &&
        (!s || `${a.company_name} ${a.job_title} ${a.notes ?? ''} ${a.recruiter_name ?? ''}`.toLowerCase().includes(s)),
    );
  }, [data, q, statusFilter]);
  const editing = data?.find((a) => a.id === editId) ?? null;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, 'success');
      reload();
      return true;
    } catch (e) {
      toast(errorMessage(e), 'error');
      return false;
    }
  };

  const exportCsv = () => downloadText(`applications-${localDay(new Date())}.csv`, toCsv(rows, CSV_COLUMNS));

  return (
    <>
      <PageHeader
        title="Application tracker"
        actions={
          <>
            <button className="btn-secondary" onClick={exportCsv} disabled={!rows.length}>
              Export CSV
            </button>
            <button className="btn-primary" onClick={() => setAdding(true)}>
              Add application
            </button>
          </>
        }
      />
      <div className="card mb-4 grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label htmlFor="t-q" className="label">Search</label>
          <input id="t-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Company, title, notes, recruiter" />
        </div>
        <div>
          <label htmlFor="t-status" className="label">Status</label>
          <select id="t-status" className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All</option>
            {APPLICATION_STATUSES.map((s) => (
              <option key={s} value={s}>{statusLabel(s)}</option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <Spinner label="Loading applications" />
      ) : rows.length === 0 ? (
        <EmptyState title={data.length ? 'No applications match' : 'No applications tracked yet'}>
          {data.length ? 'Clear the search or status filter.' : 'Use “Track application” on a job, or add one manually.'}
        </EmptyState>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
              <tr>
                <th className="p-3">Company / role</th>
                <th className="p-3">Status</th>
                <th className="p-3">Score</th>
                <th className="p-3">Follow-up</th>
                <th className="p-3">Updated</th>
                <th className="p-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                  <td className="p-3">
                    <div className="font-medium">{a.company_name}</div>
                    <div className="text-slate-500">{a.job_title}</div>
                  </td>
                  <td className="p-3">
                    <select
                      aria-label={`Status for ${a.company_name} ${a.job_title}`}
                      className="input py-1"
                      value={a.status}
                      title={QUEUE_ONLY_HINT}
                      onChange={(e) => !isBlockedStatusChange(a.status, e.target.value) && act(() => api.updateApplication(a.id, { status: e.target.value as ApplicationStatus }), 'Status updated')}
                    >
                      {APPLICATION_STATUSES.map((s) => (
                        <option key={s} value={s} disabled={isBlockedStatusChange(a.status, s)}>{statusLabel(s)}</option>
                      ))}
                    </select>
                  </td>
                  <td className="p-3 tabular-nums">{a.match_score ?? '—'}</td>
                  <td className="p-3">{fmtDate(a.follow_up_date)}</td>
                  <td className="p-3">{fmtDate(a.updated_at)}</td>
                  <td className="p-3 text-right">
                    <button className="btn-ghost" onClick={() => setEditId(a.id)}>Details</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Drawer title="Add application" open={adding} onClose={() => setAdding(false)}>
        <AddForm onSubmit={async (input) => (await act(() => api.createApplication(input), 'Application added')) && setAdding(false)} />
      </Drawer>
      <Drawer title={editing ? `${editing.company_name} — ${editing.job_title}` : ''} open={!!editing} onClose={() => setEditId(null)}>
        {editing && (
          <EditForm
            key={editing.id + editing.updated_at}
            app={editing}
            onSave={(patch) => act(() => api.updateApplication(editing.id, patch), 'Saved')}
            onDelete={async () => {
              if (window.confirm(`Delete the application for ${editing.company_name}?`)) {
                if (await act(() => api.deleteApplication(editing.id), 'Deleted')) setEditId(null);
              }
            }}
          />
        )}
      </Drawer>
    </>
  );
}

function AddForm({ onSubmit }: { onSubmit: (a: ApplicationInput) => void }) {
  const [company, setCompany] = useState('');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const urlBad = url.trim() !== '' && !safeHttpUrl(url);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!company.trim() || !title.trim() || urlBad) return;
    onSubmit({ company_name: company.trim(), job_title: title.trim(), job_url: safeHttpUrl(url), status: 'discovered' });
  };
  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <Field label="Company *">{(id) => <input id={id} className="input" value={company} onChange={(e) => setCompany(e.target.value)} maxLength={200} />}</Field>
      <Field label="Job title *">{(id) => <input id={id} className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />}</Field>
      <Field label="Job URL">{(id) => <input id={id} type="url" className="input" value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={urlBad} />}</Field>
      {urlBad && <p className="text-sm text-rose-600">Enter a valid http(s) URL</p>}
      <button className="btn-primary" type="submit" disabled={!company.trim() || !title.trim() || urlBad}>
        Add
      </button>
    </form>
  );
}

const PRE_SUBMIT = ['discovered', 'shortlisted', 'saved', 'resume_generated', ...QUEUE_ONLY_STATUSES.filter((s) => s !== 'application_submitted')];

function EditForm({ app, onSave, onDelete }: { app: Application; onSave: (p: Partial<ApplicationInput>) => void; onDelete: () => void }) {
  const { api } = useApp();
  const [f, setF] = useState<Partial<ApplicationInput>>({ ...app });
  const history = useAsync(() => api.listStatusHistory(app.id), app.updated_at);
  const set = (k: keyof ApplicationInput, v: string) => setF((x) => ({ ...x, [k]: v === '' ? null : v }));
  const url = safeHttpUrl(app.job_url);
  // Applied-on may only be edited once the submission went through the confirmation flow (or the app is past submission).
  const appliedEditable = Boolean((app as { submitted_confirmed_at?: string | null }).submitted_confirmed_at) || !PRE_SUBMIT.includes(app.status);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const patch: Partial<ApplicationInput> = {};
    for (const k of ['status', 'applied_at', 'follow_up_date', ...TEXT_FIELDS.map((t) => t.key)] as (keyof ApplicationInput)[]) {
      if (k === 'applied_at' && !appliedEditable) continue;
      if (k === 'status' && isBlockedStatusChange(app.status, String(f.status))) continue;
      if (f[k] !== app[k as keyof Application]) (patch as Record<string, unknown>)[k] = typeof f[k] === 'string' ? (f[k] as string).slice(0, 5000) : f[k];
    }
    if (Object.keys(patch).length) onSave(patch);
  };

  return (
    <div className="space-y-6">
      {url && (
        <a className="text-sm text-indigo-700 underline tap-link dark:text-indigo-300" href={url} target="_blank" rel="noopener noreferrer">
          Open job posting ↗
        </a>
      )}
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
        <Field label="Status">
          {(id) => (
            <>
              <select id={id} className="input" value={f.status} onChange={(e) => set('status', e.target.value)}>
                {APPLICATION_STATUSES.map((s) => (
                  <option key={s} value={s} disabled={isBlockedStatusChange(app.status, s)}>{statusLabel(s)}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">Approval and submission are done in the <Link className="underline tap-link" to="/applications/queue">Application queue</Link>.</p>
            </>
          )}
        </Field>
        <Field label="Applied on">{(id) => <input id={id} type="date" className="input" value={f.applied_at ?? ''} disabled={!appliedEditable} title={appliedEditable ? undefined : 'Set through “Mark as submitted” in the Application queue'} onChange={(e) => set('applied_at', e.target.value)} />}</Field>
        <Field label="Follow-up date">{(id) => <input id={id} type="date" className="input" value={f.follow_up_date ?? ''} onChange={(e) => set('follow_up_date', e.target.value)} />}</Field>
        {TEXT_FIELDS.map((t) => (
          <div key={t.key} className={t.area ? 'sm:col-span-2' : ''}>
            <Field label={t.label}>
              {(id) =>
                t.area ? (
                  <textarea id={id} className="input min-h-20" value={(f[t.key] as string | null) ?? ''} onChange={(e) => set(t.key, e.target.value)} maxLength={5000} />
                ) : (
                  <input id={id} className="input" value={(f[t.key] as string | null) ?? ''} onChange={(e) => set(t.key, e.target.value)} maxLength={300} />
                )
              }
            </Field>
          </div>
        ))}
        <div className="flex gap-2 sm:col-span-2">
          <button className="btn-primary" type="submit">Save changes</button>
          <button className="btn-danger ml-auto" type="button" onClick={onDelete}>Delete</button>
        </div>
      </form>
      <section aria-labelledby="hist-h">
        <h3 id="hist-h" className="mb-2 font-medium">Status history</h3>
        {history.error ? (
          <ErrorState message={history.error} onRetry={history.reload} />
        ) : !history.data ? (
          <Spinner />
        ) : history.data.length === 0 ? (
          <p className="text-sm text-slate-500">No history yet.</p>
        ) : (
          <ol className="space-y-1 border-l border-slate-200 pl-4 text-sm dark:border-slate-700">
            {history.data.map((h) => (
              <li key={h.id}>
                <span className="text-slate-500">{fmtDateTime(h.changed_at)}</span> — {h.from_status ? `${statusLabel(h.from_status)} → ` : ''}
                <strong>{statusLabel(h.to_status)}</strong>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
