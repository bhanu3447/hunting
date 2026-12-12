import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuotaMeter, ResumePreview } from './components';
import { DEFAULT_SETTINGS, EMPTY_RESUME, type GenerationRequest, type UsageSummary } from './types';
import { isQuotaPaused, SupabasePhase2Api, withQuotaPaused } from './api';
import { meter, noUsageYet, quotaStatus, resetHints } from './usage';

const usage = (today: number, month: number): UsageSummary => ({
  today: { requests: today, tokens_in: 0, tokens_out: 0 },
  month: { requests: month, tokens_in: 0, tokens_out: 0 },
});

describe('quota helpers', () => {
  it('meter: ok / high at 80% / full at the limit / off when the limit is 0', () => {
    expect(meter(10, 50)).toMatchObject({ pct: 20, remaining: 40, level: 'ok' });
    expect(meter(40, 50)).toMatchObject({ pct: 80, remaining: 10, level: 'high' });
    expect(meter(60, 50)).toMatchObject({ pct: 100, remaining: 0, level: 'full' });
    expect(meter(0, 0)).toMatchObject({ level: 'off', remaining: 0 });
  });

  it('quotaStatus: off, paused on daily/monthly limit, near limit, active', () => {
    expect(quotaStatus({ ...DEFAULT_SETTINGS, ai_enabled: false }, usage(0, 0), [])).toMatchObject({ label: 'AI off', paused: true });
    expect(quotaStatus(DEFAULT_SETTINGS, usage(50, 50), [])).toMatchObject({ label: 'Paused', tone: 'danger', reason: expect.stringMatching(/Daily/) });
    expect(quotaStatus(DEFAULT_SETTINGS, usage(1, 1000), [])).toMatchObject({ label: 'Paused', reason: expect.stringMatching(/Monthly/) });
    expect(quotaStatus(DEFAULT_SETTINGS, usage(45, 45), [])).toMatchObject({ label: 'Near limit', tone: 'warn', paused: false });
    expect(quotaStatus(DEFAULT_SETTINGS, usage(1, 1), [])).toMatchObject({ label: 'Active', tone: 'success' });
    const hit = { status: 'quota_paused', requested_at: new Date().toISOString() } as GenerationRequest;
    expect(quotaStatus(DEFAULT_SETTINGS, usage(1, 1), [hit])).toMatchObject({ label: 'Paused', reason: expect.stringMatching(/provider/) });
    // what the worker really writes: request done + result draft jd_analysis.quota_paused (copied by listRequests)
    const now = Date.now();
    const done = { status: 'done', requested_at: new Date(now - 3 * 86_400_000).toISOString(), processed_at: new Date(now - 60_000).toISOString(), quota_paused: true } as GenerationRequest;
    expect(quotaStatus(DEFAULT_SETTINGS, usage(1, 1), [done], now)).toMatchObject({ label: 'Paused', reason: expect.stringMatching(/provider/) });
    expect(quotaStatus(DEFAULT_SETTINGS, usage(1, 1), [{ ...done, quota_paused: false }], now)).toMatchObject({ label: 'Active' });
    const old = { ...done, processed_at: new Date(now - 2 * 86_400_000).toISOString() };
    expect(quotaStatus(DEFAULT_SETTINGS, usage(1, 1), [old], now)).toMatchObject({ label: 'Active' }); // older than a day
  });

  it('reset hints name the next month', () => {
    expect(resetHints(new Date(2026, 11, 12)).month).toBe('Resets on 1 Jan');
  });

  it('noUsageYet only when nothing was used or queued', () => {
    expect(noUsageYet(usage(0, 0), [{ day: '2026-12-12', requests: 0 }], [])).toBe(true);
    expect(noUsageYet(usage(0, 3), [], [])).toBe(false);
  });
});

describe('QuotaMeter', () => {
  it('shows used / limit, remaining and states the limit in text (not colour only)', () => {
    render(<QuotaMeter label="Today — AI requests" used={50} limit={50} reset="Resets at midnight" />);
    expect(screen.getByRole('progressbar', { name: 'Today — AI requests' })).toHaveAttribute('aria-valuetext', '50 of 50 requests used, limit reached');
    expect(screen.getByText('Limit reached')).toBeInTheDocument();
    expect(screen.getByText(/0 left · 100% used/)).toBeInTheDocument();
  });
});

describe('ResumePreview empty state', () => {
  it('shows a placeholder with a call to action instead of a blank paper', () => {
    render(<ResumePreview resume={structuredClone(EMPTY_RESUME)} />);
    expect(screen.getByTestId('resume-preview')).toHaveTextContent(/master resume is empty/i);
    expect(screen.getByRole('link', { name: 'Fill in master resume' })).toHaveAttribute('href', '#/resume');
  });

  it('uses the page-provided actions and still renders a resume with only projects', () => {
    const { unmount } = render(<ResumePreview resume={structuredClone(EMPTY_RESUME)} emptyAction={<button>Import resume</button>} />);
    expect(screen.getByRole('button', { name: 'Import resume' })).toBeInTheDocument();
    unmount();
    render(<ResumePreview resume={{ ...structuredClone(EMPTY_RESUME), projects: [{ name: 'Job hunter', tech: [], bullets: [] }] }} />);
    expect(screen.getByTestId('resume-preview')).toHaveTextContent('Job hunter');
  });
});

describe('quota_paused from the result draft (jd_analysis.quota_paused)', () => {
  const req = (id: string, result: string | null, status: GenerationRequest['status'] = 'done') =>
    ({ id, job_id: 'j', base_resume_id: 'b', use_ai: true, status, error: null, result_version_id: result, requested_at: '2026-12-12T00:00:00Z', processed_at: null }) as GenerationRequest;

  it('withQuotaPaused / isQuotaPaused', () => {
    const out = withQuotaPaused([req('r1', 'v1'), req('r2', 'v2'), req('r3', null), req('r4', null, 'quota_paused')], [
      { id: 'v1', jd_analysis: { keywords: [], required: [], preferred: [], responsibilities: [], seniority: '', quota_paused: true } },
      { id: 'v2', jd_analysis: null },
    ]);
    expect(out.map((r) => r.quota_paused)).toEqual([true, false, false, false]);
    expect(out.map(isQuotaPaused)).toEqual([true, false, false, true]); // legacy status still counts
  });

  it('supabase listRequests reads the result drafts jd_analysis', async () => {
    const calls: { table: string; select: string; ids?: string[] }[] = [];
    const sb = {
      from: (table: string) => {
        const rows = table === 'generation_requests'
          ? [req('r1', 'v1'), req('r2', null)]
          : [{ id: 'v1', jd_analysis: { quota_paused: true } }];
        const q = {
          select: (sel: string) => (calls.push({ table, select: sel }), q),
          order: () => q, limit: () => q, eq: () => q,
          in: (_c: string, ids: string[]) => ((calls[calls.length - 1].ids = ids), q),
          then: (res: (v: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
        };
        return q;
      },
    };
    const out = await new SupabasePhase2Api(async () => sb as never).listRequests('j');
    expect(out.map((r) => [r.id, r.status, r.quota_paused])).toEqual([['r1', 'done', true], ['r2', 'done', false]]);
    expect(calls[1]).toEqual({ table: 'resume_versions', select: 'id,jd_analysis', ids: ['v1'] });
  });
});
