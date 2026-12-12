import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { AppProvider } from '../app/AppProvider';
import { MockApi } from '../lib/mockApi';
import { MockPhase2Api } from './api';
import { ResumePreview } from './components';
import { MASTER } from './fixtures';
import { phase2Routes } from './routes';
import { validate } from './rules';
import type { GenerationRequest } from './types';

const JOB_ID = 'demo-job-1';

async function renderAt(path: string) {
  const api = new MockApi();
  await api.signInDemo();
  const session = await api.getSession();
  render(
    <AppProvider api={api} initialSession={session}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          {phase2Routes.map((r) => (
            <Route key={r.path} path={`/${r.path}`} element={r.element} />
          ))}
        </Routes>
      </MemoryRouter>
    </AppProvider>,
  );
  return api;
}

async function seedConfirmedMaster() {
  const api2 = new MockPhase2Api();
  await api2.confirmStructured(MASTER);
  return api2;
}

/** What resume/worker.py leaves behind when the AI quota is hit: a rules draft with jd_analysis.quota_paused and
 *  the request marked `done` (never status 'quota_paused'). */
async function seedWorkerQuotaPaused(api2: MockPhase2Api, quotaPaused = true) {
  const jd = { keywords: [], required: [], preferred: [], responsibilities: [], seniority: '', notes: ['AI quota reached'], quota_paused: quotaPaused };
  const v = await api2.saveVersion({ job_id: JOB_ID, content: MASTER, cover_letter: '', jd_analysis: jd, keyword_coverage: null, estimated_score: 70, generator: 'rules', validation: validate(MASTER, MASTER) });
  const r = await api2.requestGeneration(JOB_ID, true);
  const key = 'hunting.mock.phase2.v1';
  const state = JSON.parse(localStorage.getItem(key)!) as { requests: GenerationRequest[] };
  Object.assign(state.requests.find((x) => x.id === r.id)!, { status: 'done', result_version_id: v.id, processed_at: new Date().toISOString() });
  localStorage.setItem(key, JSON.stringify(state));
}

describe('ResumePreview', () => {
  it('escapes <script> in resume text', () => {
    const r = { ...structuredClone(MASTER), summary: '<script>window.__pwned=1</script>', name: '<img src=x onerror=alert(1)>' };
    const { container } = render(<ResumePreview resume={r} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('<script>window.__pwned=1</script>')).toBeInTheDocument();
  });
});

describe('ResumeBuilderPage (mock)', () => {
  it('disables Approve when validation fails', async () => {
    const api2 = await seedConfirmedMaster();
    const bad = structuredClone(MASTER);
    bad.skills.push('Kafka');
    await api2.saveVersion({ job_id: JOB_ID, content: bad, cover_letter: '', jd_analysis: null, keyword_coverage: null, estimated_score: 50, generator: 'manual', validation: validate(MASTER, bad) });
    await renderAt(`/resume/builder/${JOB_ID}`);
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(approve).toBeDisabled();
    expect(screen.getByText(/approval blocked/i)).toBeInTheDocument();
    await expect(api2.approveVersion((await api2.listVersions(JOB_ID))[0])).rejects.toThrow(/Cannot approve/);
  });

  it('generates with rules and approves after confirmation', async () => {
    const api2 = await seedConfirmedMaster();
    await renderAt(`/resume/builder/${JOB_ID}`);
    await userEvent.click(await screen.findByRole('button', { name: /Generate instantly/ }));
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(approve).toBeEnabled();
    expect(screen.getByTestId('resume-preview')).toHaveTextContent('Acme Corp');
    await userEvent.click(approve);
    await userEvent.click(screen.getByRole('dialog', { name: 'Approve this resume?' }).querySelector('.btn-primary')!);
    await waitFor(async () => expect((await api2.listVersions(JOB_ID))[0].status).toBe('approved'));
  });

  it('manual paste flow rejects invalid JSON and saves nothing', async () => {
    const api2 = await seedConfirmedMaster();
    await renderAt(`/resume/builder/${JOB_ID}`);
    await userEvent.click(await screen.findByText(/Manual AI/));
    await userEvent.type(screen.getByLabelText('AI JSON output'), 'this is not json');
    await userEvent.click(screen.getByRole('button', { name: 'Validate & save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Not valid JSON/);
    expect(await api2.listVersions(JOB_ID)).toHaveLength(0);
  });

  it('queues an AI request (stays pending in DEMO)', async () => {
    const api2 = await seedConfirmedMaster();
    await renderAt(`/resume/builder/${JOB_ID}`);
    await userEvent.click(await screen.findByRole('button', { name: /Generate with AI/ }));
    expect(await screen.findByText(/no automation worker in mock mode/)).toBeInTheDocument();
    expect((await api2.listRequests(JOB_ID))[0]).toMatchObject({ use_ai: true, status: 'pending' });
  });

  it('shows Paused when the worker saved a quota_paused draft (request status done)', async () => {
    const api2 = await seedConfirmedMaster();
    await seedWorkerQuotaPaused(api2);
    expect((await api2.listRequests(JOB_ID))[0]).toMatchObject({ status: 'done', quota_paused: true });
    await renderAt(`/resume/builder/${JOB_ID}`);
    expect(await screen.findByText(/Paused: AI quota reached/)).toBeInTheDocument();
  });

  it('shows Done when the result draft was not quota paused', async () => {
    const api2 = await seedConfirmedMaster();
    await seedWorkerQuotaPaused(api2, false);
    expect((await api2.listRequests(JOB_ID))[0]).toMatchObject({ status: 'done', quota_paused: false });
    await renderAt(`/resume/builder/${JOB_ID}`);
    expect(await screen.findByText('Done')).toBeInTheDocument();
    expect(screen.queryByText(/Paused: AI quota reached/)).toBeNull();
  });

  it('asks to confirm the master resume first', async () => {
    await renderAt(`/resume/builder/${JOB_ID}`);
    expect(await screen.findByText(/Confirm your master resume first/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate instantly/ })).toBeNull();
  });
});

describe('MasterResumePage (mock)', () => {
  it('edits and confirms as authoritative', async () => {
    await renderAt('/resume');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Asha Rao');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm as authoritative' }));
    await waitFor(async () => expect((await new MockPhase2Api().getMaster()).structured_confirmed_at).toBeTruthy());
    expect((await new MockPhase2Api().getMaster()).structured?.name).toBe('Asha Rao');
  });
});

describe('UsagePage (mock)', () => {
  it('shows paused notice with manual fallback when AI is disabled', async () => {
    const api2 = new MockPhase2Api();
    await api2.saveSettings({ ...(await api2.getSettings()), ai_enabled: false });
    await renderAt('/usage');
    expect(await screen.findByText('AI generation is turned off.')).toBeInTheDocument();
    expect(screen.getByText(/Manual AI/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Today — AI requests' })).toBeInTheDocument();
  });
});

describe('UsagePage quota paused (mock)', () => {
  it('shows Paused from a worker draft with jd_analysis.quota_paused', async () => {
    const api2 = await seedConfirmedMaster();
    await seedWorkerQuotaPaused(api2);
    await renderAt('/usage');
    expect(await screen.findByText(/free-tier quota as exhausted/)).toBeInTheDocument();
  });
});

describe('ResumeHistoryPage (mock)', () => {
  it('lists versions and compares two', async () => {
    const api2 = await seedConfirmedMaster();
    const base = { job_id: JOB_ID, cover_letter: '', jd_analysis: null, keyword_coverage: null, estimated_score: 70, generator: 'rules' as const, validation: { ok: true, violations: [] } };
    await api2.saveVersion({ ...base, content: MASTER });
    const b = structuredClone(MASTER);
    b.skills.reverse();
    await api2.saveVersion({ ...base, content: b });
    await renderAt('/resume/history');
    await userEvent.click(await screen.findByLabelText('Compare v1'));
    await userEvent.click(screen.getByLabelText('Compare v2'));
    expect(await screen.findByText(/Compare v1/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Open' })).toHaveLength(2);
  });
});
