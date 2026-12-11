-- Schedules, verify requests, hand-import dedupe. Idempotent: safe to run more than once.

-- (a) Hours (IST, 0-23) at which the scheduled discovery may run for this user. The workflow cron is hourly;
-- automation/run.py skips the user when the current IST hour is not listed (manual requests always run).
alter table public.job_preferences
  add column if not exists run_hours_ist int[] not null default '{8,13,19}';
alter table public.job_preferences drop constraint if exists run_hours_ist_valid;
alter table public.job_preferences add constraint run_hours_ist_valid
  check (run_hours_ist <@ array[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23]) not valid;

-- (b) automation_requests can carry a verify request: kind 'verify' + payload {"company_id": "<uuid>"}.
-- Existing rows become kind 'discover'. RLS stays insert-only (+ read) for the owner; only automation updates.
alter table public.automation_requests add column if not exists kind text not null default 'discover';
alter table public.automation_requests add column if not exists payload jsonb;
alter table public.automation_requests drop constraint if exists automation_requests_kind_valid;
alter table public.automation_requests add constraint automation_requests_kind_valid
  check (kind in ('discover','verify') and (kind <> 'verify' or (payload ? 'company_id'))) not valid;
-- One pending discover per user (as before); one pending verify per company.
drop index if exists public.automation_requests_one_pending;
create unique index if not exists automation_requests_one_pending
  on public.automation_requests(user_id) where processed_at is null and kind = 'discover';
create unique index if not exists automation_requests_one_pending_verify
  on public.automation_requests(user_id, (payload->>'company_id')) where processed_at is null and kind = 'verify';
-- Owner may only insert unprocessed requests (policy recreated so the file is re-runnable).
drop policy if exists automation_requests_insert on public.automation_requests;
create policy automation_requests_insert on public.automation_requests for insert to authenticated
  with check (user_id = (select auth.uid()) and processed_at is null and run_id is null);

-- (c) Hand-imported applications (job_id is null) are unique per user + normalised company + title.
-- Existing duplicates would make the index fail, so the oldest row of each group keeps the key and the others
-- are NOT deleted: their title gets a visible " (duplicate <short id>)" suffix, which frees the key.
update public.applications a
   set job_title = a.job_title || ' (duplicate ' || left(a.id::text, 8) || ')'
 where a.job_id is null
   and exists (select 1 from public.applications b
                where b.job_id is null and b.user_id = a.user_id
                  and lower(b.company_name) = lower(a.company_name) and lower(b.job_title) = lower(a.job_title)
                  and (b.created_at, b.id) < (a.created_at, a.id));
create unique index if not exists applications_one_handimport
  on public.applications(user_id, lower(company_name), lower(job_title)) where job_id is null;
