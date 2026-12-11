// Assemble a resume_versions row from tailored content (any generator): analysis, coverage, validation, score, letter.
import { scoreJob } from '../lib/match';
import type { Preferences, Profile } from '../lib/types';
import { DEFAULT_PREFS } from '../lib/types';
import { analyzeJd, coverLetterRules, keywordCoverage, tailorRules, validate, type TailorJob } from './rules';
import type { Generator, NewVersion, StructuredResume } from './types';

export interface GenContext {
  job: TailorJob & { id: string };
  master: StructuredResume;
  profile: Profile | null;
  prefs: Preferences | null;
}

export function estimateScore(ctx: GenContext, content: StructuredResume): number {
  const profile = { years_experience: ctx.profile?.years_experience ?? null, skills: content.skills };
  return scoreJob(ctx.job, profile, ctx.prefs ?? DEFAULT_PREFS).score;
}

export function buildVersion(ctx: GenContext, generator: Generator, content: StructuredResume, aiModel: string | null = null): NewVersion {
  const analysis = analyzeJd(ctx.job);
  return {
    job_id: ctx.job.id,
    content,
    cover_letter: coverLetterRules(ctx.master, ctx.job),
    jd_analysis: analysis,
    keyword_coverage: keywordCoverage(content, analysis),
    estimated_score: estimateScore(ctx, content),
    generator,
    ai_model: aiModel,
    validation: validate(ctx.master, content),
  };
}

/** "Generate instantly (rules, no AI)". */
export function buildRulesVersion(ctx: GenContext): NewVersion {
  return buildVersion(ctx, 'rules', tailorRules(ctx.master, analyzeJd(ctx.job)));
}
