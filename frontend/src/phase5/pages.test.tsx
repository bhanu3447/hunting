import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { AppProvider } from '../app/AppProvider';
import { MockApi } from '../lib/mockApi';
import { MockPhase5Api } from './api';
import { BarChart, ColumnChart } from './charts';
import { phase5Routes } from './routes';

async function renderAt(path: string) {
  const api = new MockApi();
  await api.signInDemo();
  const session = await api.getSession();
  render(
    <AppProvider api={api} initialSession={session}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          {phase5Routes.map((r) => (
            <Route key={r.path} path={`/${r.path}`} element={r.element} />
          ))}
        </Routes>
      </MemoryRouter>
    </AppProvider>,
  );
  return api;
}

describe('charts', () => {
  it('renders an accessible SVG with title/desc and one bar per non-zero value', () => {
    const { container } = render(<BarChart title="Jobs by source" desc="Count per source" data={[{ label: 'remotive', value: 3 }, { label: 'lever', value: 1 }]} empty="none" unit="jobs" />);
    const svg = screen.getByRole('img', { name: /Jobs by source/ });
    expect(svg.querySelector('title')?.textContent).toBe('Jobs by source');
    expect(svg.querySelector('desc')?.textContent).toBe('Count per source');
    expect(container.querySelectorAll('rect[fill^="#"]')).toHaveLength(2); // one spectrum-coloured bar per value (tracks use a class fill)
    expect(screen.getAllByText('remotive').length).toBeGreaterThan(0);
  });
  it('column chart renders bars and a data table', () => {
    const { container } = render(<ColumnChart title="Daily" desc="d" data={[{ label: '12-10', value: 0 }, { label: '12-11', value: 2 }]} empty="none" />);
    expect(screen.getByRole('img', { name: /Daily/ })).toBeInTheDocument();
    expect(container.querySelectorAll('rect[fill^="url(#"]')).toHaveLength(1);
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
  it('shows the empty state instead of a chart when all values are 0', () => {
    render(<BarChart title="Interview outcomes" desc="d" data={[]} empty="No interviews recorded yet." />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('No interviews recorded yet.')).toBeInTheDocument();
  });
});

describe('Phase 5 pages (mock)', () => {
  it('analytics shows DEMO label and real-data charts', async () => {
    await renderAt('/analytics');
    expect(await screen.findByRole('img', { name: /Jobs by source/ })).toBeInTheDocument();
    expect(screen.getByText('DEMO DATA')).toBeInTheDocument();
    expect(screen.getByText('No interviews recorded yet.')).toBeInTheDocument();
  });

  it('recommended lists only eligible jobs with score ≥ 70', async () => {
    const api = await renderAt('/recommended');
    await screen.findByRole('heading', { name: 'Recommended jobs' });
    const jobs = await api.listJobs();
    const expected = jobs.filter((j) => j.match && j.match.score >= 70 && !j.match.ineligible);
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(expected.length));
  });

  it('interview prep generates a plan and saves progress', async () => {
    const api = await renderAt('/interview-prep');
    const id = await api.createApplication({ company_name: 'Demo Co', job_title: 'Java Dev', job_id: 'demo-job-1', status: 'shortlisted' });
    // re-render with the application selected
    cleanup();
    await renderAt(`/interview-prep?app=${id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Generate prep' }));
    const boxes = await screen.findAllByRole('checkbox');
    await userEvent.click(boxes[0]);
    await waitFor(async () => expect((await new MockPhase5Api().getPrep(id))?.progress).toBeGreaterThan(0));
    expect(screen.getByRole('progressbar', { name: 'Preparation progress' })).toHaveAttribute('aria-valuenow', String((await new MockPhase5Api().getPrep(id))!.progress));
  });

  it('email import classifies, saves a masked excerpt and applies the status only on click', async () => {
    const api = await renderAt('/email-import');
    const id = await api.createApplication({ company_name: 'Globex', job_title: 'Backend Engineer', status: 'application_submitted', applied_at: '2026-12-01' });
    cleanup();
    await renderAt('/email-import');
    const box = await screen.findByLabelText('Email text');
    await userEvent.type(box, 'Globex: unfortunately we will not be moving forward. Contact hr@globex.example or 9876543210.');
    await userEvent.click(screen.getByRole('button', { name: 'Analyse' }));
    expect(await screen.findByText(/Rejection \(/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save email' }));
    const ev = (await new MockPhase5Api().listEmailEvents())[0];
    expect(ev.excerpt).toContain('[email]');
    expect(ev.excerpt).toContain('[phone]');
    expect(ev.application_id).toBe(id);
    expect((await api.listApplications())[0].status).toBe('application_submitted');
    await userEvent.click(await screen.findByRole('button', { name: /Apply suggestion/ }));
    await waitFor(async () => expect((await api.listApplications())[0].status).toBe('rejected'));
    expect((await new MockPhase5Api().listEmailEvents())[0].applied).toBe(true);
  });
});
