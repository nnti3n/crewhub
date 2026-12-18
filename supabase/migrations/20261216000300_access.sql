-- Access rules (spec 7.4): helper functions, RLS policies, the timesheet
-- guard, approve / reject RPCs and the job_margins view.
--
-- Model: a non-admin sees a row only when row.division_id is one of their
-- divisions. Inside a division, managers see money, materials, all timesheets
-- and the audit log; staff see jobs and their own timesheets only. The demo
-- admin reads everything and has no write policy anywhere.
--
-- Every policy is `to authenticated`. anon has no policy, so it reads 0 rows.

-- Helpers --------------------------------------------------------------------
-- security definer: they read profiles / division_members without RLS, so
-- policies that call them never recurse. Policies call them as
-- `(select private.fn())` so Postgres runs them once per statement (InitPlan).
-- Roles are read at query time, so a role change applies at once.

create function private.is_admin()
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select coalesce(
    (select p.is_admin from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

create function private.member_division_ids()
returns uuid[]
language sql
security definer
stable
set search_path = ''
as $$
  select coalesce(array_agg(dm.division_id), '{}')
  from public.division_members dm
  where dm.user_id = auth.uid();
$$;

create function private.manager_division_ids()
returns uuid[]
language sql
security definer
stable
set search_path = ''
as $$
  select coalesce(array_agg(dm.division_id), '{}')
  from public.division_members dm
  where dm.user_id = auth.uid()
    and dm.role = 'manager';
$$;

-- Policies evaluate as the calling role, so authenticated needs usage on the
-- schema and execute on the helpers. private stays out of the API schemas.
-- Functions get EXECUTE for PUBLIC by default; take it back first.
grant usage on schema private to authenticated;
revoke all on function private.is_admin() from public, anon;
revoke all on function private.member_division_ids() from public, anon;
revoke all on function private.manager_division_ids() from public, anon;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.member_division_ids() to authenticated;
grant execute on function private.manager_division_ids() to authenticated;

-- Trigger functions run only as triggers, but close PUBLIC execute anyway now
-- that authenticated can see the schema.
revoke all on function private.sync_division_id() from public, anon, authenticated;
revoke all on function private.set_hourly_rate() from public, anon, authenticated;
revoke all on function private.write_audit() from public, anon, authenticated;

-- Note on `= any ((select ...)::uuid[])`: without the cast, Postgres reads
-- `any ((select ...))` as a row subquery and fails with "uuid = uuid[]".

-- divisions, profiles, division_members: read for shared divisions -------------
create policy divisions_read_own_divisions on public.divisions
for select to authenticated
using (id = any ((select private.member_division_ids())::uuid[]));

create policy divisions_admin_read on public.divisions
for select to authenticated
using ((select private.is_admin()));

-- The subquery on division_members runs under that table's policy, which
-- calls a helper and never reads profiles: no recursion.
create policy profiles_read_shared_divisions on public.profiles
for select to authenticated
using (
  id = (select auth.uid())
  or id in (
    select dm.user_id
    from public.division_members dm
    where dm.division_id = any ((select private.member_division_ids())::uuid[])
  )
);

create policy profiles_admin_read on public.profiles
for select to authenticated
using ((select private.is_admin()));

create policy division_members_read_shared_divisions on public.division_members
for select to authenticated
using (division_id = any ((select private.member_division_ids())::uuid[]));

create policy division_members_admin_read on public.division_members
for select to authenticated
using ((select private.is_admin()));

-- jobs: staff read; managers read, insert, update ------------------------------
create policy jobs_read_own_divisions on public.jobs
for select to authenticated
using (division_id = any ((select private.member_division_ids())::uuid[]));

create policy jobs_managers_insert on public.jobs
for insert to authenticated
with check (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy jobs_managers_update on public.jobs
for update to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]))
with check (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy jobs_admin_read on public.jobs
for select to authenticated
using ((select private.is_admin()));

-- A job never changes division, so child rows (synced from the job on their
-- own insert / update) can never drift away from it.
create function private.lock_job_division_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.division_id is distinct from old.division_id then
    raise exception 'division_id cannot change';
  end if;
  return new;
end;
$$;

revoke all on function private.lock_job_division_id() from public, anon, authenticated;

create trigger trg_05_lock_division_id
before update on public.jobs
for each row execute function private.lock_job_division_id();

-- job_financials: managers read, insert, update (no delete) ---------------------
-- division_id is synced from the job by a BEFORE trigger, and WITH CHECK runs
-- after BEFORE triggers, so the check sees the job's real division.
create policy job_financials_managers_only on public.job_financials
for select to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy job_financials_managers_insert on public.job_financials
for insert to authenticated
with check (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy job_financials_managers_update on public.job_financials
for update to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]))
with check (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy job_financials_admin_read on public.job_financials
for select to authenticated
using ((select private.is_admin()));

-- materials: managers read, insert, update, delete -----------------------------
create policy materials_managers_only on public.materials
for select to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy materials_managers_insert on public.materials
for insert to authenticated
with check (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy materials_managers_update on public.materials
for update to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]))
with check (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy materials_managers_delete on public.materials
for delete to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy materials_admin_read on public.materials
for select to authenticated
using ((select private.is_admin()));

-- timesheets --------------------------------------------------------------------
-- Read: your own rows, plus every row in a division you manage.
create policy timesheets_staff_read_own on public.timesheets
for select to authenticated
using (user_id = (select auth.uid()));

create policy timesheets_managers_read_division on public.timesheets
for select to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy timesheets_admin_read on public.timesheets
for select to authenticated
using ((select private.is_admin()));

-- Write: anyone (staff or manager) logs their own time, unreviewed. The
-- hourly_rate trigger also raises if the user is not in the job's division.
create policy timesheets_staff_insert_own on public.timesheets
for insert to authenticated
with check (
  user_id = (select auth.uid())
  and status = 'submitted'
  and reviewed_by is null
  and reviewed_at is null
  and division_id = any ((select private.member_division_ids())::uuid[])
);

-- Edit own rows while submitted or rejected. The guard below turns a rejected
-- row back to submitted, so the new row always passes this check.
create policy timesheets_staff_update_own_pending on public.timesheets
for update to authenticated
using (
  user_id = (select auth.uid())
  and status in ('submitted', 'rejected')
)
with check (
  user_id = (select auth.uid())
  and status = 'submitted'
);

create policy timesheets_staff_delete_own_pending on public.timesheets
for delete to authenticated
using (
  user_id = (select auth.uid())
  and status in ('submitted', 'rejected')
);

-- Blocks review fields and ownership changes outside the RPCs. The RPCs set
-- crewhub.via_rpc to 'on' for their own UPDATE only. Clients cannot set it:
-- PostgREST runs no client SQL and exposes no set_config.
-- Named trg_05 so it runs before trg_10_sync_division_id and sees the
-- division_id the caller sent.
create function private.guard_timesheet_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('crewhub.via_rpc', true) is not distinct from 'on' then
    return new;
  end if;

  if new.reviewed_by is distinct from old.reviewed_by
     or new.reviewed_at is distinct from old.reviewed_at
     or new.hourly_rate is distinct from old.hourly_rate
     or new.division_id is distinct from old.division_id
     -- A changed job or user would skip the membership check and leave a
     -- stale hourly_rate.
     or new.job_id is distinct from old.job_id
     or new.user_id is distinct from old.user_id then
    raise exception 'use approve_timesheet / reject_timesheet' using errcode = '42501';
  end if;

  -- The owner editing a rejected row resubmits it.
  if old.status = 'rejected'
     and new.status in ('rejected', 'submitted')
     and old.user_id = auth.uid() then
    new.status := 'submitted';
  elsif new.status is distinct from old.status then
    raise exception 'use approve_timesheet / reject_timesheet' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.guard_timesheet_update() from public, anon, authenticated;

create trigger trg_05_guard_timesheet_update
before update on public.timesheets
for each row execute function private.guard_timesheet_update();

-- audit_log and ai_usage: read only ---------------------------------------------
create policy audit_log_managers_read_division on public.audit_log
for select to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy audit_log_admin_read on public.audit_log
for select to authenticated
using ((select private.is_admin()));

create policy ai_usage_admin_read on public.ai_usage
for select to authenticated
using ((select private.is_admin()));

-- TRUNCATE skips RLS. PostgREST never issues it, but take it away from the
-- client roles anyway (Supabase grants it by default).
revoke truncate on all tables in schema public from anon, authenticated;
alter default privileges for role postgres in schema public
revoke truncate on tables from anon, authenticated;

-- Approve / reject ---------------------------------------------------------------
-- security definer: they read the row without RLS so they can say why a
-- review is refused. Checks, in order: row exists, caller manages its
-- division, caller is not its owner, row is still submitted.

create function public.approve_timesheet(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.timesheets;
begin
  select * into v_row from public.timesheets where id = p_id for update;

  if not found then
    raise exception 'timesheet not found' using errcode = 'P0002';
  end if;
  if not (v_row.division_id = any (private.manager_division_ids())) then
    raise exception 'not a manager of this division' using errcode = '42501';
  end if;
  if v_row.user_id = auth.uid() then
    raise exception 'cannot review your own timesheet' using errcode = '42501';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'timesheet is not pending';
  end if;

  perform set_config('crewhub.via_rpc', 'on', true);
  update public.timesheets
  set status = 'approved',
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = p_id;
  perform set_config('crewhub.via_rpc', 'off', true);
end;
$$;

create function public.reject_timesheet(p_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.timesheets;
begin
  select * into v_row from public.timesheets where id = p_id for update;

  if not found then
    raise exception 'timesheet not found' using errcode = 'P0002';
  end if;
  if not (v_row.division_id = any (private.manager_division_ids())) then
    raise exception 'not a manager of this division' using errcode = '42501';
  end if;
  if v_row.user_id = auth.uid() then
    raise exception 'cannot review your own timesheet' using errcode = '42501';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'timesheet is not pending';
  end if;

  perform set_config('crewhub.via_rpc', 'on', true);
  update public.timesheets
  set status = 'rejected',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      note = p_note
  where id = p_id;
  perform set_config('crewhub.via_rpc', 'off', true);
end;
$$;

revoke all on function public.approve_timesheet(uuid) from public, anon;
revoke all on function public.reject_timesheet(uuid, text) from public, anon;
grant execute on function public.approve_timesheet(uuid) to authenticated;
grant execute on function public.reject_timesheet(uuid, text) to authenticated;

-- job_margins ----------------------------------------------------------------------
-- security_invoker: the view runs with the caller's RLS. The inner join on
-- job_financials gives staff 0 rows. Managers see every approved timesheet
-- and material in their divisions, so their totals are complete.
create view public.job_margins
with (security_invoker = true)
as
select
  j.id as job_id,
  j.division_id,
  j.name as job_name,
  j.status,
  f.budget,
  f.contract_value,
  coalesce(l.labour_cost, 0) as labour_cost,
  coalesce(m.materials_cost, 0) as materials_cost,
  f.contract_value - coalesce(l.labour_cost, 0) - coalesce(m.materials_cost, 0) as margin,
  coalesce(l.labour_cost, 0) + coalesce(m.materials_cost, 0) > f.budget as over_budget
from public.jobs j
join public.job_financials f on f.job_id = j.id
left join lateral (
  select sum(t.hours * t.hourly_rate) as labour_cost
  from public.timesheets t
  where t.job_id = j.id
    and t.status = 'approved'
) l on true
left join lateral (
  select sum(mt.amount) as materials_cost
  from public.materials mt
  where mt.job_id = j.id
) m on true;

revoke all on public.job_margins from public, anon, authenticated;
grant select on public.job_margins to authenticated;
