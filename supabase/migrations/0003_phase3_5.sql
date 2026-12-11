-- Phases 3-5: company verification, notifications, daily reports, activity log,
-- application prep + approval, screening answers, interviews, interview prep, email events.

-- Phase 3: companies + verification evidence. One row per user per normalized company name.
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  norm_name text not null,                -- same norm as dedup company (job_sources/normalize.py)
  website text,
  careers_url text,
  status text not null default 'unverified' check (status in ('verified','partially_verified','unverified','potential_risk')),
  evidence jsonb not null default '[]',   -- [{check, result: pass|fail|unknown, detail, source_url, checked_at}]
  benefits jsonb not null default '{}',   -- {pf|health_insurance|paid_leave|gratuity|laptop|notice_protection: confirmed_available|confirmed_unavailable|not_disclosed|requires_hr_confirmation}
  recruiter_questions text[] not null default '{}',
  notes text,
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, norm_name)
);
alter table public.jobs add column company_id uuid references public.companies(id) on delete set null;
create index jobs_company on public.jobs(company_id);

-- In-app notifications.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('new_matches','excellent_match','awaiting_approval','interview','follow_up','expiring_job','automation_failure','quota_exhausted','daily_summary','email_event')),
  title text not null,
  body text,
  link text,                              -- hash route, e.g. #/jobs?id=...
  dedup_key text,                         -- avoid repeating the same notification
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index notifications_dedup on public.notifications(user_id, dedup_key) where dedup_key is not null;
create index notifications_user on public.notifications(user_id, created_at desc);

-- Daily summary (one per user per day, IST date).
create table public.daily_reports (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  summary jsonb not null,                 -- {new_jobs, excellent, good, verified_companies, awaiting_approval, interviews_upcoming, follow_ups_due, top_jobs:[{id,title,company,score}], sources:{}, errors:[]}
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- Activity / audit log (user actions + automation).
create table public.audit_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  actor text not null default 'user' check (actor in ('user','automation')),
  action text not null,                   -- e.g. job.saved, application.approved, resume.approved, email.imported
  entity text, entity_id text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_logs_user on public.audit_logs(user_id, created_at desc);

-- Phase 4: reusable screening answers. Sensitive ones are never auto-filled.
create table public.candidate_answers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_key text not null,             -- normalized key, e.g. notice_period, current_ctc, expected_ctc, work_authorization_india, relocation, linkedin_url
  question text not null,
  answer text not null,
  sensitive boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id, question_key)
);

-- Application package + approval (one per application).
alter table public.applications
  add column resume_version_id uuid references public.resume_versions(id) on delete set null,
  add column cover_letter text,
  add column package jsonb,               -- {candidate:{...}, answers:[{question, answer|null, source, sensitive}], unanswered:[], apply_url, ats: greenhouse|lever|ashby|other, checklist:[...]}
  add column approval_status text not null default 'none' check (approval_status in ('none','awaiting','approved','rejected')),
  add column approved_at timestamptz,
  add column submitted_via text check (submitted_via in ('manual','prefill_assisted')),
  add column submitted_confirmed_at timestamptz;
-- Never "submitted" without a confirmation.
alter table public.applications add constraint submitted_needs_confirmation
  check (status <> 'application_submitted' or submitted_confirmed_at is not null or applied_at is not null);

-- Phase 5: interviews.
create table public.interviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid not null references public.applications(id) on delete cascade,
  round text not null check (round in ('screening','technical','managerial','hr','other')),
  scheduled_at timestamptz,
  duration_min int,
  mode text check (mode in ('video','phone','onsite','other')),
  meeting_link text,
  interviewer text,
  outcome text not null default 'scheduled' check (outcome in ('scheduled','completed','passed','failed','cancelled','no_show')),
  notes text,
  created_at timestamptz not null default now()
);
create index interviews_user on public.interviews(user_id, scheduled_at);

-- Interview preparation per application/job.
create table public.interview_prep (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid references public.applications(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete cascade,
  topics jsonb not null,                  -- [{category, question, done:boolean}]
  checklist jsonb not null default '[]',  -- [{item, skill, done:boolean}] from missing skills
  progress int not null default 0 check (progress between 0 and 100),
  generator text not null default 'rules' check (generator in ('rules','ai')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, application_id)
);

-- Imported recruiter / ATS emails (manual paste or .eml; optional IMAP). Stores an excerpt only.
create table public.email_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id text,                        -- RFC Message-ID for dedup
  received_at timestamptz,
  from_domain text,
  subject text,
  classification text not null check (classification in ('application_confirmation','rejection','interview_invite','recruiter_outreach','offer','other')),
  confidence numeric(3,2),
  application_id uuid references public.applications(id) on delete set null,
  excerpt text,                           -- first ~500 chars, plain text
  applied boolean not null default false, -- user accepted the suggested status change
  created_at timestamptz not null default now()
);
create unique index email_events_msg on public.email_events(user_id, message_id) where message_id is not null;

create trigger t_prep_upd before update on public.interview_prep for each row execute function public.touch_updated_at();
create trigger t_answers_upd before update on public.candidate_answers for each row execute function public.touch_updated_at();

-- RLS
do $$
declare t text;
begin
  foreach t in array array['companies','notifications','daily_reports','audit_logs','candidate_answers','interviews','interview_prep','email_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
  foreach t in array array['companies','notifications','candidate_answers','interviews','interview_prep','email_events'] loop
    execute format('create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t || '_owner', t);
  end loop;
end $$;
-- Reports: automation writes, user reads. Audit log: user may append own rows and read; never edit/delete.
create policy daily_reports_read on public.daily_reports for select to authenticated using (user_id = (select auth.uid()));
create policy audit_logs_read on public.audit_logs for select to authenticated using (user_id = (select auth.uid()));
create policy audit_logs_insert on public.audit_logs for insert to authenticated with check (user_id = (select auth.uid()) and actor = 'user');
