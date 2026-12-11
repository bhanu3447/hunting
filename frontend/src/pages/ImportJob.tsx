import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { MatchView } from '../components/MatchView';
import { ErrorState, Field, PageHeader, Spinner } from '../components/ui';
import { errorMessage } from '../lib/data';
import { dedupKey, findExistingCompanyTitle } from '../lib/dedup';
import { scoreJob } from '../lib/match';
import { DEFAULT_PREFS, EMPTY_PROFILE, type JobWithMatch, type NewJob } from '../lib/types';
import { safeHttpUrl } from '../lib/url';

const MAX_JD = 50_000;

interface Form {
  url: string;
  title: string;
  company: string;
  location: string;
  jd: string;
}

export function ImportJob() {
  const { api, toast } = useApp();
  const nav = useNavigate();
  const ctx = useAsync(async () => {
    const [profile, prefs, jobs, apps] = await Promise.all([api.getProfile(), api.getPreferences(), api.listJobs(), api.listApplications()]);
    return { profile: profile ?? EMPTY_PROFILE, prefs: prefs ?? DEFAULT_PREFS, jobs, apps };
  });
  const [form, setForm] = useState<Form>({ url: '', title: '', company: '', location: '', jd: '' });
  const [dup, setDup] = useState<{ key: string; job: JobWithMatch | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const urlError = form.url.trim() && !safeHttpUrl(form.url) ? 'Enter a valid http(s) URL' : null;
  const ready = form.title.trim().length > 0 && form.company.trim().length > 0;

  // Dedup key = same as Python (sha256 of normalized company|title|location); look it up as the user types.
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const key = await dedupKey(form.company, form.title, form.location);
        const job = await api.findJobByDedupKey(key);
        if (alive) setDup({ key, job });
      } catch {
        if (alive) setDup(null);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [api, ready, form.company, form.title, form.location]);

  const job = useMemo(
    () => ({ title: form.title.trim(), description: form.jd, tags: [], required_skills: [] }),
    [form.title, form.jd],
  );
  const existing = useMemo(
    () => (ctx.data && ready ? findExistingCompanyTitle(form.company, form.title, ctx.data.jobs, ctx.data.apps) : null),
    [ctx.data, ready, form.company, form.title],
  );
  const preview = useMemo(() => (ctx.data && ready ? scoreJob(job, ctx.data.profile, ctx.data.prefs) : null), [ctx.data, ready, job]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || urlError || !preview || !ctx.data || existing) return;
    setBusy(true);
    try {
      const key = await dedupKey(form.company, form.title, form.location);
      if (await api.findJobByDedupKey(key)) throw new Error('This job is already in your list');
      const newJob: NewJob = {
        source: 'manual', source_job_id: null, dedup_key: key, company_name: form.company.trim(), company_website: null, title: form.title.trim(),
        description: form.jd, required_skills: [], min_experience: null, max_experience: null, salary_min: null, salary_max: null,
        salary_currency: null, location: form.location.trim() || null, remote_status: 'unknown', india_eligibility: 'unknown',
        employment_type: 'unknown', payroll_type: 'unknown', posted_at: null, apply_url: safeHttpUrl(form.url), tags: [],
      };
      await api.insertJob(newJob, preview);
      toast('Job imported', 'success');
      nav('/jobs');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const isDup = (ready && dup?.job) || existing;
  return (
    <>
      <PageHeader title="Import job" subtitle="Paste a job from any portal (LinkedIn, Naukri, …). It is scored in your browser and saved as source “manual”." />
      <div className="grid gap-5 lg:grid-cols-2">
        <form className="card space-y-4" onSubmit={submit} noValidate>
          <Field label="Job URL" hint="Optional. Only http(s) links are accepted.">
            {(id) => (
              <input id={id} type="url" className="input" value={form.url} onChange={set('url')} maxLength={2000} aria-invalid={!!urlError} placeholder="https://…" />
            )}
          </Field>
          {urlError && <p className="text-sm text-rose-600">{urlError}</p>}
          <Field label="Job title *">{(id) => <input id={id} className="input" value={form.title} onChange={set('title')} maxLength={300} required />}</Field>
          <Field label="Company *">{(id) => <input id={id} className="input" value={form.company} onChange={set('company')} maxLength={200} required />}</Field>
          <Field label="Location">{(id) => <input id={id} className="input" value={form.location} onChange={set('location')} maxLength={200} />}</Field>
          <Field label="Job description" hint={`${form.jd.length.toLocaleString()} / ${MAX_JD.toLocaleString()} characters. Treated as untrusted text.`}>
            {(id) => <textarea id={id} className="input min-h-56" value={form.jd} onChange={set('jd')} maxLength={MAX_JD} />}
          </Field>
          {isDup && (
            <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">
              {dup?.job ? (
                <>Possible duplicate: “{dup.job.title}” at {dup.job.company_name} is already in your <Link className="underline tap-link" to="/jobs">jobs</Link>.</>
              ) : (
                <>Already {existing!.kind === 'job' ? 'in your jobs' : 'tracked as an application'}: “{existing!.title}” at {existing!.company}. Importing again is blocked.</>
              )}
            </p>
          )}
          <button type="submit" className="btn-primary" disabled={busy || !ready || !!urlError || !preview || !!isDup}>
            Save job
          </button>
        </form>
        <section className="card" aria-label="Live match preview">
          <h2 className="mb-3 font-semibold">Live preview</h2>
          {ctx.error ? (
            <ErrorState message={ctx.error} onRetry={ctx.reload} />
          ) : !ctx.data ? (
            <Spinner />
          ) : !preview ? (
            <p className="text-sm text-slate-500">Enter a title and company to see the score.</p>
          ) : (
            <>
              <dl className="mb-4 grid grid-cols-2 gap-1 text-sm">
                <dt className="text-slate-500">Work mode</dt>
                <dd>{preview.enriched.remote_status}</dd>
                <dt className="text-slate-500">India</dt>
                <dd>{preview.enriched.india_eligibility}</dd>
                <dt className="text-slate-500">Employment</dt>
                <dd>{preview.enriched.employment_type}</dd>
                <dt className="text-slate-500">Payroll</dt>
                <dd>{preview.enriched.payroll_type}</dd>
                <dt className="text-slate-500">Experience</dt>
                <dd>
                  {preview.enriched.min_experience === null ? 'unknown' : `${preview.enriched.min_experience}${preview.enriched.max_experience === null ? '+' : `–${preview.enriched.max_experience}`} yrs`}
                </dd>
              </dl>
              <MatchView score={preview.score} category={preview.category} ineligible={preview.ineligible} breakdown={preview.breakdown} />
            </>
          )}
        </section>
      </div>
    </>
  );
}
