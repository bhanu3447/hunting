import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuotaMeter, ResumePreview } from './components';
import { DEFAULT_SETTINGS, EMPTY_RESUME, type GenerationRequest, type UsageSummary } from './types';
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
