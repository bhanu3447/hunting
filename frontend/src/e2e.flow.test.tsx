// End to end in mock mode: discover -> job appears -> tailored version -> approve in queue -> mark submitted -> Tracker.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverNow } from './lib/discover';
import { MockApi } from './lib/mockApi';
import { MockPhase2Api } from './phase2/api';
import { MASTER } from './phase2/fixtures';
import { buildRulesVersion } from './phase2/generate';
import { renderApp } from './test/render';

afterEach(() => vi.unstubAllGlobals());

describe('hunt -> tailor -> approve -> submit', () => {
  it('Tracker shows submitted only after the whole flow', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ data: [{ slug: 'e2e-1', title: 'E2E Java Developer', company_name: 'Flowco', description: '<p>Remote. Full time. 3 years Java, Spring Boot, Kafka, SQL.</p>', remote: true, job_types: ['Full Time'], created_at: Math.floor(Date.now() / 1000), url: 'https://example.com/e2e', tags: ['java'] }] }),
    }));
    const api = new MockApi();
    await api.signInDemo();
    const res = await discoverNow(api);
    expect(res.added).toBe(1);
    const job = (await api.listJobs()).find((j) => j.title === 'E2E Java Developer')!;
    expect(job).toBeTruthy();

    // tailored version created and approved by the user
    const api2 = new MockPhase2Api();
    await api2.confirmStructured(MASTER);
    const draft = await api2.saveVersion(buildRulesVersion({ job: { ...job, id: job.id }, master: MASTER, profile: await api.getProfile(), prefs: await api.getPreferences() }));
    expect(draft.status).toBe('draft');
    await api2.approveVersion(draft);

    const appId = await api.createApplication({ company_name: job.company_name, job_title: job.title, job_id: job.id, job_url: job.apply_url, status: 'shortlisted' });

    // Tracker: not submitted yet
    const first = await renderApp('/tracker');
    expect(await screen.findByLabelText(`Status for ${job.company_name} ${job.title}`)).toHaveValue('shortlisted');
    first.unmount();

    // Queue: approve, then mark submitted with confirmation text
    const q = await renderApp('/applications/queue');
    await userEvent.click(await screen.findByRole('button', { name: 'Approve package' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Approve this application package?' })).getByRole('button', { name: 'Approve' }));
    await waitFor(async () => expect((await api.listApplications()).find((a) => a.id === appId)).toMatchObject({ status: 'ready_to_apply', approval_status: 'approved' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as submitted' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark as submitted' });
    await userEvent.type(within(dialog).getByLabelText('Confirmation number or message'), 'Thanks for applying, ref E2E-42');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark submitted' }));
    await waitFor(async () => expect((await api.listApplications()).find((a) => a.id === appId)).toMatchObject({ status: 'application_submitted', confirmation: 'Thanks for applying, ref E2E-42' }));
    expect(((await api.listApplications()).find((a) => a.id === appId) as { submitted_confirmed_at?: string }).submitted_confirmed_at).toBeTruthy();
    q.unmount();

    const last = await renderApp('/tracker');
    expect(await screen.findByLabelText(`Status for ${job.company_name} ${job.title}`)).toHaveValue('application_submitted');
    last.unmount();
  });

  it('cannot reach submitted without approval', async () => {
    const api = new MockApi();
    await api.signInDemo();
    const id = await api.createApplication({ company_name: 'X', job_title: 'Y', status: 'shortlisted' });
    const app = (await api.listApplications()).find((a) => a.id === id)!;
    const { MockPhase3Api } = await import('./phase3/api');
    await expect(new MockPhase3Api(api).markSubmitted(app as never, { confirmation: 'c', confirmed: true, date: '2026-12-12' })).rejects.toThrow(/Approve/);
  });
});
