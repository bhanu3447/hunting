import { useRef, useState, type FormEvent } from 'react';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { ChipsInput, EmptyState, ErrorState, Field, PageHeader, Spinner } from '../components/ui';
import { errorMessage } from '../lib/data';
import { fmtDate } from '../lib/format';
import { EMPTY_PROFILE, type Profile, type Resume } from '../lib/types';
import { validateResume } from '../lib/upload';

function numOrNull(s: string): number | null {
  if (s.trim() === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function ProfilePage() {
  const { api } = useApp();
  const profile = useAsync(() => api.getProfile());
  return (
    <>
      <PageHeader title="Candidate profile" subtitle="Used for matching. Stored privately in your account." />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      {profile.error ? (
        <ErrorState message={profile.error} onRetry={profile.reload} />
      ) : profile.data === undefined ? (
        <Spinner />
      ) : (
        <ProfileForm initial={profile.data ?? EMPTY_PROFILE} />
      )}
      <Resumes />
      </div>
    </>
  );
}

function ProfileForm({ initial }: { initial: Profile }) {
  const { api, toast } = useApp();
  const [p, setP] = useState<Profile>(initial);
  const [years, setYears] = useState(initial.years_experience?.toString() ?? '');
  const [notice, setNotice] = useState(initial.notice_period_days?.toString() ?? '');
  const [busy, setBusy] = useState(false);
  const str = (k: keyof Profile) => (e: { target: { value: string } }) => setP((x) => ({ ...x, [k]: e.target.value || null }));

  const y = numOrNull(years);
  const n = numOrNull(notice);
  const yearsErr = years.trim() !== '' && (y === null || y < 0 || y > 60) ? 'Years must be between 0 and 60' : null;
  const noticeErr = notice.trim() !== '' && (n === null || n < 0 || n > 365 || !Number.isInteger(n)) ? 'Notice must be a whole number of days, 0–365' : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (yearsErr || noticeErr) return;
    setBusy(true);
    try {
      await api.saveProfile({ ...p, years_experience: y === null ? null : Math.round(y * 10) / 10, notice_period_days: n });
      toast('Profile saved', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
      <Field label="Full name">{(id) => <input id={id} className="input" value={p.full_name ?? ''} onChange={str('full_name')} maxLength={120} autoComplete="name" />}</Field>
      <Field label="Headline">{(id) => <input id={id} className="input" value={p.headline ?? ''} onChange={str('headline')} maxLength={200} />}</Field>
      <Field label="Location">{(id) => <input id={id} className="input" value={p.location ?? ''} onChange={str('location')} maxLength={120} />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Years of experience">
          {(id) => <input id={id} type="number" min={0} max={60} step={0.5} className="input" value={years} onChange={(e) => setYears(e.target.value)} aria-invalid={!!yearsErr} />}
        </Field>
        <Field label="Notice period (days)">
          {(id) => <input id={id} type="number" min={0} max={365} step={1} className="input" value={notice} onChange={(e) => setNotice(e.target.value)} aria-invalid={!!noticeErr} />}
        </Field>
      </div>
      {(yearsErr || noticeErr) && <p className="text-sm text-rose-600 sm:col-span-2">{yearsErr ?? noticeErr}</p>}
      <div className="sm:col-span-2">
        <ChipsInput label="Skills" values={p.skills} onChange={(skills) => setP((x) => ({ ...x, skills }))} placeholder="e.g. Java, Spring Boot — Enter to add" />
      </div>
      <div className="sm:col-span-2">
        <Field label="Summary">{(id) => <textarea id={id} className="input min-h-28" value={p.summary ?? ''} onChange={str('summary')} maxLength={4000} />}</Field>
      </div>
      <div>
        <button className="btn-primary" type="submit" disabled={busy || !!yearsErr || !!noticeErr}>
          Save profile
        </button>
      </div>
    </form>
  );
}

function Resumes() {
  const { api, toast } = useApp();
  const list = useAsync(() => api.listResumes());
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok, 'success');
      list.reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const onFile = (file: File | undefined) => {
    setErr(null);
    if (!file) return;
    const v = validateResume(file);
    if (!v.ok) {
      setErr(v.error ?? 'Invalid file');
      if (input.current) input.current.value = '';
      return;
    }
    act(() => api.uploadResume(file), 'Resume uploaded').finally(() => {
      if (input.current) input.current.value = '';
    });
  };

  const del = (r: Resume) => window.confirm(`Delete ${r.file_name}?`) && act(() => api.deleteResume(r), 'Resume deleted');

  return (
    <section className="card xl:mt-0" aria-labelledby="res-h">
      <h2 id="res-h" className="mb-1 font-semibold">Resumes</h2>
      <p className="mb-3 text-sm text-slate-500">PDF or DOCX, up to 5 MB. Stored in a private bucket; only you can read it.</p>
      <label htmlFor="resume-file" className="label">Upload resume</label>
      <input
        id="resume-file"
        ref={input}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        disabled={busy}
        onChange={(e) => onFile(e.target.files?.[0])}
        className="block text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:px-3 file:py-2 file:text-white"
      />
      {err && <p role="alert" className="mt-2 text-sm text-rose-600">{err}</p>}
      {api.mode === 'mock' && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Demo mode: only file details are kept, not the file itself.</p>}
      <div className="mt-4">
        {list.error ? (
          <ErrorState message={list.error} onRetry={list.reload} />
        ) : !list.data ? (
          <Spinner />
        ) : list.data.length === 0 ? (
          <EmptyState title="No resumes uploaded" />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {list.data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="font-medium">{r.file_name}</span>
                <span className="text-slate-500">{(r.size_bytes / 1024).toFixed(0)} KB · {fmtDate(r.created_at)}</span>
                {r.is_master && <span className="chip bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">Master</span>}
                <span className="ml-auto flex gap-2">
                  {!r.is_master && (
                    <button className="btn-ghost" disabled={busy} onClick={() => act(() => api.setMasterResume(r.id), 'Master resume set')}>
                      Set as master
                    </button>
                  )}
                  <button className="btn-ghost text-rose-600" disabled={busy} onClick={() => del(r)} aria-label={`Delete ${r.file_name}`}>
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
