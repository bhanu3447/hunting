import { useState } from 'react';
import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { Badge } from '../components/Badge';
import { DemoBadge, EmptyState, ErrorState, Field, PageHeader } from '../components/ui';
import { QuotaMeter, Skeleton } from './components';
import { errorMessage } from '../lib/data';
import { noUsageYet, quotaStatus, resetHints } from './usage';
import { UsageHistoryChart } from './UsageHistoryChart';
import type { AiSettings } from './types';
import { usePhase2Api } from './util';

const clampInt = (v: string, max: number) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));

export function UsagePage() {
  const { api, toast } = useApp();
  const api2 = usePhase2Api();
  const data = useAsync(() => Promise.all([api2.getSettings(), api2.getUsage(), api2.listRequests(), api2.getUsageHistory(14)]), api2.mode);
  const [form, setForm] = useState<AiSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState<unknown>(undefined);
  if (data.data && data.data !== loaded) {
    setLoaded(data.data);
    setForm(data.data[0]);
  }

  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  if (!data.data || !form) return <Skeleton />;
  const [settings, usage, requests, history] = data.data;
  const status = quotaStatus(settings, usage, requests);
  const resets = resetHints();
  const empty = noUsageYet(usage, history, requests);
  const set = (patch: Partial<AiSettings>) => setForm({ ...form, ...patch });
  const save = async () => {
    setSaving(true);
    try {
      await api2.saveSettings(form);
      toast('AI settings saved', 'success');
      data.reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="AI usage & quota" subtitle="Free-tier budget for queued AI resume generation." actions={api.mode === 'mock' ? <DemoBadge /> : undefined} />
      {status.reason && (
        <div role="alert" className={`quota-alert card ${settings.ai_enabled ? 'quota-alert-paused' : 'quota-alert-off'}`}>
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            <Badge tone={status.tone}>{status.label}</Badge>
            <span>{status.reason}</span>
          </p>
          <p className="mt-2 text-sm text-slate-300">The app keeps working without AI: use “Generate instantly (rules, no AI)” or “Manual AI” (copy the prompt into any chat assistant and paste the JSON back) in the Resume builder.</p>
          <a className="btn-secondary mt-3" href="#/resume/builder">
            Open Resume builder
          </a>
        </div>
      )}
      <section className="card space-y-4" aria-labelledby="usage-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="usage-heading" className="text-base font-semibold tracking-tight">
            Usage vs limit
          </h2>
          <span className="flex items-center gap-2 text-sm text-slate-400">
            AI generation <Badge tone={status.tone}>{status.label}</Badge>
          </span>
        </div>
        {api.mode === 'mock' && <p className="text-xs text-slate-400">DEMO: no AI calls happen in mock mode, so usage stays at 0.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <QuotaMeter label="Today — AI requests" used={usage.today.requests} limit={settings.ai_daily_request_limit} reset={resets.day} />
          <QuotaMeter label="This month — AI requests" used={usage.month.requests} limit={settings.ai_monthly_request_limit} reset={resets.month} />
        </div>
        <p className="text-xs text-slate-400">
          Tokens this month: {usage.month.tokens_in.toLocaleString()} in / {usage.month.tokens_out.toLocaleString()} out (where the provider reports them).
        </p>
      </section>
      {empty ? (
        <EmptyState title="No AI requests yet" action={<a className="btn-primary" href="#/resume/builder">Open Resume builder</a>}>
          Queue an AI resume from the Resume builder (“Generate with AI (queued)”) and the daily history appears here. Instant (rules) and manual drafts never count against the quota.
        </EmptyState>
      ) : (
        <UsageHistoryChart history={history} />
      )}
      <section className="card space-y-3">
        <h2 className="text-base font-semibold tracking-tight">AI settings</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={form.ai_enabled} onChange={(e) => set({ ai_enabled: e.target.checked })} />
          AI generation enabled
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={form.auto_generate_for_excellent} onChange={(e) => set({ auto_generate_for_excellent: e.target.checked })} />
          Auto-generate a tailored resume for Excellent matches (still needs your approval)
        </label>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Model" hint={`Provider: ${form.ai_provider}. Empty = provider default.`}>
            {(id) => <input id={id} className="input" value={form.ai_model ?? ''} maxLength={80} onChange={(e) => set({ ai_model: e.target.value })} />}
          </Field>
          <Field label="Daily request limit" hint="0–1000">
            {(id) => <input id={id} type="number" min={0} max={1000} className="input" value={form.ai_daily_request_limit} onChange={(e) => set({ ai_daily_request_limit: clampInt(e.target.value, 1000) })} />}
          </Field>
          <Field label="Monthly request limit" hint="0–30000">
            {(id) => <input id={id} type="number" min={0} max={30000} className="input" value={form.ai_monthly_request_limit} onChange={(e) => set({ ai_monthly_request_limit: clampInt(e.target.value, 30000) })} />}
          </Field>
        </div>
        <button className="btn-primary" disabled={saving} onClick={save}>
          Save settings
        </button>
      </section>
    </div>
  );
}
