-- Write grants as a second layer under RLS (migration 20261216000700).
-- The definer paths that still write these tables are covered elsewhere:
-- approvals write audit_log (04), consume_ai_quota writes ai_usage (05),
-- the reset writes member_rates and audit_log (02).
begin;

select plan(20);

-- authenticated: no writes on the three server-only tables ------------------------
select ok(not has_table_privilege('authenticated', 'public.audit_log', 'INSERT'), 'authenticated cannot INSERT audit_log');
select ok(not has_table_privilege('authenticated', 'public.audit_log', 'UPDATE'), 'authenticated cannot UPDATE audit_log');
select ok(not has_table_privilege('authenticated', 'public.audit_log', 'DELETE'), 'authenticated cannot DELETE audit_log');
select ok(not has_table_privilege('authenticated', 'public.ai_usage', 'INSERT'), 'authenticated cannot INSERT ai_usage');
select ok(not has_table_privilege('authenticated', 'public.ai_usage', 'UPDATE'), 'authenticated cannot UPDATE ai_usage');
select ok(not has_table_privilege('authenticated', 'public.ai_usage', 'DELETE'), 'authenticated cannot DELETE ai_usage');
select ok(not has_table_privilege('authenticated', 'public.member_rates', 'INSERT'), 'authenticated cannot INSERT member_rates');
select ok(not has_table_privilege('authenticated', 'public.member_rates', 'UPDATE'), 'authenticated cannot UPDATE member_rates');
select ok(not has_table_privilege('authenticated', 'public.member_rates', 'DELETE'), 'authenticated cannot DELETE member_rates');

-- anon: no writes anywhere ---------------------------------------------------------
select is(
  (select count(*) from pg_tables t
   cross join unnest(array['INSERT', 'UPDATE', 'DELETE']) as p(priv)
   where t.schemaname = 'public'
     and has_table_privilege('anon', format('public.%I', t.tablename), p.priv)),
  0::bigint,
  'anon has no INSERT, UPDATE or DELETE on any public table');

-- What must stay -------------------------------------------------------------------
select ok(has_table_privilege('authenticated', 'public.timesheets', 'INSERT'), 'authenticated keeps INSERT on timesheets');
select ok(has_table_privilege('authenticated', 'public.timesheets', 'UPDATE'), 'authenticated keeps UPDATE on timesheets');
select ok(has_table_privilege('authenticated', 'public.timesheets', 'DELETE'), 'authenticated keeps DELETE on timesheets');
select ok(has_table_privilege('authenticated', 'public.audit_log', 'SELECT'), 'authenticated keeps SELECT on audit_log (RLS decides rows)');
select ok(has_table_privilege('service_role', 'public.audit_log', 'INSERT'), 'service_role keeps INSERT on audit_log');
select ok(has_table_privilege('service_role', 'public.ai_usage', 'UPDATE'), 'service_role keeps UPDATE on ai_usage');
select ok(has_table_privilege('service_role', 'public.member_rates', 'DELETE'), 'service_role keeps DELETE on member_rates');

-- The refusal comes from the grant now, before RLS ----------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$insert into public.audit_log default values$$,
  '42501', 'permission denied for table audit_log',
  'liam cannot insert into audit_log directly');
select throws_ok(
  $$update public.member_rates set hourly_rate = 999$$,
  '42501', 'permission denied for table member_rates',
  'liam cannot update member_rates directly');
reset role;

set local role anon;
select throws_ok(
  $$delete from public.jobs$$,
  '42501', 'permission denied for table jobs',
  'anon cannot delete jobs');
reset role;

select * from finish();
rollback;
