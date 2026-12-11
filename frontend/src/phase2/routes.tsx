// Phase 2 routes for the lead to wire inside <Route element={<Layout />}> (paths are relative, like App.tsx).
import type { ReactElement } from 'react';
import { MasterResumePage } from './MasterResumePage';
import { P2_PATHS } from './paths';
import { ResumeBuilderPage } from './ResumeBuilderPage';
import { ResumeHistoryPage } from './ResumeHistoryPage';
import { UsagePage } from './UsagePage';

export interface Phase2Route {
  path: string;
  label: string;
  element: ReactElement;
  /** false = route only (no sidebar entry). */
  nav: boolean;
}

export const phase2Routes: Phase2Route[] = [
  { path: P2_PATHS.master, label: 'Master resume', element: <MasterResumePage />, nav: true },
  { path: P2_PATHS.builder, label: 'Resume builder', element: <ResumeBuilderPage />, nav: true },
  { path: P2_PATHS.builderJob, label: 'Resume builder', element: <ResumeBuilderPage />, nav: false },
  { path: P2_PATHS.history, label: 'Resume history', element: <ResumeHistoryPage />, nav: true },
  { path: P2_PATHS.usage, label: 'AI usage', element: <UsagePage />, nav: true },
];
