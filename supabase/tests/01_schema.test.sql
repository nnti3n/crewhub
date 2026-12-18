-- Task 2: schema, triggers, audit log.
-- Runs as postgres against the seeded demo data (see 20261216000200_demo_data.sql):
-- lena is Landscaping staff at $45; job b...01 is Landscaping, b...12 is Civil.
-- supabase test db installs pgtap before it runs the files.
begin;

select plan(23);

-- Tables -------------------------------------------------------------------
select has_table('public', 'divisions', 'divisions exists');
select has_table('public', 'profiles', 'profiles exists');
select has_table('public', 'division_members', 'division_members exists');
select has_table('public', 'jobs', 'jobs exists');
select has_table('public', 'job_financials', 'job_financials exists');
select has_table('public', 'materials', 'materials exists');
select has_table('public', 'timesheets', 'timesheets exists');
select has_table('public', 'audit_log', 'audit_log exists');
select has_table('public', 'ai_usage', 'ai_usage exists');
select col_is_pk('public', 'ai_usage', array['bucket', 'day'], 'ai_usage pk is (bucket, day)');

-- sync_division_id: client-supplied division_id is overwritten by the job's.
-- Lena is only in Landscaping, so this insert also proves the sync trigger
-- runs before set_hourly_rate (otherwise it would raise "not a member").
insert into public.timesheets (id, job_id, division_id, user_id, work_date, hours)
values ('c0000000-0000-4000-8000-000000000901', 'b0000000-0000-4000-8000-000000000001',
        'd0000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000001',
        '2026-12-15', 8);

select is(
  (select division_id from public.timesheets where id = 'c0000000-0000-4000-8000-000000000901'),
  'd0000000-0000-4000-8000-000000000001'::uuid,
  'timesheet division_id is synced from the parent job'
);

-- set_hourly_rate: client-supplied rate is overwritten from member_rates.
insert into public.timesheets (id, job_id, user_id, work_date, hours, hourly_rate)
values ('c0000000-0000-4000-8000-000000000902', 'b0000000-0000-4000-8000-000000000001',
        'aaaaaaaa-0000-4000-8000-000000000001', '2026-12-16', 7.5, 999);

select is(
  (select hourly_rate from public.timesheets where id = 'c0000000-0000-4000-8000-000000000902'),
  45.00::numeric,
  'timesheet hourly_rate comes from member_rates, not the client'
);

-- set_hourly_rate: no membership in the job's division -> error.
select throws_ok(
  $$insert into public.timesheets (job_id, user_id, work_date, hours)
    values ('b0000000-0000-4000-8000-000000000012', 'aaaaaaaa-0000-4000-8000-000000000001',
            '2026-12-16', 4)$$,
  'P0001',
  'not a member of this division',
  'timesheet on a job outside your divisions is rejected'
);

-- write_audit: an UPDATE on jobs writes one audit row.
update public.jobs set status = 'complete'
where id = 'b0000000-0000-4000-8000-000000000001';

select is(
  (select count(*) from public.audit_log
   where table_name = 'jobs' and action = 'UPDATE'
     and row_id = 'b0000000-0000-4000-8000-000000000001'),
  1::bigint,
  'job update writes one UPDATE row to audit_log'
);

-- RLS enabled on every table ----------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.divisions'::regclass), 'RLS on divisions');
select ok((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'RLS on profiles');
select ok((select relrowsecurity from pg_class where oid = 'public.division_members'::regclass), 'RLS on division_members');
select ok((select relrowsecurity from pg_class where oid = 'public.jobs'::regclass), 'RLS on jobs');
select ok((select relrowsecurity from pg_class where oid = 'public.job_financials'::regclass), 'RLS on job_financials');
select ok((select relrowsecurity from pg_class where oid = 'public.materials'::regclass), 'RLS on materials');
select ok((select relrowsecurity from pg_class where oid = 'public.timesheets'::regclass), 'RLS on timesheets');
select ok((select relrowsecurity from pg_class where oid = 'public.audit_log'::regclass), 'RLS on audit_log');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_usage'::regclass), 'RLS on ai_usage');

select * from finish();
rollback;
