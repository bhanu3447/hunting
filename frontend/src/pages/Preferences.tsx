import { useState, type FormEvent } from 'react';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { CheckboxGroup, ChipsInput, ErrorState, Field, PageHeader, Spinner } from '../components/ui';
import { errorMessage } from '../lib/data';
import { COMPONENT_KEYS, RULES, type Weights } from '../lib/match';
import { validatePrefs } from '../lib/prefs';
import { DEFAULT_PREFS, EMPLOYMENT_TYPES, SOURCES, WORK_MODES, type Preferences } from '../lib/types';

export function PreferencesPage() {
  const { api } = useApp();
  const prefs = useAsync(() => api.getPreferences());
  return (
    <>
      <PageHeader title="Job preferences" subtitle="Drive discovery and scoring. Saved to your account." />
      {prefs.error ? (
        <ErrorState message={prefs.error} onRetry={prefs.reload} />
      ) : prefs.data === undefined ? (
        <Spinner />
      ) : (
        <PrefsForm initial={{ ...DEFAULT_PREFS, ...(prefs.data ?? {}) }} />
      )}
    </>
  );
}

function PrefsForm({ initial }: { initial: Preferences }) {
  const { api, toast } = useApp();
  const [p, setP] = useState<Preferences>(initial);
  const [salary, setSalary] = useState(initial.salary_min?.toString() ?? '');
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Preferences>(k: K) => (v: Preferences[K]) => setP((x) => ({ ...x, [k]: v }));

  const salaryNum = salary.trim() === '' ? null : Number(salary);
  const candidate: Preferences = { ...p, salary_min: salaryNum, salary_currency: p.salary_currency?.trim().toUpperCase() || null };
  const error = salaryNum !== null && !Number.isFinite(salaryNum) ? 'Minimum salary must be a number' : validatePrefs(candidate);
  const weights: Weights = p.weights ?? (RULES.weights as Weights);
  const total = COMPONENT_KEYS.reduce((s, k) => s + (Number.isFinite(weights[k]) ? weights[k] : 0), 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (error) return;
    setBusy(true);
    try {
      await api.savePreferences(candidate);
      toast('Preferences saved', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="space-y-5" onSubmit={submit} noValidate>
      <section className="card grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <ChipsInput label="Target roles" values={p.target_roles} onChange={set('target_roles')} placeholder="e.g. java developer" />
        </div>
        <Field label="Min experience (years)">
          {(id) => <input id={id} type="number" min={0} max={60} step={0.5} className="input" value={p.min_experience} onChange={(e) => set('min_experience')(Number(e.target.value))} />}
        </Field>
        <Field label="Max experience (years)">
          {(id) => <input id={id} type="number" min={0} max={60} step={0.5} className="input" value={p.max_experience} onChange={(e) => set('max_experience')(Number(e.target.value))} />}
        </Field>
        <CheckboxGroup legend="Work modes" options={WORK_MODES} values={p.work_modes} onChange={set('work_modes')} />
        <CheckboxGroup legend="Employment types" options={EMPLOYMENT_TYPES} values={p.employment_types} onChange={set('employment_types')} />
        <div className="sm:col-span-2">
          <ChipsInput label="Locations" values={p.locations} onChange={set('locations')} />
        </div>
        <Field label="Minimum salary (optional)" hint="Leave empty if you don't want salary scored.">
          {(id) => <input id={id} type="number" min={0} className="input" value={salary} onChange={(e) => setSalary(e.target.value)} />}
        </Field>
        <Field label="Salary currency (optional)">
          {(id) => <input id={id} className="input uppercase" maxLength={3} placeholder="INR" value={p.salary_currency ?? ''} onChange={(e) => set('salary_currency')(e.target.value || null)} />}
        </Field>
        <div className="sm:col-span-2">
          <ChipsInput label="Excluded keywords" values={p.excluded_keywords} onChange={set('excluded_keywords')} placeholder="Jobs containing these are flagged ineligible" />
        </div>
      </section>

      <section className="card" aria-labelledby="w-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="w-h" className="font-semibold">Scoring weights</h2>
          <div className="flex items-center gap-3 text-sm">
            <span aria-live="polite">
              Total: <strong className={total === 100 ? 'text-emerald-600' : 'text-amber-600'}>{total}</strong>
              {total !== 100 && ' (normalised, 100 recommended)'}
            </span>
            <button type="button" className="btn-ghost" onClick={() => set('weights')(null)} disabled={!p.weights}>
              Reset to defaults
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {COMPONENT_KEYS.map((k) => (
            <Field key={k} label={k[0].toUpperCase() + k.slice(1)}>
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={0}
                  max={100}
                  className="input"
                  value={weights[k]}
                  onChange={(e) => set('weights')({ ...weights, [k]: e.target.value === '' ? 0 : Number(e.target.value) })}
                />
              )}
            </Field>
          ))}
        </div>
      </section>

      <section className="card grid gap-4 sm:grid-cols-3">
        <ChipsInput label="Greenhouse boards" values={p.greenhouse_boards} onChange={set('greenhouse_boards')} placeholder="board slug" />
        <ChipsInput label="Lever boards" values={p.lever_boards} onChange={set('lever_boards')} placeholder="company slug" />
        <ChipsInput label="Ashby boards" values={p.ashby_boards} onChange={set('ashby_boards')} placeholder="board name" />
        <ChipsInput label="SmartRecruiters boards" values={p.smartrecruiters_boards} onChange={set('smartrecruiters_boards')} placeholder="company id, e.g. BoschGroup" hint="Optional filters after ?: country, q (keywords), city, region, locationType, joined with &. Example: BoschGroup?country=in&q=java" />
        <ChipsInput label="Workable boards" values={p.workable_boards} onChange={set('workable_boards')} placeholder="account slug, e.g. weekday-1" />
        <div className="sm:col-span-2">
          <CheckboxGroup legend="Enabled sources (Tier 1, automated)" options={SOURCES} values={p.enabled_sources} onChange={set('enabled_sources')} />
        </div>
        <Field label="Daily discovery limit" hint="0–1000 new jobs per day.">
          {(id) => <input id={id} type="number" min={0} max={1000} step={1} className="input" value={p.daily_discover_limit} onChange={(e) => set('daily_discover_limit')(Number(e.target.value))} />}
        </Field>
      </section>

      <RunHours values={p.run_hours_ist} onChange={set('run_hours_ist')} />

      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <button className="btn-primary" type="submit" disabled={busy || !!error}>
        Save preferences
      </button>
    </form>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

export function RunHours({ values, onChange }: { values: number[]; onChange: (v: number[]) => void }) {
  const toggle = (h: number, on: boolean) => onChange((on ? [...values, h] : values.filter((x) => x !== h)).sort((a, b) => a - b));
  return (
    <section className="card">
      <fieldset>
        <legend className="label">Run hours (IST)</legend>
        <p className="mb-2 text-sm text-slate-500">Scheduled discovery runs happen at these hours (India time). Pick at least one.</p>
        <div className="flex flex-wrap gap-2">
          {HOURS.map((h) => (
            <label key={h} className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-sm transition hover:border-white/25">
              <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={values.includes(h)} onChange={(e) => toggle(h, e.target.checked)} />
              {hourLabel(h)}
            </label>
          ))}
        </div>
      </fieldset>
    </section>
  );
}
