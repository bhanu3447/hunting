import { useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { DemoBadge, Drawer, EmptyState, ErrorState, Field, PageHeader } from '../components/ui';
import { Skeleton } from '../phase2/components';
import { errorMessage } from '../lib/data';
import { fmtDateTime, localDay } from '../lib/format';
import type { Application } from '../lib/types';
import { safeHttpUrl } from '../lib/url';
import { ApplicationSelect } from './components';
import { buildIcs } from './ics';
import { label, MODES, OUTCOMES, ROUNDS, type Interview, type InterviewInput, type Mode, type Outcome, type Round } from './types';
import { downloadFile, localInputToUtc, usePhase5Api, utcToLocalInput } from './util';

const DAY = 86_400_000;

function weekStart(offset: number, now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  d.setDate(d.getDate() + offset * 7);
  return d;
}

export function InterviewsPage() {
  const { api, toast } = useApp();
  const p5 = usePhase5Api();
  const [params] = useSearchParams();
  const { data, error, reload } = useAsync(async () => {
    const [apps, interviews] = await Promise.all([api.listApplications(), p5.listInterviews()]);
    return { apps, interviews, loadedAt: Date.now() };
  });
  const [editing, setEditing] = useState<Interview | 'new' | null>(null);
  const [week, setWeek] = useState(0);
  const appFilter = params.get('app') ?? '';

  const apps = useMemo(() => new Map((data?.apps ?? []).map((a) => [a.id, a])), [data]);
  const all = useMemo(() => (data?.interviews ?? []).filter((i) => !appFilter || i.application_id === appFilter), [data, appFilter]);
  const now = data?.loadedAt ?? 0;
  const upcoming = all.filter((i) => i.outcome === 'scheduled' && i.scheduled_at && Date.parse(i.scheduled_at) >= now - 3_600_000);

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

  const ics = (i: Interview) => {
    const a = apps.get(i.application_id);
    const text = buildIcs(i, { company: a?.company_name ?? 'Company', title: a?.job_title ?? 'Interview' });
    if (!text) return toast('Set a date and time first', 'error');
    downloadFile(`interview-${localDay(i.scheduled_at!)}.ics`, text, 'text/calendar;charset=utf-8');
  };

  const header = (
    <PageHeader
      title="Interviews"
      subtitle="Rounds, times (shown in your local time) and outcomes per application."
      actions={
        <>
          {p5.mode === 'mock' && <DemoBadge />}
          <button className="btn-primary" onClick={() => setEditing('new')} disabled={!data?.apps.length}>
            Add interview
          </button>
        </>
      }
    />
  );
  if (error) return (<>{header}<ErrorState message={error} onRetry={reload} /></>);
  if (!data) return (<>{header}<Skeleton label="Loading interviews" /></>);

  const start = weekStart(week);
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * DAY + 3_600_000 * 2)); // +2h: DST-safe day stepping
  const row = (i: Interview) => <InterviewRow key={i.id} i={i} app={apps.get(i.application_id)} onEdit={() => setEditing(i)} onIcs={() => ics(i)} />;

  return (
    <>
      {header}
      {!data.apps.length ? (
        <EmptyState title="No applications yet">Track an application first (Jobs → Track application, or the Tracker page), then add its interviews.</EmptyState>
      ) : (
        <div className="space-y-6">
          <section aria-labelledby="up-h">
            <h2 id="up-h" className="mb-2 text-lg font-semibold tracking-tight">Upcoming</h2>
            {upcoming.length ? <ul className="space-y-2">{upcoming.map(row)}</ul> : <p className="text-sm text-slate-500">No upcoming interviews.</p>}
          </section>

          <section aria-labelledby="wk-h" className="card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="wk-h" className="text-lg font-semibold tracking-tight">Week of {start.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</h2>
              <div className="flex gap-2">
                <button className="btn-secondary" onClick={() => setWeek(week - 1)} aria-label="Previous week">‹ Prev</button>
                <button className="btn-secondary" onClick={() => setWeek(0)} disabled={week === 0}>This week</button>
                <button className="btn-secondary" onClick={() => setWeek(week + 1)} aria-label="Next week">Next ›</button>
              </div>
            </div>
            <ol className="grid gap-2 sm:grid-cols-7">
              {days.map((d) => {
                const key = localDay(d);
                const items = all.filter((i) => i.scheduled_at && localDay(i.scheduled_at) === key);
                const today = key === localDay(new Date());
                return (
                  <li key={key} className={`min-h-16 rounded-lg border p-2 text-sm ${today ? 'border-indigo-400 bg-indigo-50 dark:border-indigo-700 dark:bg-indigo-950/40' : 'border-slate-200 dark:border-slate-800'}`}>
                    <p className="font-medium">{d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</p>
                    {items.map((i) => (
                      <button key={i.id} className="mt-1 block w-full rounded bg-indigo-100 px-1.5 py-1 text-left text-xs text-indigo-900 hover:bg-indigo-200 dark:bg-indigo-900/50 dark:text-indigo-100" onClick={() => setEditing(i)}>
                        {new Date(i.scheduled_at!).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · {apps.get(i.application_id)?.company_name ?? '—'}
                      </button>
                    ))}
                  </li>
                );
              })}
            </ol>
          </section>

          <section aria-labelledby="all-h">
            <h2 id="all-h" className="mb-2 text-lg font-semibold tracking-tight">All interviews</h2>
            {all.length ? <ul className="space-y-2">{all.map(row)}</ul> : <EmptyState title="No interviews yet">Use “Add interview” when a round is scheduled.</EmptyState>}
          </section>
        </div>
      )}

      <Drawer title={editing === 'new' ? 'Add interview' : 'Edit interview'} open={!!editing} onClose={() => setEditing(null)}>
        {editing && (
          <InterviewForm
            key={editing === 'new' ? 'new' : editing.id}
            initial={editing === 'new' ? null : editing}
            apps={data.apps}
            defaultApp={appFilter}
            onSubmit={async (input) => {
              const ok = editing === 'new' ? await act(() => p5.createInterview(input), 'Interview added') : await act(() => p5.updateInterview(editing.id, input), 'Interview saved');
              if (ok) setEditing(null);
            }}
            onDelete={
              editing === 'new'
                ? undefined
                : async () => {
                    if (window.confirm('Delete this interview?') && (await act(() => p5.deleteInterview(editing.id), 'Interview deleted'))) setEditing(null);
                  }
            }
          />
        )}
      </Drawer>
    </>
  );
}

function InterviewRow({ i, app, onEdit, onIcs }: { i: Interview; app?: Application; onEdit: () => void; onIcs: () => void }) {
  const link = safeHttpUrl(i.meeting_link);
  return (
    <li className="card flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {app ? `${app.company_name} — ${app.job_title}` : 'Unknown application'}
        </p>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {label(i.round)} · {fmtDateTime(i.scheduled_at)}
          {i.duration_min ? ` · ${i.duration_min} min` : ''}
          {i.mode ? ` · ${label(i.mode)}` : ''}
          {i.interviewer ? ` · ${i.interviewer}` : ''}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">{label(i.outcome)}</span>
        {link && (
          <a className="btn-ghost" href={link} target="_blank" rel="noopener noreferrer">
            Join ↗
          </a>
        )}
        <button className="btn-ghost" onClick={onIcs} disabled={!i.scheduled_at}>
          .ics
        </button>
        <button className="btn-secondary" onClick={onEdit}>
          Edit
        </button>
      </div>
    </li>
  );
}

function InterviewForm({ initial, apps, defaultApp, onSubmit, onDelete }: { initial: Interview | null; apps: Application[]; defaultApp: string; onSubmit: (i: InterviewInput) => void; onDelete?: () => void }) {
  const [appId, setAppId] = useState(initial?.application_id ?? (apps.some((a) => a.id === defaultApp) ? defaultApp : ''));
  const [round, setRound] = useState<Round>(initial?.round ?? 'screening');
  const [when, setWhen] = useState(utcToLocalInput(initial?.scheduled_at ?? null));
  const [duration, setDuration] = useState(String(initial?.duration_min ?? 60));
  const [mode, setMode] = useState<Mode | ''>(initial?.mode ?? 'video');
  const [link, setLink] = useState(initial?.meeting_link ?? '');
  const [interviewer, setInterviewer] = useState(initial?.interviewer ?? '');
  const [outcome, setOutcome] = useState<Outcome>(initial?.outcome ?? 'scheduled');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const linkBad = link.trim() !== '' && !safeHttpUrl(link);
  const dur = duration.trim() === '' ? null : Number(duration);
  const durBad = dur !== null && (!Number.isInteger(dur) || dur < 1 || dur > 600);
  const valid = !!appId && !linkBad && !durBad;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    onSubmit({
      application_id: appId, round, scheduled_at: localInputToUtc(when), duration_min: dur, mode: mode || null, meeting_link: safeHttpUrl(link),
      interviewer: interviewer.trim().slice(0, 200) || null, outcome, notes: notes.trim().slice(0, 5000) || null,
    });
  };
  const sel = <T extends string>(id: string, v: T | '', set: (v: T) => void, opts: readonly T[], blank?: string) => (
    <select id={id} className="input" value={v} onChange={(e) => set(e.target.value as T)}>
      {blank !== undefined && <option value="">{blank}</option>}
      {opts.map((o) => <option key={o} value={o}>{label(o)}</option>)}
    </select>
  );

  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
      <div className="sm:col-span-2">
        <Field label="Application *">{(id) => <ApplicationSelect id={id} apps={apps} value={appId} onChange={setAppId} />}</Field>
      </div>
      <Field label="Round">{(id) => sel(id, round, setRound, ROUNDS)}</Field>
      <Field label="Outcome">{(id) => sel(id, outcome, setOutcome, OUTCOMES)}</Field>
      <Field label="Date & time (local)" hint="Stored in UTC.">{(id) => <input id={id} type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} />}</Field>
      <Field label="Duration (minutes)">{(id) => <input id={id} type="number" inputMode="numeric" min={1} max={600} className="input" value={duration} onChange={(e) => setDuration(e.target.value)} aria-invalid={durBad} />}</Field>
      <Field label="Mode">{(id) => sel(id, mode, (v) => setMode(v), MODES, 'Not set')}</Field>
      <Field label="Interviewer">{(id) => <input id={id} className="input" value={interviewer} onChange={(e) => setInterviewer(e.target.value)} maxLength={200} />}</Field>
      <div className="sm:col-span-2">
        <Field label="Meeting link" hint="http(s) links only.">{(id) => <input id={id} type="url" inputMode="url" className="input" value={link} onChange={(e) => setLink(e.target.value)} aria-invalid={linkBad} placeholder="https://…" />}</Field>
        {linkBad && <p className="mt-1 text-sm text-rose-600">Enter a valid http(s) URL</p>}
        {durBad && <p className="mt-1 text-sm text-rose-600">Duration must be 1–600 minutes</p>}
      </div>
      <div className="sm:col-span-2">
        <Field label="Notes">{(id) => <textarea id={id} className="input min-h-24" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} />}</Field>
      </div>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button className="btn-primary" type="submit" disabled={!valid}>Save interview</button>
        {onDelete && <button className="btn-danger ml-auto" type="button" onClick={onDelete}>Delete</button>}
      </div>
    </form>
  );
}
