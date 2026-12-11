import type { JobWithMatch } from '../lib/types';

export const RECOMMENDED_MIN_SCORE = 70;
export const isRecommended = (j: JobWithMatch) => !!j.match && j.match.score >= RECOMMENDED_MIN_SCORE && !j.match.ineligible && !j.is_expired;
export const isRemote = (j: JobWithMatch) => j.remote_status === 'remote' && !j.is_expired;
