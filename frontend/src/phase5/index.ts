// Phase 5 (interviews, prep, email import, analytics, recommended/remote views) public surface for the app shell.
export { phase5Routes, type Phase5Route } from './routes';
export { P5_PATHS, prepUrl, interviewsUrl } from './paths';
export { InterviewsPage } from './InterviewsPage';
export { InterviewPrepPage } from './InterviewPrepPage';
export { EmailImportPage } from './EmailImportPage';
export { AnalyticsPage } from './AnalyticsPage';
export { RecommendedJobsPage, RemoteJobsPage } from './JobListPages';
export { isRecommended, isRemote, RECOMMENDED_MIN_SCORE } from './jobFilters';
export { createPhase5Api, type Phase5Api } from './api';
