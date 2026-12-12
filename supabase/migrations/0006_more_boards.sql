-- SmartRecruiters + Workable boards. Idempotent: safe to run more than once.
-- Same shape as greenhouse/lever/ashby_boards (0001): one text[] of company identifiers per ATS.
-- smartrecruiters_boards = SmartRecruiters company ids (e.g. BoschGroup, as in jobs.smartrecruiters.com/<id>)
-- workable_boards        = Workable account slugs (e.g. weekday-1, as in apply.workable.com/<slug>)
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'job_preferences' and column_name = 'smartrecruiters_boards') then
    -- First run only: the two sources were never selectable before (no columns, no UI), so nobody can have
    -- turned them off on purpose. Enable them on existing rows so adding a board is enough for the pipeline.
    -- (Inside this branch so a re-run never re-enables them for a user who unticked them later.)
    update public.job_preferences
       set enabled_sources = enabled_sources || array(
             select s from unnest(array['smartrecruiters','workable']) as s where s <> all(enabled_sources))
     where not (enabled_sources @> array['smartrecruiters','workable']);
  end if;
end $$;

alter table public.job_preferences add column if not exists smartrecruiters_boards text[] not null default '{}';
alter table public.job_preferences add column if not exists workable_boards text[] not null default '{}';

-- Board sources are enabled by default like greenhouse/lever/ashby; the pipeline only calls a board source
-- when its *_boards array is non-empty, so enabling them costs nothing until boards are configured.
alter table public.job_preferences alter column enabled_sources
  set default '{remoteok,remotive,arbeitnow,weworkremotely,greenhouse,lever,ashby,smartrecruiters,workable}';
