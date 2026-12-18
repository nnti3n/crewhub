-- Reset seeds a small audit history.
-- The reset used to end with an empty audit_log, so right after each hourly reset
-- every user (admin too) read 0 audit rows, and "0 rows" proved nothing about RLS.
-- Now private.reset_demo_data() runs the previous reset unchanged, then inserts a
-- fixed set of 3 audit rows, one per division, that match the seeded data.
--
-- The previous body is kept under a new name rather than copied a third time
-- (20261216000200_demo_data.sql, then 20261216000400_member_rates.sql). Its last
-- step still truncates audit_log; the inserts below run after it.

alter function private.reset_demo_data() rename to reset_demo_business_data;

-- Only the wrapper below may call it (security definer, owner postgres).
revoke all on function private.reset_demo_business_data()
from public, anon, authenticated, service_role;

create or replace function private.reset_demo_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d_land constant uuid := 'd0000000-0000-4000-8000-000000000001';
  d_carp constant uuid := 'd0000000-0000-4000-8000-000000000002';
  d_civil constant uuid := 'd0000000-0000-4000-8000-000000000003';
  u_liam constant uuid := 'aaaaaaaa-0000-4000-8000-000000000002';
  u_cole constant uuid := 'aaaaaaaa-0000-4000-8000-000000000004';
  u_vic constant uuid := 'aaaaaaaa-0000-4000-8000-000000000005';
begin
  -- Ends with `truncate public.audit_log restart identity`, so ids restart at 1
  -- and every run writes the same 3 rows (idempotent).
  perform private.reset_demo_business_data();

  -- Written directly as the owner: no trigger, no auth.uid(). old/new are built
  -- from the seeded rows, so they always agree with the data.

  -- Landscaping: liam approved lena's c...10 (Pool surrounds planting).
  -- Carpentry: cole approved cara's c...36 (Stair balustrade).
  -- Each row is already approved in the seed; `at` is its seeded reviewed_at.
  insert into public.audit_log (table_name, row_id, action, actor_id, division_id, old, new, at)
  select 'timesheets', t.id, 'UPDATE', t.reviewed_by, t.division_id,
         to_jsonb(t) || '{"status": "submitted", "reviewed_by": null, "reviewed_at": null}'::jsonb,
         to_jsonb(t),
         t.reviewed_at
  from public.timesheets t
  where (t.id, t.reviewed_by, t.division_id) in (
    ('c0000000-0000-4000-8000-000000000010'::uuid, u_liam, d_land),
    ('c0000000-0000-4000-8000-000000000036'::uuid, u_cole, d_carp)
  )
  order by t.reviewed_at;

  -- Civil has no staff, so nobody's timesheet there needs review. Instead vic
  -- marked b...12 (Driveway and crossover, complete in the seed) as complete,
  -- a day after his last timesheet on it.
  insert into public.audit_log (table_name, row_id, action, actor_id, division_id, old, new, at)
  select 'jobs', j.id, 'UPDATE', u_vic, j.division_id,
         to_jsonb(j) || '{"status": "active"}'::jsonb,
         to_jsonb(j),
         now() - interval '18 days'
  from public.jobs j
  where j.id = 'b0000000-0000-4000-8000-000000000012'
    and j.division_id = d_civil
    and j.status = 'complete';
end;
$$;

revoke all on function private.reset_demo_data() from public, anon, authenticated;
grant execute on function private.reset_demo_data() to service_role;
