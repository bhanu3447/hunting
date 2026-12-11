-- Approval guard (audit): nothing becomes ready_to_apply / application_submitted without an explicit approval,
-- and "submitted" needs a confirmation timestamp (applied_at alone is no longer enough).
-- Idempotent. NOT VALID: existing rows are not re-checked (they may predate the rule), but every new insert and
-- every update of a row is. Run `alter table public.applications validate constraint <name>` after cleaning old rows.

alter table public.applications drop constraint if exists approved_before_apply;
alter table public.applications add constraint approved_before_apply
  check (status not in ('ready_to_apply','application_submitted') or approval_status = 'approved') not valid;

alter table public.applications drop constraint if exists submitted_needs_confirmation;
alter table public.applications add constraint submitted_needs_confirmation
  check (status <> 'application_submitted' or submitted_confirmed_at is not null) not valid;
