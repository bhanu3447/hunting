import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AppProvider } from '../app/AppProvider';
import { MockApi } from '../lib/mockApi';
import { MockPhase2Api } from '../phase2/api';
import { MASTER } from '../phase2/fixtures';
import { MockPhase3Api } from './api';
import { CompanyBadge } from './CompanyBadge';
import { SubmitDialog } from './SubmitDialog';
import { NotificationsBell } from './Notifications';
import { phase3Routes } from './routes';
import { phase3Seed } from './seed';
import type { QueueApplication } from './types';

const JOB_ID = 'demo-job-1';

async function renderAt(path: string, api = new MockApi()) {
  await api.signInDemo();
  const session = await api.getSession();
  render(
    <AppProvider api={api} initialSession={session}>
      <MemoryRouter initialEntries={[path]}>
        <NotificationsBell />
        <CompanyBadge companyId="demo-co-3" />
        <Routes>
          {phase3Routes.map((r) => (
            <Route key={r.path} path={`/${r.path}`} element={r.element} />
          ))}
        </Routes>
      </MemoryRouter>
    </AppProvider>,
  );
  return api;
}

async function seedApp(api: MockApi, status: QueueApplication['status'] = 'shortlisted') {
  return api.createApplication({ company_name: 'Demo Alpha Labs (DEMO)', job_title: 'Senior Java Developer', job_id: JOB_ID, job_url: 'https://example.com/demo-job-1', status });
}

async function seedApprovedVersion() {
  const api2 = new MockPhase2Api();
  await api2.confirmStructured(MASTER);
  const v = await api2.saveVersion({ job_id: JOB_ID, content: MASTER, cover_letter: 'Dear team', jd_analysis: null, keyword_coverage: null, estimated_score: 80, generator: 'rules', validation: { ok: true, violations: [] } });
  await api2.approveVersion(v);
  return v;
}

describe('CompaniesPage (mock)', () => {
  it('shows badges, benefits, disclaimer and only http(s) evidence links', async () => {
    const seed = phase3Seed();
    seed.companies[2].evidence.push({ check: 'Bad link', result: 'unknown', source_url: 'javascript:alert(1)', checked_at: null });
    localStorage.setItem('hunting.mock.phase3.v1', JSON.stringify(seed));
    await renderAt('/companies?id=demo-co-3');
    const detail = await screen.findByRole('article', { name: /Company Demo Zeta/ });
    expect(within(detail).getByText('Potential Risk')).toBeInTheDocument();
    expect(within(detail).getByText(/not a guarantee of financial stability/)).toBeInTheDocument();
    expect(within(detail).getByText('Confirmed Unavailable')).toBeInTheDocument();
    expect(within(detail).getAllByText('Not Disclosed').length).toBeGreaterThan(0);
    const links = within(detail).getAllByRole('link').filter((a) => a.getAttribute('target') === '_blank');
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) {
      expect(a.getAttribute('href')).toMatch(/^https?:\/\//);
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(detail.querySelector('a[href^="javascript"]')).toBeNull();
    expect(within(detail).getByText(/Is any payment required/)).toBeInTheDocument();
    // CompanyBadge in the "header"
    expect(screen.getAllByText('Potential Risk').length).toBeGreaterThanOrEqual(3);
  });

  it('saves notes', async () => {
    await renderAt('/companies?id=demo-co-1');
    await userEvent.type(await screen.findByLabelText('Your notes'), 'Call HR');
    await userEvent.click(screen.getByRole('button', { name: 'Save notes' }));
    await waitFor(async () => expect((await new MockPhase3Api(new MockApi()).listCompanies()).find((c) => c.id === 'demo-co-1')?.notes).toBe('Call HR'));
  });
});

describe('Notifications (mock)', () => {
  it('marks one and then all as read, bell follows', async () => {
    await renderAt('/notifications');
    expect(await screen.findByText('2 unread')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Notifications, 2 unread' })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /Mark read: Excellent match/ }));
    expect(await screen.findByText('1 unread')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Notifications, 1 unread' })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(await screen.findByText('0 unread')).toBeInTheDocument();
    expect((await new MockPhase3Api(new MockApi()).listNotifications()).every((n) => n.read_at)).toBe(true);
  });
});

describe('ReportsPage + ActivityPage (mock)', () => {
  it('shows report detail and filters activity by actor', async () => {
    await renderAt('/reports');
    expect(await screen.findByText('Top jobs')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { pressed: false })[0]);
    expect(await screen.findByText(/weworkremotely: timeout/)).toBeInTheDocument();
  });
  it('activity filter', async () => {
    await renderAt('/activity');
    expect(await screen.findByText('Company Verified')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Actor'), 'user');
    expect(screen.queryByText('Company Verified')).toBeNull();
  });
});

describe('ApplicationQueuePage (mock)', () => {
  it('cannot approve without an approved resume version', async () => {
    const api = new MockApi();
    const id = await seedApp(api);
    await renderAt('/applications/queue', api);
    expect(await screen.findByRole('button', { name: 'Approve package' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Open the resume builder' })).toHaveAttribute('href', `/resume/builder/${JOB_ID}`);
    const app = (await api.listApplications()).find((a) => a.id === id)!;
    await expect(new MockPhase3Api(api).approvePackage(app, { resume_version_id: null, cover_letter: null, package: null }, [])).rejects.toThrow(/approved resume version/);
  });

  it('never prefills sensitive answers into the package', async () => {
    const api = new MockApi();
    const id = await seedApp(api);
    await seedApprovedVersion();
    await renderAt('/applications/queue', api);
    expect(await screen.findByText('Sensitive — never auto-filled')).toBeInTheDocument();
    expect(screen.queryByText('DEMO — answer yourself')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save package' }));
    await waitFor(async () => expect(((await api.listApplications()).find((a) => a.id === id) as QueueApplication).package).toBeTruthy());
    const pkg = ((await api.listApplications()).find((a) => a.id === id) as QueueApplication).package!;
    expect(pkg.answers.find((a) => a.sensitive)?.answer).toBeNull();
    expect(pkg.answers.find((a) => !a.sensitive)?.answer).toBe('30 days (DEMO)');
    expect(JSON.stringify(pkg)).not.toContain('DEMO — answer yourself');
  });

  it('approves with confirmation, then submit requires explicit confirmation', async () => {
    const api = new MockApi();
    const id = await seedApp(api);
    const v = await seedApprovedVersion();
    await renderAt('/applications/queue', api);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve package' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Approve this application package?' })).getByRole('button', { name: 'Approve' }));
    await waitFor(async () => expect((await api.listApplications())[0]).toMatchObject({ status: 'ready_to_apply', approval_status: 'approved', resume_version_id: v.id }));
    expect(await screen.findByText(`python -m applications.prefill --application ${id}`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open application page' })).toHaveAttribute('rel', 'noopener noreferrer');

    await userEvent.click(await screen.findByRole('button', { name: 'Mark as submitted' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark as submitted' });
    const submit = within(dialog).getByRole('button', { name: 'Mark submitted' });
    expect(submit).toBeDisabled();
    await userEvent.click(within(dialog).getByLabelText('I confirm I submitted it'));
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await waitFor(async () => expect((await api.listApplications())[0]).toMatchObject({ status: 'application_submitted', submitted_via: 'manual' }));
    const saved = (await api.listApplications())[0] as QueueApplication;
    expect(saved.submitted_confirmed_at).toBeTruthy();
    expect(saved.applied_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const audit = await new MockPhase3Api(api).listAudit();
    expect(audit.filter((a) => a.actor === 'user').map((a) => a.action).sort()).toEqual(['application.approved', 'application.submitted']);
  });

  it('warns about duplicates', async () => {
    const api = new MockApi();
    await seedApp(api);
    await api.createApplication({ company_name: 'Demo Alpha Labs (DEMO)', job_title: 'Senior Java Developer', status: 'application_submitted', applied_at: '2026-12-01' });
    await renderAt('/applications/queue', api);
    expect(await screen.findByText(/Possible duplicate/)).toBeInTheDocument();
  });
});

describe('AnswersPage (mock)', () => {
  it('adds, edits and deletes an answer', async () => {
    await renderAt('/answers');
    const form = await screen.findByRole('form', { name: 'New answer' });
    await userEvent.type(within(form).getByLabelText('Key'), 'Relocation');
    await userEvent.type(within(form).getByLabelText('Question'), 'Willing to relocate?');
    await userEvent.type(within(form).getByLabelText('Answer'), 'No');
    await userEvent.click(within(form).getByRole('button', { name: 'Add answer' }));
    expect(await screen.findByText('Willing to relocate?')).toBeInTheDocument();
    expect(screen.getByText('relocation')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit relocation' }));
    const edit = screen.getByRole('form', { name: 'Edit answer' });
    await userEvent.clear(within(edit).getByLabelText('Answer'));
    await userEvent.type(within(edit).getByLabelText('Answer'), 'Yes, to Bengaluru');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Yes, to Bengaluru')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Delete relocation' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Delete this answer?' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Willing to relocate?')).toBeNull());
  });
});

describe('SubmitDialog duplicate block', () => {
  it('blocks submit until "This is not a duplicate" is ticked', async () => {
    const onSubmit = vi.fn();
    render(<SubmitDialog title="t" duplicateWarning="Possible duplicate" onCancel={() => {}} onSubmit={onSubmit} />);
    await userEvent.click(screen.getByLabelText('I confirm I submitted it'));
    expect(screen.getByRole('button', { name: 'Mark submitted' })).toBeDisabled();
    await userEvent.click(screen.getByLabelText('This is not a duplicate'));
    expect(screen.getByRole('button', { name: 'Mark submitted' })).toBeEnabled();
  });
  it('shows no extra checkbox without a duplicate', () => {
    render(<SubmitDialog title="t" duplicateWarning={null} onCancel={() => {}} onSubmit={() => {}} />);
    expect(screen.queryByLabelText('This is not a duplicate')).toBeNull();
  });
});
