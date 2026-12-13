import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../test/render';
import { dedupKey } from '../lib/dedup';
import { scoreJob } from '../lib/match';
import { APPLICATION_STATUSES, statusLabel } from '../lib/types';

describe('Login (mock mode)', () => {
  it('offers demo mode and signs in', async () => {
    await renderApp('/', { signedIn: false });
    expect(screen.getByText('DEMO DATA')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue in demo mode' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('Dashboard', () => {
  it('shows real counts from mock data, the DEMO badge, and fetches jobs with one button', async () => {
    const { api } = await renderApp('/');
    expect(screen.getByText('DEMO DATA')).toBeInTheDocument();
    const total = await screen.findByText('Total jobs');
    const jobs = await api.listJobs();
    expect(within(total.parentElement!).getByText(String(jobs.length))).toBeInTheDocument();
    expect(screen.getByText('Last automation run')).toBeInTheDocument();
    const arbeit = { data: [
      { slug: 'java-1', title: 'Senior Java Engineer', company_name: 'Newco GmbH', description: '<p>Spring Boot, 5 years</p>', location: 'Berlin', remote: true, job_types: ['full time'], created_at: 1765440000, url: 'https://example.com/j1', tags: ['java'] },
      { slug: 'cook-1', title: 'Line Cook', company_name: 'Diner', description: 'Fry', location: 'Berlin', remote: false, job_types: [], created_at: 1765440000, url: 'https://example.com/j2', tags: [] },
    ] };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => (String(url).includes('arbeitnow') ? arbeit : String(url).includes('lever') ? [] : { jobs: [] }) })));
    const before = (await api.listJobs()).length;
    await userEvent.click(screen.getByRole('button', { name: 'Fetch jobs now' }));
    expect(await screen.findByText('Fetch finished')).toBeInTheDocument();
    const after = await api.listJobs();
    expect(after.length).toBe(before + 1); // the java job only; the cook is filtered out
    expect(after.some((j) => j.title === 'Senior Java Engineer' && j.source === 'arbeitnow' && j.match)).toBe(true);
    expect(await api.hasPendingRequest()).toBe(true); // server run queued for the other sources
    // second press adds nothing (de-duplicated)
    await userEvent.click(screen.getByRole('button', { name: 'Fetch jobs now' }));
    await waitFor(async () => expect((await api.listJobs()).length).toBe(before + 1));
  });
});

describe('Jobs', () => {
  it('lists jobs, hides ineligible by default, searches, and opens the detail drawer', async () => {
    const { api } = await renderApp('/jobs');
    const all = await api.listJobs();
    const eligible = all.filter((j) => !j.match?.ineligible);
    expect(await screen.findByText(`${eligible.length} jobs`)).toBeInTheDocument();

    const confirmed = all.filter((j) => j.india_eligibility === 'eligible' && !j.match?.ineligible);
    await userEvent.selectOptions(screen.getByLabelText('Open to India'), 'confirmed');
    expect(await screen.findByText(`${confirmed.length} job${confirmed.length === 1 ? '' : 's'}`)).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Open to India'), 'all');
    expect(await screen.findByText(`${all.length} jobs`)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Search'), 'Kappa');
    expect(await screen.findByText('1 job')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Java Developer' }));
    const dialog = await screen.findByRole('dialog');
    const link = within(dialog).getByRole('link', { name: /Open apply link/ });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(dialog).getByText('Matched skills')).toBeInTheDocument();
    expect(within(dialog).getByText('Unknown (not negative)')).toBeInTheDocument();
    expect(within(dialog).getByText('Negative flags')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Tailor resume' })).toHaveAttribute('href', expect.stringMatching(/^\/resume\/builder\/demo-job-\d+$/));

    await userEvent.click(within(dialog).getByRole('button', { name: 'Track application' }));
    expect(await screen.findByText('Added to tracker')).toBeInTheDocument();
    expect((await api.listApplications())[0].status).toBe('shortlisted');
  });

  it('renders untrusted job HTML as text only', async () => {
    const { api } = await renderApp('/jobs');
    await screen.findByText(/^\d+ jobs?/);
    const job = { title: 'XSS Probe Engineer', description: '<img src=x onerror="alert(1)"><script>alert(2)</script>Remote role' };
    const key = await dedupKey('Evil Co', job.title, '');
    await api.insertJob(
      {
        ...job, source: 'manual', source_job_id: null, dedup_key: key, company_name: 'Evil Co', company_website: null, required_skills: [],
        min_experience: null, max_experience: null, salary_min: null, salary_max: null, salary_currency: null, location: null,
        remote_status: 'unknown', india_eligibility: 'unknown', employment_type: 'unknown', payroll_type: 'unknown', posted_at: null,
        apply_url: 'javascript:alert(3)', tags: [],
      },
      scoreJob(job, {}, {}),
    );
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    await userEvent.click(nav.getByRole('link', { name: 'Saved jobs' }));
    await userEvent.click(nav.getByRole('link', { name: 'Jobs' }));
    await userEvent.click(await screen.findByRole('button', { name: 'XSS Probe Engineer' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('img, script')).toBeNull();
    expect(within(dialog).queryByRole('link', { name: /Open apply link/ })).toBeNull(); // javascript: URL refused
    expect(within(dialog).getByText(/Remote role/)).toBeInTheDocument();
  });
});

describe('Import job', () => {
  it('shows a live preview, saves as manual, then warns on duplicates', async () => {
    const { api } = await renderApp('/import');
    expect(await screen.findByText('Enter a title and company to see the score.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Job title *'), 'Java Developer');
    await userEvent.type(screen.getByLabelText('Company *'), 'Demo Omega (DEMO)');
    await userEvent.type(screen.getByLabelText('Location'), 'Remote');
    await userEvent.type(screen.getByLabelText('Job description'), 'Fully remote, India payroll. Java, Spring Boot, SQL. 2-5 years. Full-time.');
    expect(await screen.findByText(/Excellent Match|Good Match|Partial Match|Low Match/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Job URL'), 'javascript:alert(1)');
    expect(screen.getByText('Enter a valid http(s) URL')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save job' })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText('Job URL'));
    await userEvent.type(screen.getByLabelText('Job URL'), 'https://example.com/job/1');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save job' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Save job' }));
    expect(await screen.findByText('Job imported')).toBeInTheDocument();
    const saved = (await api.listJobs()).find((j) => j.company_name === 'Demo Omega (DEMO)')!;
    expect(saved.source).toBe('manual');
    expect(saved.dedup_key).toBe(await dedupKey('Demo Omega (DEMO)', 'Java Developer', 'Remote'));
    expect(saved.remote_status).toBe('remote');

    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Import job' }));
    await userEvent.type(await screen.findByLabelText('Job title *'), 'java developer');
    await userEvent.type(screen.getByLabelText('Company *'), 'demo omega demo');
    await userEvent.type(screen.getByLabelText('Location'), 'REMOTE');
    expect(await screen.findByText(/Possible duplicate/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save job' })).toBeDisabled();
  });
});

describe('Tracker', () => {
  it('adds an application, changes status, shows history and exports', async () => {
    await renderApp('/tracker');
    expect(await screen.findByText('No applications tracked yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Add application' }));
    const add = await screen.findByRole('dialog');
    await userEvent.type(within(add).getByLabelText('Company *'), 'Demo Sigma (DEMO)');
    await userEvent.type(within(add).getByLabelText('Job title *'), 'Backend Engineer');
    await userEvent.click(within(add).getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Application added')).toBeInTheDocument();

    const select = await screen.findByLabelText('Status for Demo Sigma (DEMO) Backend Engineer');
    expect(within(select).getAllByRole('option')).toHaveLength(APPLICATION_STATUSES.length);
    expect(APPLICATION_STATUSES).toHaveLength(18);
    for (const s of ['awaiting_approval', 'ready_to_apply', 'application_submitted']) {
      expect(within(select).getByRole('option', { name: statusLabel(s) })).toBeDisabled();
    }
    await userEvent.selectOptions(select, 'rejected');
    expect(await screen.findByText('Status updated')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Rejected', { selector: 'strong' })).toBeInTheDocument();
    expect(within(dialog).getByText('Discovered', { selector: 'strong' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

    await userEvent.type(screen.getByLabelText('Search'), 'nomatch');
    expect(await screen.findByText('No applications match')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Search'));
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  });
});

describe('Tracker queue-only guard', () => {
  it('Applied-on is locked and queue-only statuses are disabled in the details form', async () => {
    await renderApp('/tracker');
    await userEvent.click(await screen.findByRole('button', { name: 'Add application' }));
    const add = await screen.findByRole('dialog');
    await userEvent.type(within(add).getByLabelText('Company *'), 'Guard Co');
    await userEvent.type(within(add).getByLabelText('Job title *'), 'Dev');
    await userEvent.click(within(add).getByRole('button', { name: 'Add' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Details' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Applied on')).toBeDisabled();
    expect(within(dialog).getByRole('option', { name: 'Application Submitted' })).toBeDisabled();
    expect(within(dialog).getByRole('link', { name: 'Application queue' })).toBeInTheDocument();
  });
});

describe('Phase 2 wiring', () => {
  it('shows Phase 2 sidebar entries and routes to them', async () => {
    await renderApp('/');
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    for (const label of ['Master resume', 'Resume builder', 'Resume history', 'AI usage']) expect(nav.getByRole('link', { name: label })).toBeInTheDocument();
    await userEvent.click(nav.getByRole('link', { name: 'Resume history' }));
    expect(nav.getByRole('link', { name: 'Resume history' })).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: 'Master resume' })).not.toHaveAttribute('aria-current');
  });
});
