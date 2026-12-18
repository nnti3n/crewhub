-- Task 3: demo data, private.reset_demo_data() and the hourly pg_cron job.
-- Runs as postgres against the seeded database (supabase/seed.sql calls the reset).
begin;

select plan(36);

-- Seed: demo accounts ------------------------------------------------------
select is(
  (select count(*) from auth.users where email like '%@crewhub.demo'),
  6::bigint,
  'six demo users exist'
);

select is(
  (select count(*) from auth.identities
   where provider = 'email' and provider_id = user_id::text
     and user_id in (select id from auth.users where email like '%@crewhub.demo')),
  6::bigint,
  'each demo user has an email identity'
);

-- GoTrue cannot scan NULL into these string columns; sign-in fails with a 500.
select is(
  (select count(*) from auth.users
   where email like '%@crewhub.demo'
     and (confirmation_token is null or recovery_token is null
          or email_change_token_new is null or email_change is null
          or email_change_token_current is null or phone_change is null
          or phone_change_token is null or reauthentication_token is null
          or instance_id is null or aud is distinct from 'authenticated'
          or role is distinct from 'authenticated' or email_confirmed_at is null)),
  0::bigint,
  'demo users have every column GoTrue needs for password sign-in'
);

select ok(
  (select is_admin from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000006'),
  'ada is the admin'
);

-- Seed: business data ------------------------------------------------------
select is(
  (select count(*) from public.jobs where division_id = 'd0000000-0000-4000-8000-000000000001'),
  6::bigint, 'Landscaping has 6 jobs'
);
select is(
  (select count(*) from public.jobs where division_id = 'd0000000-0000-4000-8000-000000000002'),
  5::bigint, 'Carpentry has 5 jobs'
);
select is(
  (select count(*) from public.jobs where division_id = 'd0000000-0000-4000-8000-000000000003'),
  4::bigint, 'Civil has 4 jobs'
);
select is((select count(*) from public.job_financials), 15::bigint, 'every job has financials');

-- Over budget in job_margins terms: approved labour + materials > budget.
create temp table margins on commit drop as
select f.job_id, f.division_id,
       coalesce((select sum(t.hours * t.hourly_rate) from public.timesheets t
                 where t.job_id = f.job_id and t.status = 'approved'), 0)
     + coalesce((select sum(m.amount) from public.materials m
                 where m.job_id = f.job_id), 0) > f.budget as over_budget
from public.job_financials f;

select is(
  (select count(*) from margins
   where over_budget and division_id = 'd0000000-0000-4000-8000-000000000001'),
  2::bigint, 'two Landscaping jobs are over budget'
);
select is(
  (select count(*) from margins
   where over_budget and division_id = 'd0000000-0000-4000-8000-000000000002'),
  1::bigint, 'one Carpentry job is over budget'
);

select is(
  (select count(*) from public.timesheets
   where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and status = 'submitted'),
  2::bigint, 'lena has two submitted timesheets'
);
select is(
  (select count(*) from public.timesheets
   where user_id = 'aaaaaaaa-0000-4000-8000-000000000002' and status = 'submitted'
     and division_id = 'd0000000-0000-4000-8000-000000000001'),
  1::bigint, 'liam has one submitted timesheet in Landscaping'
);
select is(
  (select count(*) from public.timesheets
   where user_id = 'aaaaaaaa-0000-4000-8000-000000000005' and status = 'submitted'
     and division_id = 'd0000000-0000-4000-8000-000000000002'),
  1::bigint, 'vic has one submitted timesheet in Carpentry'
);
select is(
  (select count(*) from public.timesheets where status = 'rejected'),
  1::bigint, 'exactly one timesheet is rejected'
);
select ok(
  (select count(*) from public.timesheets where status = 'approved') > 0,
  'some timesheets are approved'
);
select ok(
  (select min(work_date) >= current_date - 21 and max(work_date) < current_date
   from public.timesheets),
  'timesheets fall in the last 3 weeks'
);

-- Reset restores demo accounts in place (Review Focus 1) --------------------
create temp table lena_before on commit drop as
select id from auth.users where email = 'landscaping.staff@crewhub.demo';

-- A session row cascades away if the reset ever deletes the user.
insert into auth.sessions (id, user_id)
values ('5e550000-0000-4000-8000-000000000001', (select id from lena_before));

update auth.users
set email = 'hijacked@example.com',
    encrypted_password = extensions.crypt('changed-by-visitor', extensions.gen_salt('bf'))
where id = (select id from lena_before);

delete from public.jobs;
delete from public.member_rates;

insert into public.ai_usage (bucket, day, count) values ('global', current_date, 7);

select private.reset_demo_data();

select is(
  (select id from auth.users where email = 'landscaping.staff@crewhub.demo'),
  (select id from lena_before),
  'reset keeps demo user ids'
);
select is(
  (select email::text from auth.users where id = (select id from lena_before)),
  'landscaping.staff@crewhub.demo',
  'reset restores the demo email'
);
select ok(
  (select encrypted_password = extensions.crypt('crewhub-demo-2026', encrypted_password)
   from auth.users where id = (select id from lena_before)),
  'reset restores the shared password'
);
select is(
  (select count(*) from auth.sessions where id = '5e550000-0000-4000-8000-000000000001'),
  1::bigint,
  'reset updates demo users in place and never deletes them'
);
select is((select count(*) from public.jobs), 15::bigint, 'reset restores all 15 jobs');
select results_eq(
  $$select user_id, division_id, hourly_rate from public.member_rates order by user_id, division_id$$,
  $$values
    ('aaaaaaaa-0000-4000-8000-000000000001'::uuid, 'd0000000-0000-4000-8000-000000000001'::uuid, 45.00::numeric(8, 2)),
    ('aaaaaaaa-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 65.00),
    ('aaaaaaaa-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000002', 45.00),
    ('aaaaaaaa-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000002', 65.00),
    ('aaaaaaaa-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000002', 45.00),
    ('aaaaaaaa-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000003', 65.00)$$,
  'reset restores every member_rates row'
);
-- The reset writes 3 fixed audit rows, one per division, after it clears the log.
select results_eq(
  $$select id, table_name, row_id, action, actor_id, division_id,
           old ->> 'status', new ->> 'status'
    from public.audit_log order by id$$,
  $$values
    (1::bigint, 'timesheets'::text, 'c0000000-0000-4000-8000-000000000010'::uuid, 'UPDATE'::text,
     'aaaaaaaa-0000-4000-8000-000000000002'::uuid, 'd0000000-0000-4000-8000-000000000001'::uuid,
     'submitted'::text, 'approved'::text),
    (2, 'timesheets', 'c0000000-0000-4000-8000-000000000036', 'UPDATE',
     'aaaaaaaa-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000002',
     'submitted', 'approved'),
    (3, 'jobs', 'b0000000-0000-4000-8000-000000000012', 'UPDATE',
     'aaaaaaaa-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000003',
     'active', 'complete')$$,
  'reset seeds 3 audit rows: one approval each in Landscaping and Carpentry, one job update in Civil'
);
select is(
  (select count(*) from public.audit_log a
   join public.timesheets t on t.id = a.row_id
   where a.table_name = 'timesheets'
     and a.new = to_jsonb(t)
     and a.at = t.reviewed_at
     and a.old ->> 'reviewed_by' is null and a.old ->> 'reviewed_at' is null
     and t.reviewed_by = a.actor_id),
  2::bigint,
  'seeded approvals match their timesheets: new is the row, at is reviewed_at, actor is the reviewer'
);
select is(
  (select count(*) from public.audit_log a
   join public.jobs j on j.id = a.row_id
   where a.table_name = 'jobs' and a.new = to_jsonb(j)
     and a.old = to_jsonb(j) || '{"status": "active"}'::jsonb
     and a.at < now()),
  1::bigint,
  'seeded job update matches the job: new is the row, old differs only in status'
);

-- Right after a reset, RLS (not an empty table) decides what each user reads.
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*) from public.audit_log), 0::bigint, 'after a reset lena (staff) reads 0 audit rows');
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';
select results_eq(
  $$select row_id, division_id from public.audit_log$$,
  $$values ('c0000000-0000-4000-8000-000000000010'::uuid, 'd0000000-0000-4000-8000-000000000001'::uuid)$$,
  'after a reset liam reads exactly the seeded Landscaping row'
);
reset role;
select is(
  (select count from public.ai_usage where bucket = 'global' and day = current_date),
  7,
  'reset does not touch ai_usage'
);

-- Two demo users swap emails (email change autoconfirms). A row-by-row
-- upsert would hit users_email_partial_key and roll back every run.
update auth.users set email = 'tmp@example.com'
where id = 'aaaaaaaa-0000-4000-8000-000000000001';
update auth.users set email = 'landscaping.staff@crewhub.demo'
where id = 'aaaaaaaa-0000-4000-8000-000000000002';

select lives_ok(
  'select private.reset_demo_data()',
  'reset succeeds after two demo users swap emails'
);
select is(
  (select array_agg(email::text order by id) from auth.users
   where id in ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002')),
  array['landscaping.staff@crewhub.demo', 'landscaping.manager@crewhub.demo'],
  'reset gives both swapped users their demo emails back'
);
select is(
  (select array_agg(id order by id) from public.audit_log),
  array[1, 2, 3]::bigint[],
  'a second reset writes the same 3 audit rows again (idempotent)'
);

-- pg_cron -----------------------------------------------------------------
select is(
  (select count(*) from cron.job where jobname = 'reset-demo' and schedule = '0 * * * *'),
  1::bigint,
  'reset-demo runs every hour'
);

-- Clients cannot call the reset --------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_ok(
  'select private.reset_demo_data()',
  '42501',
  null,
  'authenticated users cannot run the reset'
);
select throws_ok(
  'select private.reset_demo_business_data()',
  '42501',
  null,
  'authenticated users cannot run the inner reset either'
);

reset role;

select ok(
  has_function_privilege('service_role', 'private.reset_demo_data()', 'execute'),
  'service_role can run the reset'
);
select ok(
  not has_function_privilege('service_role', 'private.reset_demo_business_data()', 'execute'),
  'only the reset itself calls the inner reset (no service_role grant)'
);

select * from finish();
rollback;
