import { useState, type ReactNode } from 'react';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { ChipsInput, DemoBadge, EmptyState, ErrorState, Field, PageHeader } from '../components/ui';
import { Skeleton } from './components';
import { downloadText } from '../lib/csv';
import { errorMessage } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { ConfirmDialog, ResumePreview } from './components';
import { docxToText, parseResumeText, pdfToText } from './importText';
import { schemaProblems } from './rules';
import type { EducationEntry, ExperienceEntry, ProjectEntry, StructuredResume } from './types';
import { EMPTY_RESUME } from './types';
import { usePhase2Api } from './util';

const IMPORT_ID = 'master-resume-import';
const EDITOR_ID = 'master-resume-editor';

/** Empty-preview CTAs: open the import panel, or jump to the first editor field (Full name). */
function openImport() {
  const d = document.getElementById(IMPORT_ID) as HTMLDetailsElement | null;
  if (!d) return;
  d.open = true;
  d.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  d.querySelector('textarea')?.focus({ preventScroll: true });
}
function focusFirstField() {
  const input = document.querySelector<HTMLInputElement>(`#${EDITOR_ID} input`);
  input?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  input?.focus({ preventScroll: true });
}
const EMPTY_PREVIEW_ACTIONS = (
  <>
    <button type="button" className="btn-primary" onClick={openImport}>
      Import resume (PDF, DOCX, text)
    </button>
    <button type="button" className="btn-secondary" onClick={focusFirstField}>
      Fill in the form
    </button>
  </>
);

const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);

function TextField({ label, value, onChange, placeholder }: { label: string; value: string | undefined; onChange: (v: string) => void; placeholder?: string }) {
  return <Field label={label}>{(id) => <input id={id} className="input" value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}</Field>;
}

function LinesField({ label, values, onChange, rows = 4 }: { label: string; values: string[] | undefined; onChange: (v: string[]) => void; rows?: number }) {
  const [text, setText] = useState((values ?? []).join('\n'));
  const [src, setSrc] = useState(values);
  if (src !== values) {
    // props changed (parse/import/reorder): resync the text box during render
    setSrc(values);
    setText((values ?? []).join('\n'));
  }
  return (
    <Field label={label} hint="One per line">
      {(id) => <textarea id={id} className="input" rows={rows} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => onChange(lines(text))} />}
    </Field>
  );
}

/** Repeating group editor (experience, projects, education). */
function ListEditor<T>({ title, items, blank, onChange, render }: { title: string; items: T[]; blank: T; onChange: (v: T[]) => void; render: (item: T, set: (patch: Partial<T>) => void) => ReactNode }) {
  return (
    <fieldset className="card space-y-3">
      <legend className="px-1 font-medium">{title}</legend>
      {items.map((it, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          {render(it, (patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x))))}
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" disabled={i === 0} onClick={() => onChange(items.map((x, j) => (j === i - 1 ? items[i] : j === i ? items[i - 1] : x)))}>
              ↑ Move up
            </button>
            <button type="button" className="btn-ghost text-rose-600" onClick={() => onChange(items.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <button type="button" className="btn-secondary" onClick={() => onChange([...items, structuredClone(blank)])}>
        + Add {title.toLowerCase().replace(/s$/, '')}
      </button>
    </fieldset>
  );
}

function ImportPanel({ onUse }: { onUse: (r: StructuredResume) => void }) {
  const { toast } = useApp();
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<StructuredResume | null>(null);
  const [busy, setBusy] = useState(false);
  const onFile = async (f: File | undefined, read: (b: ArrayBuffer) => Promise<string>) => {
    if (!f) return;
    setBusy(true);
    try {
      if (f.size > 5 * 1024 * 1024) throw new Error('File is larger than 5 MB');
      setText(await read(await f.arrayBuffer()));
      toast('Text loaded: review it, then press Parse text', 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <details id={IMPORT_ID} className="card">
      <summary className="cursor-pointer py-1 font-semibold">Import from resume text</summary>
      <p className="mt-2 text-sm text-slate-500">Load a PDF or DOCX, or paste your resume text. Scanned (image-only) PDFs have no text to read; paste it instead.</p>
      <Field label="Resume text">{(id) => <textarea id={id} className="input mt-2 font-mono" rows={8} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary" disabled={!text.trim()} onClick={() => setDraft(parseResumeText(text))}>
          Parse text
        </button>
        <label className="btn-ghost cursor-pointer">
          {busy ? 'Reading…' : 'Load PDF'}
          <input type="file" accept=".pdf,application/pdf" className="sr-only" disabled={busy} onChange={(e) => { void onFile(e.target.files?.[0], pdfToText); e.target.value = ''; }} />
        </label>
        <label className="btn-ghost cursor-pointer">
          Load DOCX
          <input type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="sr-only" disabled={busy} onChange={(e) => { void onFile(e.target.files?.[0], docxToText); e.target.value = ''; }} />
        </label>
      </div>
      <ConfirmDialog
        open={!!draft}
        title="Use parsed resume?"
        confirmLabel="Replace editor content"
        onCancel={() => setDraft(null)}
        onConfirm={() => {
          onUse(draft!);
          setDraft(null);
        }}
      >
        Found {draft?.experience.length ?? 0} experience entries, {draft?.skills.length ?? 0} skills, {draft?.education?.length ?? 0} education entries. The parser is heuristic: review every field before confirming.
      </ConfirmDialog>
    </details>
  );
}

function ResumeEditor({ r, set }: { r: StructuredResume; set: (patch: Partial<StructuredResume>) => void }) {
  return (
    <div id={EDITOR_ID} className="space-y-4">
      <div className="card grid gap-3 md:grid-cols-2">
        <TextField label="Full name" value={r.name} onChange={(name) => set({ name })} />
        <TextField label="Headline" value={r.headline} onChange={(headline) => set({ headline })} placeholder="Java Full Stack Developer" />
        <TextField label="Email" value={r.contact.email} onChange={(email) => set({ contact: { ...r.contact, email } })} />
        <TextField label="Phone" value={r.contact.phone} onChange={(phone) => set({ contact: { ...r.contact, phone } })} />
        <TextField label="Location" value={r.contact.location} onChange={(location) => set({ contact: { ...r.contact, location } })} />
        <ChipsInput label="Links" values={r.contact.links ?? []} onChange={(links) => set({ contact: { ...r.contact, links } })} placeholder="https://github.com/…" />
      </div>
      <div className="card space-y-3">
        <Field label="Summary">{(id) => <textarea id={id} className="input" rows={4} value={r.summary} onChange={(e) => set({ summary: e.target.value })} />}</Field>
        <ChipsInput label="Skills" values={r.skills} onChange={(skills) => set({ skills })} />
      </div>
      <ListEditor<ExperienceEntry>
        title="Experience"
        items={r.experience}
        blank={{ company: '', title: '', location: '', start: '', end: 'Present', bullets: [] }}
        onChange={(experience) => set({ experience })}
        render={(e, s) => (
          <>
            <div className="grid gap-2 md:grid-cols-2">
              <TextField label="Title" value={e.title} onChange={(title) => s({ title })} />
              <TextField label="Company" value={e.company} onChange={(company) => s({ company })} />
              <TextField label="Location" value={e.location} onChange={(location) => s({ location })} />
              <div className="grid grid-cols-2 gap-2">
                <TextField label="Start (YYYY-MM)" value={e.start} onChange={(start) => s({ start })} />
                <TextField label="End (YYYY-MM / Present)" value={e.end} onChange={(end) => s({ end })} />
              </div>
            </div>
            <LinesField label="Bullets" values={e.bullets} onChange={(bullets) => s({ bullets })} />
          </>
        )}
      />
      <ListEditor<ProjectEntry>
        title="Projects"
        items={r.projects ?? []}
        blank={{ name: '', tech: [], bullets: [] }}
        onChange={(projects) => set({ projects })}
        render={(p, s) => (
          <>
            <TextField label="Project name" value={p.name} onChange={(name) => s({ name })} />
            <ChipsInput label="Tech" values={p.tech ?? []} onChange={(tech) => s({ tech })} />
            <LinesField label="Bullets" values={p.bullets} onChange={(bullets) => s({ bullets })} rows={3} />
          </>
        )}
      />
      <ListEditor<EducationEntry>
        title="Education"
        items={r.education ?? []}
        blank={{ degree: '', institution: '', year: '', grade: '' }}
        onChange={(education) => set({ education })}
        render={(ed, s) => (
          <div className="grid gap-2 md:grid-cols-2">
            <TextField label="Degree" value={ed.degree} onChange={(degree) => s({ degree })} />
            <TextField label="Institution" value={ed.institution} onChange={(institution) => s({ institution })} />
            <TextField label="Year" value={ed.year} onChange={(year) => s({ year })} />
            <TextField label="Grade" value={ed.grade} onChange={(grade) => s({ grade })} />
          </div>
        )}
      />
      <div className="card">
        <LinesField label="Certifications" values={r.certifications} onChange={(certifications) => set({ certifications })} rows={3} />
      </div>
    </div>
  );
}

export function MasterResumePage() {
  const { api, toast } = useApp();
  const api2 = usePhase2Api();
  const master = useAsync(() => api2.getMaster(), api2.mode);
  const [draft, setDraft] = useState<StructuredResume | null>(null);
  const [busy, setBusy] = useState(false);

  const [loaded, setLoaded] = useState<unknown>(undefined);
  if (master.data !== undefined && master.data !== loaded) {
    setLoaded(master.data);
    setDraft(master.data?.structured ? structuredClone(master.data.structured) : structuredClone(EMPTY_RESUME));
  }

  if (master.error) return <ErrorState message={master.error} onRetry={master.reload} />;
  if (master.loading && !draft) return <Skeleton />;
  if (master.data === null)
    return (
      <>
        <PageHeader title="Master resume" />
        <EmptyState title="No master resume yet" action={<a className="btn-primary" href="#/profile">Upload resume on Profile</a>}>Upload your resume (PDF/DOCX) on the Profile page and mark it as master; its structured content is edited here. You can also import text from a PDF or DOCX once the editor opens.</EmptyState>
      </>
    );
  if (!draft) return <Skeleton />;

  const set = (patch: Partial<StructuredResume>) => setDraft({ ...draft, ...patch });
  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok, 'success');
      master.reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const importJson = async (f: File | undefined) => {
    if (!f) return;
    try {
      const x: unknown = JSON.parse(await f.text());
      const problems = schemaProblems(x);
      if (problems.length) throw new Error(`Invalid resume JSON: ${problems.slice(0, 3).join('; ')}`);
      setDraft(x as StructuredResume);
      toast('JSON loaded into the editor — review, then save or confirm', 'info');
    } catch (e) {
      toast(e instanceof SyntaxError ? 'Not valid JSON' : errorMessage(e), 'error');
    }
  };
  const confirmed = master.data?.structured_confirmed_at;
  const problems = schemaProblems(draft);

  return (
    <div>
      <PageHeader
        title="Master resume"
        subtitle="The only source of facts for tailored resumes. Tailoring may reorder or reword, never add."
        actions={
          <>
            {api.mode === 'mock' && <DemoBadge />}
            <button className="btn-secondary" onClick={() => downloadText('master-resume.json', JSON.stringify(draft, null, 2), 'application/json')}>
              Export JSON
            </button>
            <label className="btn-secondary cursor-pointer">
              Import JSON
              <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => importJson(e.target.files?.[0])} />
            </label>
          </>
        }
      />
      <p role="status" className={`mb-5 rounded-xl border px-4 py-3 text-sm ${confirmed ? 'border-emerald-300/30 bg-emerald-300/10 text-emerald-700 dark:text-emerald-200' : 'border-yellow-300/30 bg-yellow-300/10 text-amber-700 dark:text-yellow-200'}`}>
        {confirmed ? `Confirmed as authoritative on ${fmtDateTime(confirmed)}. Saving edits clears the confirmation.` : 'Not confirmed yet: resume generation is disabled until you confirm.'}
      </p>
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-4">
          <ImportPanel onUse={(r) => setDraft(r)} />
          <ResumeEditor r={draft} set={set} />
          {problems.length > 0 && <p className="text-sm text-rose-600">Fix before confirming: {problems.join('; ')}</p>}
          <div className="sticky bottom-0 flex gap-2 bg-white/80 py-3 backdrop-blur dark:bg-black">
            <button className="btn-secondary" disabled={busy} onClick={() => run(() => api2.saveStructured(draft), 'Draft saved (not confirmed)')}>
              Save draft
            </button>
            <button className="btn-primary" title={!draft.name.trim() ? 'Enter your full name first' : problems.length ? 'Fix the listed problems first' : undefined} disabled={busy || problems.length > 0 || !draft.name.trim()} onClick={() => run(() => api2.confirmStructured(draft), 'Master resume confirmed')}>
              Confirm as authoritative
            </button>
          </div>
        </div>
        <div className="xl:sticky xl:top-20 xl:self-start">
          <h2 className="section-title mb-3">Preview</h2>
          <ResumePreview resume={draft} emptyAction={EMPTY_PREVIEW_ACTIONS} />
        </div>
      </div>
    </div>
  );
}
