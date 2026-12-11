// Phase 5 routes for the lead to wire inside <Route element={<Layout />}> (paths are relative, like App.tsx).
import type { ReactElement } from 'react';
import { AnalyticsPage } from './AnalyticsPage';
import { EmailImportPage } from './EmailImportPage';
import { InterviewPrepPage } from './InterviewPrepPage';
import { InterviewsPage } from './InterviewsPage';
import { RecommendedJobsPage, RemoteJobsPage } from './JobListPages';
import { P5_PATHS } from './paths';

export interface Phase5Route {
  path: string;
  label: string;
  element: ReactElement;
  /** false = route only (no sidebar entry). */
  nav: boolean;
}

export const phase5Routes: Phase5Route[] = [
  { path: P5_PATHS.recommended, label: 'Recommended jobs', element: <RecommendedJobsPage />, nav: true },
  { path: P5_PATHS.remote, label: 'Remote jobs', element: <RemoteJobsPage />, nav: true },
  { path: P5_PATHS.interviews, label: 'Interviews', element: <InterviewsPage />, nav: true },
  { path: P5_PATHS.prep, label: 'Interview prep', element: <InterviewPrepPage />, nav: true },
  { path: P5_PATHS.emails, label: 'Email import', element: <EmailImportPage />, nav: true },
  { path: P5_PATHS.analytics, label: 'Analytics', element: <AnalyticsPage />, nav: true },
];
