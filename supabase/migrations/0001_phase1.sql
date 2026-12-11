-- Phase 1 schema. Every row belongs to one auth user; RLS restricts it to that user.
-- The automation (GitHub Actions) uses the service-role key, which bypasses RLS.

create extension if not exists pgcrypto;

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

-- 1. Candidate profile (one per user). Skills are confirmed by the user.
create table public.candidate_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  headline text,
  location text,
  years_experience numeric(4,1) check (years_experience between 0 and 60),
  notice_period_days int check (notice_period_days between 0 and 365),
  skills text[] not null default '{}',
  summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Job preferences (one per user). weights keys = shared/match_rules.json "weights".
create table public.job_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  target_roles text[] not null default '{}',
  min_experience numeric(4,1) not null default 2,
  max_experience numeric(4,1) not null default 5,
  work_modes text[] not null default '{remote}',          -- remote | hybrid | onsite
  employment_types text[] not null default '{full_time,permanent}',
  locations text[] not null default '{India}',
  salary_min numeric, salary_currency text,               -- optional, never assumed
  excluded_keywords text[] not null default '{}',
  weights jsonb,                                          -- null = defaults
  greenhouse_boards text[] not null default '{}',
  lever_boards text[] not null default '{}',
  ashby_boards text[] not null default '{}',
  enabled_sources text[] not null default '{remoteok,remotive,arbeitnow,weworkremotely,greenhouse,lever,ashby}',
  daily_discover_limit int not null default 100 check (daily_discover_limit between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Uploaded master resumes (file lives in private storage bucket "resumes" at <user_id>/<id>.<ext>).
create table public.resumes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  storage_path text not null,
  mime_type text not null check (mime_type in ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  size_bytes int not null check (size_bytes between 1 and 5242880),
  extracted_text text,
  is_master boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index resumes_one_master on public.resumes(user_id) where is_master;

-- 4. Jobs (normalized, see shared/job.schema.json). dedup_key = sha256 of normalized company|title|location.
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null,                 -- remoteok | remotive | arbeitnow | weworkremotely | greenhouse | lever | ashby | manual
  source_job_id text,
  dedup_key text not null,
  company_name text not null,
  company_website text,
  title text not null,
  description text,
  required_skills text[] not null default '{}',
  min_experience numeric(4,1),
  max_experience numeric(4,1),
  salary_min numeric, salary_max numeric, salary_currency text,
  location text,
  remote_status text not null default 'unknown' check (remote_status in ('remote','hybrid','onsite','unknown')),
  india_eligibility text not null default 'unknown' check (india_eligibility in ('eligible','ineligible','unknown')),
  employment_type text not null default 'unknown',
  payroll_type text not null default 'unknown',   -- india_entity | eor | contractor | unknown
  posted_at timestamptz,
  apply_url text,
  tags text[] not null default '{}',
  is_expired boolean not null default false,
  discovered_at timestamptz not null default now(),
  last_verified_at timestamptz not null default now(),
  unique (user_id, dedup_key)
);
create index jobs_user_discovered on public.jobs(user_id, discovered_at desc);

-- 5. Match result per job (deterministic rule engine, shared/match_rules.json).
create table public.job_matches (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  score int not null check (score between 0 and 100),
  category text not null check (category in ('excellent','good','partial','low')),
  ineligible boolean not null default false,
  breakdown jsonb not null,             -- see shared/match_vectors.json "expected" shape
  computed_at timestamptz not null default now()
);
create index job_matches_user_score on public.job_matches(user_id, score desc);

-- 6. Saved / shortlisted jobs.
create table public.saved_jobs (
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  note text,
  created_at timestamptz not null default now(),
  primary key (user_id, job_id)
);

-- 7. Applications + full status history.
create table public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete set null,
  company_name text not null,
  job_title text not null,
  job_url text,
  status text not null default 'discovered' check (status in (
    'discovered','shortlisted','saved','resume_generated','awaiting_approval','ready_to_apply',
    'application_submitted','recruiter_contacted','screening_scheduled','technical_interview',
    'managerial_interview','hr_interview','on_hold','rejected','offer_received','offer_accepted',
    'withdrawn','expired')),
  applied_at date,
  resume_id uuid references public.resumes(id) on delete set null,
  match_score int,
  recruiter_name text, recruiter_contact text,
  follow_up_date date,
  confirmation text,
  salary_notes text, offer_details text, rejection_reason text, notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index applications_one_per_job on public.applications(user_id, job_id) where job_id is not null;

create table public.application_status_history (
  id bigint generated always as identity primary key,
  application_id uuid not null references public.applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  from_status text,
  to_status text not null,
  changed_at timestamptz not null default now()
);

create or replace function public.log_application_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.application_status_history(application_id, user_id, from_status, to_status)
    values (new.id, new.user_id, case when tg_op = 'UPDATE' then old.status end, new.status);
  end if;
  return new;
end $$;

-- 8. Automation runs + frontend "run now" requests (no GitHub token in the browser).
create table public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running','success','partial','failed','skipped')),
  trigger text not null default 'schedule',  -- schedule | manual | request
  stats jsonb not null default '{}',          -- {source: {fetched, new, errors}}, totals
  error text
);

create table public.automation_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  processed_at timestamptz,
  run_id uuid references public.automation_runs(id) on delete set null
);
create unique index automation_requests_one_pending on public.automation_requests(user_id) where processed_at is null;

-- Triggers
create trigger t_profiles_upd before update on public.candidate_profiles for each row execute function public.touch_updated_at();
create trigger t_prefs_upd before update on public.job_preferences for each row execute function public.touch_updated_at();
create trigger t_apps_upd before update on public.applications for each row execute function public.touch_updated_at();
create trigger t_apps_status after insert or update of status on public.applications for each row execute function public.log_application_status();

-- Row Level Security: owner-only on every table.
do $$
declare t text;
begin
  foreach t in array array['candidate_profiles','job_preferences','resumes','jobs','job_matches','saved_jobs',
                           'applications','application_status_history','automation_runs','automation_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t || '_owner', t);
  end loop;
end $$;

-- History and runs are written by triggers / automation only: users may read, not forge.
drop policy application_status_history_owner on public.application_status_history;
create policy application_status_history_read on public.application_status_history for select to authenticated using (user_id = (select auth.uid()));
drop policy automation_runs_owner on public.automation_runs;
create policy automation_runs_read on public.automation_runs for select to authenticated using (user_id = (select auth.uid()));
drop policy automation_requests_owner on public.automation_requests;
create policy automation_requests_read on public.automation_requests for select to authenticated using (user_id = (select auth.uid()));
create policy automation_requests_insert on public.automation_requests for insert to authenticated with check (user_id = (select auth.uid()) and processed_at is null and run_id is null);

-- Private storage bucket for resumes: path must start with the user's id.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resumes', 'resumes', false, 5242880,
        array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

create policy resumes_storage_owner on storage.objects for all to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
