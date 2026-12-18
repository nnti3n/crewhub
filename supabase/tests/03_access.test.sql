-- Task 4: division and role access rules (spec 7.4), checked per demo identity.
-- Counts are literals from the seed (20261216000200_demo_data.sql).
-- Every write here is denied, so no test below changes the data another test reads.
begin;

select plan(155);

-- Setup as postgres --------------------------------------------------------
-- The reset seeds 3 audit rows (one per division: Landscaping, Carpentry, Civil).
-- Add one more each in Carpentry and Civil, and one ai_usage row, so the
-- "0 rows" results below come from policies, not from empty tables.
update public.jobs set status = status where id = 'b0000000-0000-4000-8000-000000000007';
update public.jobs set status = status where id = 'b0000000-0000-4000-8000-000000000012';
insert into public.ai_usage (bucket, day, count) values ('global', current_date, 3);

-- Labour cost per Landscaping job, computed without RLS.
create temp table expected_labour on commit drop as
select j.id as job_id,
       coalesce(sum(t.hours * t.hourly_rate) filter (where t.status = 'approved'), 0) as labour_cost
from public.jobs j
left join public.timesheets t on t.job_id = j.id
where j.division_id = 'd0000000-0000-4000-8000-000000000001'
group by j.id;
grant select on expected_labour to authenticated;

-- Structure ----------------------------------------------------------------
select policies_are('public', 'divisions',
  array['divisions_read_own_divisions', 'divisions_admin_read']);
select policies_are('public', 'profiles',
  array['profiles_read_shared_divisions', 'profiles_admin_read']);
select policies_are('public', 'division_members',
  array['division_members_read_shared_divisions', 'division_members_admin_read']);
select policies_are('public', 'jobs',
  array['jobs_read_own_divisions', 'jobs_managers_insert', 'jobs_managers_update', 'jobs_admin_read']);
select policies_are('public', 'job_financials',
  array['job_financials_managers_only', 'job_financials_managers_insert',
        'job_financials_managers_update', 'job_financials_admin_read']);
select policies_are('public', 'materials',
  array['materials_managers_only', 'materials_managers_insert', 'materials_managers_update',
        'materials_managers_delete', 'materials_admin_read']);
select policies_are('public', 'timesheets',
  array['timesheets_staff_read_own', 'timesheets_managers_read_division',
        'timesheets_staff_insert_own', 'timesheets_staff_update_own_pending',
        'timesheets_staff_delete_own_pending', 'timesheets_admin_read']);
select policies_are('public', 'audit_log',
  array['audit_log_managers_read_division', 'audit_log_admin_read']);
select policies_are('public', 'ai_usage', array['ai_usage_admin_read']);
select policies_are('public', 'member_rates',
  array['member_rates_read_own', 'member_rates_managers_read_division', 'member_rates_admin_read']);
select hasnt_column('public', 'division_members', 'hourly_rate',
  'division_members has no hourly_rate (rates live in member_rates)');

select is(
  (select count(*) from pg_policies
   where schemaname = 'public' and policyname like '%admin%' and cmd <> 'SELECT'),
  0::bigint,
  'admin has no write policies'
);
select is(
  (select count(*) from pg_policies
   where schemaname = 'public' and roles <> '{authenticated}'::name[]),
  0::bigint,
  'every policy is for authenticated only (none for anon or public)'
);
select is(
  (select count(*) from pg_policies where schemaname = 'public' and permissive <> 'PERMISSIVE'),
  0::bigint,
  'no restrictive policies (rules are additive and listed above)'
);
select ok(
  (select 'security_invoker=true' = any (reloptions) from pg_class
   where oid = 'public.job_margins'::regclass),
  'job_margins is security_invoker'
);

-- Grants
select ok(not has_function_privilege('anon', 'public.approve_timesheet(uuid)', 'execute'),
  'anon cannot execute approve_timesheet');
select ok(not has_function_privilege('anon', 'public.reject_timesheet(uuid, text)', 'execute'),
  'anon cannot execute reject_timesheet');
select ok(has_function_privilege('authenticated', 'public.approve_timesheet(uuid)', 'execute'),
  'authenticated can execute approve_timesheet');
select ok(has_function_privilege('authenticated', 'public.reject_timesheet(uuid, text)', 'execute'),
  'authenticated can execute reject_timesheet');
select ok(not has_function_privilege('authenticated', 'private.reset_demo_data()', 'execute'),
  'authenticated still cannot execute reset_demo_data');
select ok(not has_table_privilege('anon', 'public.job_margins', 'select'),
  'anon cannot select job_margins');
-- A function added to private later is not executable by authenticated.
create function private.t4_probe() returns int language sql as 'select 1';
select ok(not has_function_privilege('authenticated', 'private.t4_probe()', 'execute'),
  'new private functions get no PUBLIC execute by default');
drop function private.t4_probe();
select is(
  (select count(*) from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated')
     and privilege_type = 'TRUNCATE'),
  0::bigint,
  'no client role can TRUNCATE (TRUNCATE skips RLS)'
);

-- lena: Landscaping staff ---------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select is((select count(*) from public.jobs), 6::bigint, 'lena: 6 jobs');
select is(
  (select count(*) from public.jobs where division_id <> 'd0000000-0000-4000-8000-000000000001'),
  0::bigint, 'lena: jobs are Landscaping only');
select is(
  (select count(*) from public.jobs where division_id = 'd0000000-0000-4000-8000-000000000002'),
  0::bigint, 'lena: asking for Carpentry jobs gives 0 rows');
select is((select count(*) from public.job_financials), 0::bigint, 'lena: 0 job_financials');
select is((select count(*) from public.materials), 0::bigint, 'lena: 0 materials');
select is((select count(*) from public.job_margins), 0::bigint, 'lena: 0 job_margins');
select is((select count(*) from public.timesheets), 12::bigint, 'lena: 12 timesheets');
select is(
  (select count(*) from public.timesheets where user_id <> 'aaaaaaaa-0000-4000-8000-000000000001'),
  0::bigint, 'lena: timesheets are her own only');
select is((select count(*) from public.audit_log), 0::bigint, 'lena: 0 audit_log');
select is((select count(*) from public.ai_usage), 0::bigint, 'lena: 0 ai_usage');
select is((select count(*) from public.divisions), 1::bigint, 'lena: 1 division');
select is((select count(*) from public.division_members), 2::bigint, 'lena: 2 division_members');
select is(
  (select count(*) from public.division_members
   where division_id <> 'd0000000-0000-4000-8000-000000000001'),
  0::bigint, 'lena: division_members are Landscaping only');
select is(
  (select array_agg(id order by id) from public.profiles),
  array['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002']::uuid[],
  'lena: profiles are exactly lena and liam');

-- Pay rates are money: lena sees her own rate only, never liam's.
select throws_ok(
  'select user_id, role, hourly_rate from public.division_members',
  '42703', 'column "hourly_rate" does not exist',
  'lena: division_members has no hourly_rate column to read');
select results_eq(
  'select user_id, hourly_rate from public.member_rates',
  $$values ('aaaaaaaa-0000-4000-8000-000000000001'::uuid, 45.00::numeric(8, 2))$$,
  'lena: member_rates is exactly her own row');
select is(
  (select count(*) from public.member_rates where user_id = 'aaaaaaaa-0000-4000-8000-000000000002'),
  0::bigint, 'lena: cannot see liam''s rate');
select throws_ok(
  $$insert into public.member_rates (user_id, division_id, hourly_rate)
    values ('aaaaaaaa-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 500)$$,
  -- Refused by the missing grant (20261216000700) before RLS is reached.
  '42501', 'permission denied for table member_rates',
  'lena: cannot insert a rate');
select throws_ok(
  $$update public.member_rates set hourly_rate = 500$$,
  '42501', 'permission denied for table member_rates',
  'lena: cannot update rates');

select throws_ok(
  $$insert into public.jobs (division_id, name, client_name, site_suburb)
    values ('d0000000-0000-4000-8000-000000000001', 'x', 'x', 'x')$$,
  '42501', 'new row violates row-level security policy for table "jobs"',
  'lena: staff cannot insert a job in her own division');
select throws_ok(
  $$update public.timesheets set status = 'approved'
    where id = 'c0000000-0000-4000-8000-000000000013'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'lena: cannot approve her own timesheet by direct update');
select throws_ok(
  $$update public.timesheets set reviewed_by = 'aaaaaaaa-0000-4000-8000-000000000001'
    where id = 'c0000000-0000-4000-8000-000000000013'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'lena: cannot set reviewed_by');
select throws_ok(
  $$update public.timesheets set reviewed_at = now()
    where id = 'c0000000-0000-4000-8000-000000000013'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'lena: cannot set reviewed_at');
select throws_ok(
  $$update public.timesheets set hourly_rate = 500
    where id = 'c0000000-0000-4000-8000-000000000013'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'lena: cannot change hourly_rate');
select throws_ok(
  $$update public.timesheets set division_id = 'd0000000-0000-4000-8000-000000000002'
    where id = 'c0000000-0000-4000-8000-000000000013'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'lena: cannot change division_id');
select throws_ok(
  $$update public.timesheets set job_id = 'b0000000-0000-4000-8000-000000000002'
    where id = 'c0000000-0000-4000-8000-000000000013'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'lena: cannot move a timesheet to another job');
select throws_ok(
  $$update public.timesheets set user_id = 'aaaaaaaa-0000-4000-8000-000000000002'
    where id = 'c0000000-0000-4000-8000-000000000013'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'lena: cannot give a timesheet to another user');
select throws_ok(
  $$insert into public.timesheets (job_id, user_id, work_date, hours, status)
    values ('b0000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
            current_date, 4, 'approved')$$,
  '42501', 'new row violates row-level security policy for table "timesheets"',
  'lena: cannot insert an approved timesheet');
select throws_ok(
  $$insert into public.timesheets (job_id, user_id, work_date, hours, reviewed_by, reviewed_at)
    values ('b0000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
            current_date, 4, 'aaaaaaaa-0000-4000-8000-000000000002', now())$$,
  '42501', 'new row violates row-level security policy for table "timesheets"',
  'lena: cannot insert a timesheet that looks reviewed');
select throws_ok(
  $$insert into public.timesheets (job_id, user_id, work_date, hours, note)
    values ('b0000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
            current_date, 4, 'Approved by phone')$$,
  '42501', 'new row violates row-level security policy for table "timesheets"',
  'lena: cannot insert a timesheet with a reviewer note');
select throws_ok(
  $$insert into public.timesheets (job_id, user_id, work_date, hours)
    values ('b0000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002',
            current_date, 4)$$,
  '42501', 'new row violates row-level security policy for table "timesheets"',
  'lena: cannot insert a timesheet for liam');
select throws_ok(
  $$insert into public.materials (job_id, supplier, description, amount)
    values ('b0000000-0000-4000-8000-000000000001', 'x', 'x', 1)$$,
  '42501', 'new row violates row-level security policy for table "materials"',
  'lena: cannot insert materials');
select throws_ok(
  $$insert into public.audit_log (table_name, row_id, action)
    values ('jobs', 'b0000000-0000-4000-8000-000000000001', 'UPDATE')$$,
  '42501', null,
  'lena: cannot write audit_log');
select throws_ok(
  $$insert into public.ai_usage (bucket, day, count) values ('ip:1.2.3.4', current_date, 0)$$,
  '42501', null,
  'lena: cannot write ai_usage');

-- Privilege escalation: the helpers read profiles.is_admin and
-- division_members, so no client may write either.
update public.profiles set is_admin = true where id = 'aaaaaaaa-0000-4000-8000-000000000001';
update public.division_members set role = 'manager'
where user_id = 'aaaaaaaa-0000-4000-8000-000000000001';
select throws_ok(
  $$insert into public.division_members (user_id, division_id, role)
    values ('aaaaaaaa-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002',
            'manager')$$,
  '42501', 'new row violates row-level security policy for table "division_members"',
  'lena: cannot add herself to another division');
select throws_ok(
  $$insert into public.divisions (name) values ('Shadow division')$$,
  '42501', 'new row violates row-level security policy for table "divisions"',
  'lena: cannot create a division');
select is((select count(*) from public.job_financials), 0::bigint,
  'lena: still 0 job_financials after the escalation attempts');

reset role;

-- Denied writes as lena changed nothing.
select is(
  (select status::text from public.timesheets where id = 'c0000000-0000-4000-8000-000000000013'),
  'submitted', 'c...13 is still submitted after lena''s denied updates');
select is(
  (select (p.is_admin, dm.role::text)::text
   from public.profiles p
   join public.division_members dm on dm.user_id = p.id
   where p.id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  '(f,staff)', 'lena is still non-admin staff after her updates');
select is(
  (select hourly_rate from public.member_rates
   where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  45.00::numeric, 'lena''s update of her own rate changed nothing');

-- liam: Landscaping manager --------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';

select is((select count(*) from public.jobs), 6::bigint, 'liam: 6 jobs');
select is((select count(*) from public.job_financials), 6::bigint, 'liam: 6 job_financials');
select is((select count(*) from public.materials), 12::bigint, 'liam: 12 materials');
select is((select count(*) from public.job_margins), 6::bigint, 'liam: 6 job_margins');
select results_eq(
  'select job_id, labour_cost from public.job_margins order by job_id',
  'select job_id, labour_cost from expected_labour order by job_id',
  'liam: job_margins labour_cost matches the cost computed without RLS');
select results_eq(
  $$select labour_cost from public.job_margins order by job_id$$,
  $$values (2227.50::numeric), (1110), (815), (0), (1240), (595)$$,
  'liam: job_margins labour_cost literals');
select is((select count(*) from public.timesheets), 20::bigint, 'liam: 20 timesheets');
select is(
  (select count(*) from public.timesheets where division_id <> 'd0000000-0000-4000-8000-000000000001'),
  0::bigint, 'liam: timesheets are Landscaping only');
select is((select count(*) from public.audit_log), 1::bigint, 'liam: 1 audit_log row (Carpentry and Civil rows hidden)');
select is(
  (select count(*) from public.audit_log where division_id <> 'd0000000-0000-4000-8000-000000000001'),
  0::bigint, 'liam: audit_log is Landscaping only');
select is((select count(*) from public.ai_usage), 0::bigint, 'liam: 0 ai_usage');
select is((select count(*) from public.division_members), 2::bigint, 'liam: 2 division_members');
select is((select count(*) from public.profiles), 2::bigint, 'liam: 2 profiles');
select is((select count(*) from public.member_rates), 2::bigint, 'liam: 2 member_rates');
select is(
  (select count(*) from public.member_rates where division_id <> 'd0000000-0000-4000-8000-000000000001'),
  0::bigint, 'liam: member_rates are Landscaping only');
-- Managers read rates but cannot write them (no grant, 20261216000700).
select throws_ok(
  $$update public.member_rates set hourly_rate = 999$$,
  '42501', 'permission denied for table member_rates',
  'liam: cannot update member_rates');
select is((select count(*) from public.member_rates where hourly_rate = 999), 0::bigint,
  'liam: update member_rates changes 0 rows');

select throws_ok(
  $$update public.timesheets set status = 'approved'
    where id = 'c0000000-0000-4000-8000-000000000018'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'liam: cannot approve his own timesheet by direct update');
-- Managers have no update policy on other people's timesheets: 0 rows.
update public.timesheets set hours = 1 where id = 'c0000000-0000-4000-8000-000000000013';
select is(
  (select hours from public.timesheets where id = 'c0000000-0000-4000-8000-000000000013'),
  7.50::numeric, 'liam: direct edit of lena''s timesheet changes nothing');
select throws_ok(
  $$update public.jobs set division_id = 'd0000000-0000-4000-8000-000000000002'
    where id = 'b0000000-0000-4000-8000-000000000001'$$,
  'P0001', 'division_id cannot change',
  'liam: cannot move a job to another division');
select throws_ok(
  $$insert into public.jobs (division_id, name, client_name, site_suburb)
    values ('d0000000-0000-4000-8000-000000000002', 'x', 'x', 'x')$$,
  '42501', 'new row violates row-level security policy for table "jobs"',
  'liam: cannot insert a job in Carpentry');
select throws_ok(
  $$insert into public.materials (job_id, supplier, description, amount)
    values ('b0000000-0000-4000-8000-000000000007', 'x', 'x', 1)$$,
  '42501', 'new row violates row-level security policy for table "materials"',
  'liam: cannot add materials to a Carpentry job (division_id is synced, then checked)');
-- Carpentry rows are invisible, so writes to them touch 0 rows.
update public.materials set amount = 0 where division_id = 'd0000000-0000-4000-8000-000000000002';
delete from public.materials where division_id = 'd0000000-0000-4000-8000-000000000002';
update public.job_financials set budget = 0 where division_id = 'd0000000-0000-4000-8000-000000000002';

reset role;

select is(
  (select count(*) from public.materials
   where division_id = 'd0000000-0000-4000-8000-000000000002' and amount > 0),
  8::bigint, 'liam''s writes to Carpentry materials changed nothing');
select is(
  (select count(*) from public.job_financials
   where division_id = 'd0000000-0000-4000-8000-000000000002' and budget > 0),
  5::bigint, 'liam''s writes to Carpentry job_financials changed nothing');
select throws_ok(
  $$update public.jobs set division_id = 'd0000000-0000-4000-8000-000000000002'
    where id = 'b0000000-0000-4000-8000-000000000001'$$,
  'P0001', 'division_id cannot change',
  'postgres: jobs.division_id is immutable for every role');

-- cara: Carpentry staff ------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';

select is((select count(*) from public.jobs), 5::bigint, 'cara: 5 jobs');
select is(
  (select count(*) from public.jobs where division_id <> 'd0000000-0000-4000-8000-000000000002'),
  0::bigint, 'cara: jobs are Carpentry only');
select is((select count(*) from public.job_financials), 0::bigint, 'cara: 0 job_financials');
select is((select count(*) from public.materials), 0::bigint, 'cara: 0 materials');
select is((select count(*) from public.job_margins), 0::bigint, 'cara: 0 job_margins');
select is((select count(*) from public.timesheets), 9::bigint, 'cara: 9 timesheets');
select is(
  (select count(*) from public.timesheets where user_id <> 'aaaaaaaa-0000-4000-8000-000000000003'),
  0::bigint, 'cara: timesheets are her own only');
select is((select count(*) from public.audit_log), 0::bigint, 'cara: 0 audit_log');
select is((select count(*) from public.division_members), 3::bigint, 'cara: 3 division_members');
select is(
  (select array_agg(id order by id) from public.profiles),
  array['aaaaaaaa-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000004',
        'aaaaaaaa-0000-4000-8000-000000000005']::uuid[],
  'cara: profiles are cara, cole and vic');
select results_eq(
  'select user_id, hourly_rate from public.member_rates',
  $$values ('aaaaaaaa-0000-4000-8000-000000000003'::uuid, 45.00::numeric(8, 2))$$,
  'cara: member_rates is exactly her own row');

reset role;

-- cole: Carpentry manager ----------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000004","role":"authenticated"}';

select is((select count(*) from public.jobs), 5::bigint, 'cole: 5 jobs');
select is((select count(*) from public.job_financials), 5::bigint, 'cole: 5 job_financials');
select is((select count(*) from public.materials), 8::bigint, 'cole: 8 materials');
select is((select count(*) from public.job_margins), 5::bigint, 'cole: 5 job_margins');
select is((select count(*) from public.timesheets), 16::bigint, 'cole: 16 timesheets');
select is(
  (select count(*) from public.timesheets where division_id <> 'd0000000-0000-4000-8000-000000000002'),
  0::bigint, 'cole: timesheets are Carpentry only');
select is((select count(*) from public.audit_log), 2::bigint, 'cole: 2 audit_log rows (Carpentry)');
select is(
  (select count(*) from public.audit_log where division_id <> 'd0000000-0000-4000-8000-000000000002'),
  0::bigint, 'cole: audit_log is Carpentry only');
select is((select count(*) from public.division_members), 3::bigint, 'cole: 3 division_members');
select is((select count(*) from public.profiles), 3::bigint, 'cole: 3 profiles');
select is((select count(*) from public.member_rates), 3::bigint, 'cole: 3 member_rates (Carpentry)');

reset role;

-- vic: Civil manager and Carpentry staff --------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';

select is((select count(*) from public.jobs), 9::bigint, 'vic: 9 jobs (Civil + Carpentry)');
select is(
  (select count(*) from public.jobs where division_id = 'd0000000-0000-4000-8000-000000000001'),
  0::bigint, 'vic: no Landscaping jobs');
select is((select count(*) from public.job_financials), 4::bigint, 'vic: 4 job_financials');
select is(
  (select count(*) from public.job_financials where division_id <> 'd0000000-0000-4000-8000-000000000003'),
  0::bigint, 'vic: job_financials are Civil only (no Carpentry money)');
select is((select count(*) from public.materials), 8::bigint, 'vic: 8 materials');
select is(
  (select count(*) from public.materials where division_id <> 'd0000000-0000-4000-8000-000000000003'),
  0::bigint, 'vic: materials are Civil only');
select is((select count(*) from public.job_margins), 4::bigint, 'vic: 4 job_margins');
select is(
  (select count(*) from public.job_margins where division_id <> 'd0000000-0000-4000-8000-000000000003'),
  0::bigint, 'vic: job_margins are Civil only');
select is((select count(*) from public.timesheets), 8::bigint, 'vic: 8 timesheets');
select is(
  (select count(*) from public.timesheets where division_id = 'd0000000-0000-4000-8000-000000000003'),
  5::bigint, 'vic: all 5 Civil timesheets');
select is(
  (select count(*) from public.timesheets
   where division_id = 'd0000000-0000-4000-8000-000000000002'
     and user_id <> 'aaaaaaaa-0000-4000-8000-000000000005'),
  0::bigint, 'vic: Carpentry timesheets are his own only');
select is((select count(*) from public.audit_log), 2::bigint, 'vic: 2 audit_log rows');
select is(
  (select count(*) from public.audit_log where division_id <> 'd0000000-0000-4000-8000-000000000003'),
  0::bigint, 'vic: audit_log is Civil only (Carpentry row hidden, he is staff there)');
select is((select count(*) from public.divisions), 2::bigint, 'vic: 2 divisions');
select is((select count(*) from public.division_members), 4::bigint, 'vic: 4 division_members');
select is((select count(*) from public.profiles), 3::bigint, 'vic: 3 profiles');
select results_eq(
  'select user_id, division_id from public.member_rates order by division_id',
  $$values
    ('aaaaaaaa-0000-4000-8000-000000000005'::uuid, 'd0000000-0000-4000-8000-000000000002'::uuid),
    ('aaaaaaaa-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000003')$$,
  'vic: member_rates are his own Carpentry row and the Civil rows (no cara or cole)');

select throws_ok(
  $$insert into public.materials (job_id, supplier, description, amount)
    values ('b0000000-0000-4000-8000-000000000007', 'x', 'x', 1)$$,
  '42501', 'new row violates row-level security policy for table "materials"',
  'vic: staff in Carpentry cannot add Carpentry materials');
select throws_ok(
  $$insert into public.jobs (division_id, name, client_name, site_suburb)
    values ('d0000000-0000-4000-8000-000000000002', 'x', 'x', 'x')$$,
  '42501', 'new row violates row-level security policy for table "jobs"',
  'vic: staff in Carpentry cannot insert a Carpentry job');

reset role;

-- ada: read-only admin ---------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000006","role":"authenticated"}';

select is((select count(*) from public.jobs), 15::bigint, 'ada: 15 jobs');
select is((select count(*) from public.job_financials), 15::bigint, 'ada: 15 job_financials');
select is((select count(*) from public.materials), 28::bigint, 'ada: 28 materials');
select is((select count(*) from public.job_margins), 15::bigint, 'ada: 15 job_margins');
select is((select count(*) from public.timesheets), 41::bigint, 'ada: 41 timesheets');
select is((select count(*) from public.divisions), 3::bigint, 'ada: 3 divisions');
select is((select count(*) from public.division_members), 6::bigint, 'ada: 6 division_members');
select is((select count(*) from public.profiles), 6::bigint, 'ada: 6 profiles');
select is((select count(*) from public.audit_log), 5::bigint, 'ada: 5 audit_log rows');
select is((select count(*) from public.ai_usage), 1::bigint, 'ada: 1 ai_usage row');
select is((select count(*) from public.member_rates), 6::bigint, 'ada: 6 member_rates');

select throws_ok(
  $$insert into public.jobs (division_id, name, client_name, site_suburb)
    values ('d0000000-0000-4000-8000-000000000001', 'x', 'x', 'x')$$,
  '42501', 'new row violates row-level security policy for table "jobs"',
  'ada: insert into jobs is denied');
update public.jobs set name = 'hacked by admin';
select is((select count(*) from public.jobs where name = 'hacked by admin'), 0::bigint,
  'ada: update jobs changes 0 rows');
delete from public.materials;
select is((select count(*) from public.materials), 28::bigint, 'ada: delete from materials removes 0 rows');
update public.job_financials set budget = 0;
select is((select count(*) from public.job_financials where budget = 0), 0::bigint,
  'ada: update job_financials changes 0 rows');
update public.timesheets set hours = 1;
select is((select count(*) from public.timesheets where hours = 1), 0::bigint,
  'ada: update timesheets changes 0 rows');
delete from public.timesheets;
select is((select count(*) from public.timesheets), 41::bigint, 'ada: delete from timesheets removes 0 rows');
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000013')$$,
  '42501', 'not a manager of this division',
  'ada: cannot approve timesheets');

reset role;

select is((select count(*) from public.jobs), 15::bigint, 'still 15 jobs after ada''s writes');
select is((select count(*) from public.materials), 28::bigint, 'still 28 materials after ada''s writes');

-- anon: no session ---------------------------------------------------------------
set local role anon;
set local "request.jwt.claims" to '{"role":"anon"}';

select is((select count(*) from public.jobs), 0::bigint, 'anon: 0 jobs');
select is((select count(*) from public.timesheets), 0::bigint, 'anon: 0 timesheets');
select is((select count(*) from public.profiles), 0::bigint, 'anon: 0 profiles');
select is((select count(*) from public.member_rates), 0::bigint, 'anon: 0 member_rates');
select throws_ok('select count(*) from public.job_margins', '42501', null,
  'anon: job_margins is not granted');
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000013')$$,
  '42501', null, 'anon: cannot execute approve_timesheet');

reset role;

select * from finish();
rollback;
