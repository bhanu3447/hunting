import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MockApi } from '../lib/mockApi';
import { findExistingCompanyTitle } from '../lib/dedup';
import { validatePrefs } from '../lib/prefs';
import { CHIP_REMOVE_CLASS, TAP_LINK_CLASS, TAP_TARGET_CLASS } from '../lib/tap';
import { DEFAULT_PREFS } from '../lib/types';
import { MockPhase2Api, usageHistory } from '../phase2/api';
import { MockPhase3Api } from '../phase3/api';
import { renderApp } from '../test/render';

describe('Preferences run hours (IST)', () => {
  it('defaults to 8/13/19 and validates at least one whole hour 0-23', () => {
    expect(DEFAULT_PREFS.run_hours_ist).toEqual([8, 13, 19]);
    expect(validatePrefs(DEFAULT_PREFS)).toBeNull();
    expect(validatePrefs({ ...DEFAULT_PREFS, run_hours_ist: [] })).toMatch(/at least one/i);
    expect(validatePrefs({ ...DEFAULT_PREFS, run_hours_ist: [24] })).toMatch(/0 and 23/);
    expect(validatePrefs({ ...DEFAULT_PREFS, run_hours_ist: [1.5] })).toMatch(/0 and 23/);
  });

  it('saves the selected hours in mock mode and blocks an empty selection', async () => {
    const { api } = await renderApp('/preferences');
    const group = await screen.findByRole('group', { name: 'Run hours (IST)' });
    expect(within(group).getByText(/runs happen at these hours/i)).toBeInTheDocument();
    expect(within(group).getByLabelText('08:00')).toBeChecked();
    await userEvent.click(within(group).getByLabelText('06:00'));
    await userEvent.click(within(group).getByLabelText('13:00'));
    await userEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
    await waitFor(async () => expect((await api.getPreferences())?.run_hours_ist).toEqual([6, 8, 19]));
    for (const h of ['06:00', '08:00', '19:00']) await userEvent.click(within(group).getByLabelText(h));
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/at least one run hour/i);
  });
});

describe('Preferences SmartRecruiters / Workable boards (0006)', () => {
  it('defaults to empty boards with both sources enabled, and validates slugs', () => {
    expect(DEFAULT_PREFS.smartrecruiters_boards).toEqual([]);
    expect(DEFAULT_PREFS.workable_boards).toEqual([]);
    expect(DEFAULT_PREFS.enabled_sources).toEqual(expect.arrayContaining(['smartrecruiters', 'workable']));
    expect(validatePrefs({ ...DEFAULT_PREFS, smartrecruiters_boards: ['BoschGroup'], workable_boards: ['weekday-1'] })).toBeNull();
    expect(validatePrefs({ ...DEFAULT_PREFS, smartrecruiters_boards: ['bad id!'] })).toMatch(/bad id!/);
    expect(validatePrefs({ ...DEFAULT_PREFS, workable_boards: ['a/b'] })).toMatch(/slug/);
  });

  it('fills defaults for demo state saved before the board columns existed', async () => {
    const api = new MockApi();
    const old: Partial<typeof DEFAULT_PREFS> = { ...DEFAULT_PREFS, target_roles: ['old'] };
    delete old.smartrecruiters_boards;
    delete old.workable_boards;
    await api.savePreferences(old as typeof DEFAULT_PREFS);
    const got = await api.getPreferences();
    expect(got?.target_roles).toEqual(['old']);
    expect([got?.smartrecruiters_boards, got?.workable_boards]).toEqual([[], []]);
  });

  it('adds boards like the other ATS fields and saves them in mock mode', async () => {
    const { api } = await renderApp('/preferences');
    const sr = await screen.findByLabelText('SmartRecruiters boards');
    await userEvent.type(sr, 'BoschGroup{Enter}');
    await userEvent.type(screen.getByLabelText('Workable boards'), 'weekday-1{Enter}');
    expect(screen.getByRole('button', { name: 'Remove weekday-1' })).toBeInTheDocument();
    const sources = screen.getByRole('group', { name: /Enabled sources/ });
    expect(within(sources).getByLabelText('SmartRecruiters')).toBeChecked();
    expect(within(sources).getByLabelText('Workable')).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
    await waitFor(async () => {
      const p = await api.getPreferences();
      expect([p?.smartrecruiters_boards, p?.workable_boards]).toEqual([['BoschGroup'], ['weekday-1']]);
    });
  });
});

describe('Usage history (14 days)', () => {
  it('fills a fixed window with zeros and sums per day', () => {
    const now = new Date(2026, 11, 12, 12);
    const h = usageHistory([{ day: '2026-12-12', requests: 3 }, { day: '2026-12-12', requests: 2 }, { day: '2026-11-01', requests: 9 }], 14, now);
    expect(h).toHaveLength(14);
    expect(h[13]).toEqual({ day: '2026-12-12', requests: 5 });
    expect(h[0].day).toBe('2026-11-29');
    expect(h.reduce((s, d) => s + d.requests, 0)).toBe(5);
  });

  it('mock API counts queued generation requests per day', async () => {
    const api2 = new MockPhase2Api();
    await api2.requestGeneration('demo-job-1', false);
    const h = await api2.getUsageHistory(14);
    expect(h).toHaveLength(14);
    expect(h[13].requests).toBe(1);
  });

  it('renders an accessible labelled chart on the usage page', async () => {
    await new MockPhase2Api().requestGeneration('demo-job-1', false);
    await renderApp('/usage');
    const chart = await screen.findByRole('img', { name: /AI requests per day \(last 14 days\)/ });
    expect(chart).toBeInTheDocument();
    expect(screen.getByText(/Bar chart of AI requests per day/)).toBeInTheDocument();
  });
});

describe('Companies re-verify', () => {
  it('queues a verify request, shows queued and disables the button', async () => {
    await renderApp('/companies?id=demo-co-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Re-verify now' }));
    expect(await screen.findByText('Re-verification queued')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Re-verify queued' })).toBeDisabled();
    expect(await new MockPhase3Api(new MockApi()).pendingVerifies()).toEqual(['demo-co-1']);
    await expect(new MockPhase3Api(new MockApi()).requestVerify('demo-co-1')).rejects.toThrow(/already queued/);
  });

  it('supabase mode inserts kind verify with {company_id}', async () => {
    const { SupabasePhase3Api } = await import('../phase3/api');
    const insert = vi.fn().mockResolvedValue({ error: null });
    const sb = { auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) }, from: () => ({ insert }) };
    const api = new SupabasePhase3Api(new MockApi(), async () => sb as never);
    await api.requestVerify('c1');
    expect(insert).toHaveBeenCalledWith({ user_id: 'u1', kind: 'verify', payload: { company_id: 'c1' } });
  });
});

describe('Tap targets', () => {
  it('shared chip remove class carries the tap-target class', () => {
    expect(CHIP_REMOVE_CLASS).toContain(TAP_TARGET_CLASS);
    expect(TAP_LINK_CLASS).toBe('tap-link');
  });
  it('chip remove buttons use it', async () => {
    await renderApp('/preferences');
    const btn = (await screen.findAllByRole('button', { name: /^Remove / }))[0];
    expect(btn.className).toContain(TAP_TARGET_CLASS);
  });
});

describe('Import job duplicates (company + title)', () => {
  it('matches normalised company/title across jobs and applications, ignoring location', () => {
    const jobs = [{ title: 'Senior Java Developer', company_name: 'Acme Pvt Ltd' }];
    const apps = [{ job_title: 'Backend  Engineer', company_name: 'Globex Inc.' }];
    expect(findExistingCompanyTitle('ACME', 'senior java developer!', jobs, apps)).toMatchObject({ kind: 'job' });
    expect(findExistingCompanyTitle('globex', 'backend engineer', jobs, apps)).toMatchObject({ kind: 'application' });
    expect(findExistingCompanyTitle('acme', 'other role', jobs, apps)).toBeNull();
  });

  it('blocks saving a hand import that already exists as an application', async () => {
    const api = new MockApi();
    await api.signInDemo();
    await api.createApplication({ company_name: 'Hand Co', job_title: 'Staff Engineer', status: 'recruiter_contacted' });
    await renderApp('/import');
    await userEvent.type(await screen.findByLabelText('Job title *'), 'staff engineer');
    await userEvent.type(screen.getByLabelText('Company *'), 'Hand Co Ltd');
    await userEvent.type(screen.getByLabelText('Location'), 'Pune');
    expect(await screen.findByText(/Importing again is blocked/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save job' })).toBeDisabled();
  });
});

describe('hand-imported application uniqueness (mock mirrors the DB index)', () => {
  it('rejects a second job-less application with the same company+title, case-insensitively', async () => {
    const api = new MockApi();
    await api.createApplication({ company_name: 'Acme', job_title: 'Dev' });
    await expect(api.createApplication({ company_name: 'ACME', job_title: 'dev' })).rejects.toThrow(/Already in your tracker/);
    await expect(api.createApplication({ company_name: 'Acme', job_title: 'Dev', job_id: 'j1' })).resolves.toBeTruthy();
  });
});
