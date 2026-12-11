-- Phase 2: structured master resume, tailored versions, cover letters, AI usage + cache, generation queue.

-- Structured content of the master resume (shared/resume.schema.json), confirmed by the user.
alter table public.resumes add column structured jsonb;
alter table public.resumes add column structured_confirmed_at timestamptz;

-- Tailored resume + cover letter for one job. Never "approved" without the user.
create table public.resume_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  base_resume_id uuid not null references public.resumes(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete set null,
  version int not null default 1,
  content jsonb not null,                    -- StructuredResume after tailoring
  cover_letter text,
  jd_analysis jsonb,                         -- {keywords, required, preferred, responsibilities, seniority}
  keyword_coverage jsonb,                    -- {covered:[], missing:[], pct}
  estimated_score int check (estimated_score between 0 and 100),
  generator text not null check (generator in ('ai','rules','manual')),
  ai_model text,
  validation jsonb,                          -- {ok, violations:[]} from the no-fabrication validator
  status text not null default 'draft' check (status in ('draft','approved','rejected')),
  approved_at timestamptz,
  pdf_path text, docx_path text,             -- storage bucket "resumes": <user_id>/versions/<id>.pdf
  created_at timestamptz not null default now(),
  unique (user_id, job_id, version)
);
create index resume_versions_user on public.resume_versions(user_id, created_at desc);

-- Approval requires a clean validation.
alter table public.resume_versions add constraint approved_needs_valid
  check (status <> 'approved' or (approved_at is not null and coalesce((validation->>'ok')::boolean, false)));

-- Queue processed by GitHub Actions (Gemini key lives only in GitHub Secrets).
create table public.generation_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  base_resume_id uuid not null references public.resumes(id) on delete cascade,
  use_ai boolean not null default true,
  status text not null default 'pending' check (status in ('pending','running','done','failed','quota_paused')),
  error text,
  result_version_id uuid references public.resume_versions(id) on delete set null,
  requested_at timestamptz not null default now(),
  processed_at timestamptz
);
create unique index generation_requests_one_pending on public.generation_requests(user_id, job_id) where status in ('pending','running');

-- Daily AI usage counters (per user, per provider). Limits live in settings.
create table public.usage_metrics (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  provider text not null,
  requests int not null default 0,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  primary key (user_id, day, provider)
);

-- AI response cache: key = sha256(task|model|jd_hash|resume_hash|prompt_version).
create table public.ai_cache (
  user_id uuid not null references auth.users(id) on delete cascade,
  cache_key text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, cache_key)
);

-- Per-user settings (AI limits, provider, toggles).
create table public.settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ai_enabled boolean not null default true,
  ai_provider text not null default 'gemini',
  ai_model text,                              -- null = provider default
  ai_daily_request_limit int not null default 50 check (ai_daily_request_limit between 0 and 1000),
  ai_monthly_request_limit int not null default 1000 check (ai_monthly_request_limit between 0 and 30000),
  auto_generate_for_excellent boolean not null default false,
  updated_at timestamptz not null default now()
);
create trigger t_settings_upd before update on public.settings for each row execute function public.touch_updated_at();

-- RLS
do $$
declare t text;
begin
  foreach t in array array['resume_versions','generation_requests','usage_metrics','ai_cache','settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

create policy resume_versions_owner on public.resume_versions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy settings_owner on public.settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- Queue: user can insert pending + read; only automation updates.
create policy generation_requests_read on public.generation_requests for select to authenticated using (user_id = (select auth.uid()));
create policy generation_requests_insert on public.generation_requests for insert to authenticated
  with check (user_id = (select auth.uid()) and status = 'pending' and result_version_id is null);
-- Usage and cache: read-only for users; written by automation (service role).
create policy usage_metrics_read on public.usage_metrics for select to authenticated using (user_id = (select auth.uid()));
create policy ai_cache_read on public.ai_cache for select to authenticated using (user_id = (select auth.uid()));
