-- Task 4: approve / reject RPCs and timesheet writes (spec 7.4).
-- Tests run in order and build on each other's changes; the file ends with rollback.
-- Fixed rows (seed): lena's submitted c...13 / c...17, lena's rejected c...12,
-- liam's own submitted c...18, cara's submitted c...30, vic's Carpentry submitted c...31.
begin;

select plan(52);

-- liam (Landscaping manager) ---------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';

select lives_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000013')$$,
  'liam approves lena''s submitted timesheet');
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000018')$$,
  '42501', 'cannot review your own timesheet',
  'liam cannot approve his own timesheet');
select throws_ok(
  $$select public.reject_timesheet('c0000000-0000-4000-8000-000000000018', 'no')$$,
  '42501', 'cannot review your own timesheet',
  'liam cannot reject his own timesheet');
-- Prove-it picks an own row of any status: ownership is checked before status,
-- so an own approved or rejected row is still refused with 42501, never approved.
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000004')$$,
  '42501', 'cannot review your own timesheet',
  'liam cannot approve his own already-approved timesheet (ownership before status)');
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000013')$$,
  'P0001', 'timesheet is not pending',
  'liam cannot approve the same timesheet twice');
select throws_ok(
  $$select public.reject_timesheet('c0000000-0000-4000-8000-000000000001', 'late')$$,
  'P0001', 'timesheet is not pending',
  'liam cannot reject an approved timesheet');
select throws_ok(
  $$select public.approve_timesheet('00000000-0000-4000-8000-000000000000')$$,
  'P0002', 'timesheet not found',
  'approving a missing timesheet raises not found');
select throws_ok(
  $$select public.reject_timesheet('00000000-0000-4000-8000-000000000000', 'x')$$,
  'P0002', 'timesheet not found',
  'rejecting a missing timesheet raises not found');
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000030')$$,
  '42501', 'not a manager of this division',
  'liam cannot approve a Carpentry timesheet');
-- The RPC's bypass flag must not outlive the RPC within the same transaction.
select throws_ok(
  $$update public.timesheets set status = 'approved'
    where id = 'c0000000-0000-4000-8000-000000000018'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'after an RPC in the same transaction, direct status updates are still blocked');

reset role;

select is(
  (select status::text from public.timesheets where id = 'c0000000-0000-4000-8000-000000000013'),
  'approved', 'c...13 is approved');
select is(
  (select reviewed_by from public.timesheets where id = 'c0000000-0000-4000-8000-000000000013'),
  'aaaaaaaa-0000-4000-8000-000000000002'::uuid, 'c...13 reviewed_by is liam');
select ok(
  (select reviewed_at is not null from public.timesheets where id = 'c0000000-0000-4000-8000-000000000013'),
  'c...13 reviewed_at is set');
select is((select count(*) from public.audit_log), 4::bigint, 'the approval wrote exactly one audit_log row (3 seeded by the reset + 1)');
select is(
  (select count(*) from public.audit_log
   where table_name = 'timesheets' and action = 'UPDATE'
     and row_id = 'c0000000-0000-4000-8000-000000000013'
     and actor_id = 'aaaaaaaa-0000-4000-8000-000000000002'
     and division_id = 'd0000000-0000-4000-8000-000000000001'
     and new ->> 'status' = 'approved' and old ->> 'status' = 'submitted'),
  1::bigint, 'the audit row records liam approving c...13 in Landscaping');
select is(
  (select status::text from public.timesheets where id = 'c0000000-0000-4000-8000-000000000018'),
  'submitted', 'c...18 (liam''s own) is still submitted');

-- lena (Landscaping staff) -------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000017')$$,
  '42501', 'not a manager of this division',
  'lena cannot approve her own timesheet');
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000001')$$,
  '42501', 'not a manager of this division',
  'lena cannot approve her own already-approved timesheet (manager check first)');
select throws_ok(
  $$select public.reject_timesheet('c0000000-0000-4000-8000-000000000018', 'no')$$,
  '42501', 'not a manager of this division',
  'lena cannot reject liam''s timesheet');

-- Only reject_timesheet writes the note.
select throws_ok(
  $$update public.timesheets set note = 'Hours were right'
    where id = 'c0000000-0000-4000-8000-000000000012'$$,
  '42501', 'use approve_timesheet / reject_timesheet',
  'lena cannot change the reviewer note on her rejected timesheet');

-- Edit a rejected timesheet: it goes back to submitted.
update public.timesheets set hours = 8 where id = 'c0000000-0000-4000-8000-000000000012';
select is(
  (select status::text from public.timesheets where id = 'c0000000-0000-4000-8000-000000000012'),
  'submitted', 'lena edits her rejected timesheet: status becomes submitted');
select is(
  (select hours from public.timesheets where id = 'c0000000-0000-4000-8000-000000000012'),
  8.00::numeric, 'lena edits her rejected timesheet: hours change');
select is(
  (select (reviewed_by, reviewed_at)::text from public.timesheets
   where id = 'c0000000-0000-4000-8000-000000000012'),
  '(,)', 'resubmit clears the old reviewed_by and reviewed_at');
select is(
  (select note from public.timesheets where id = 'c0000000-0000-4000-8000-000000000012'),
  'Hours don''t match the site diary. Please check and resubmit.',
  'resubmit keeps the rejection note');

-- Edit a submitted timesheet: stays submitted.
update public.timesheets set hours = 6 where id = 'c0000000-0000-4000-8000-000000000017';
select is(
  (select (status::text, hours)::text from public.timesheets
   where id = 'c0000000-0000-4000-8000-000000000017'),
  '(submitted,6.00)', 'lena edits her submitted timesheet: hours change, still submitted');

-- Approved rows are locked for staff: 0 rows.
update public.timesheets set hours = 1 where id = 'c0000000-0000-4000-8000-000000000001';
delete from public.timesheets where id = 'c0000000-0000-4000-8000-000000000001';
select is(
  (select hours from public.timesheets where id = 'c0000000-0000-4000-8000-000000000001'),
  8.00::numeric, 'lena cannot edit or delete an approved timesheet');

-- Insert own: rate comes from her membership, status is submitted.
select lives_ok(
  $$insert into public.timesheets (id, job_id, user_id, work_date, hours, hourly_rate)
    values ('c0000000-0000-4000-8000-000000000950', 'b0000000-0000-4000-8000-000000000001',
            'aaaaaaaa-0000-4000-8000-000000000001', current_date, 4, 999)$$,
  'lena inserts her own timesheet');
select is(
  (select (status::text, hourly_rate)::text from public.timesheets
   where id = 'c0000000-0000-4000-8000-000000000950'),
  '(submitted,45.00)', 'lena''s new timesheet is submitted at her rate of 45');
select throws_ok(
  $$insert into public.timesheets (job_id, user_id, work_date, hours)
    values ('b0000000-0000-4000-8000-000000000007', 'aaaaaaaa-0000-4000-8000-000000000001',
            current_date, 4)$$,
  'P0001', 'not a member of this division',
  'lena cannot log time on a Carpentry job');

delete from public.timesheets where id = 'c0000000-0000-4000-8000-000000000950';
select is(
  (select count(*) from public.timesheets where id = 'c0000000-0000-4000-8000-000000000950'),
  0::bigint, 'lena deletes her own submitted timesheet');

reset role;

-- vic (Civil manager, Carpentry staff) ---------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';

select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000030')$$,
  '42501', 'not a manager of this division',
  'vic cannot approve cara''s Carpentry timesheet (he is staff there)');
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000031')$$,
  '42501', 'not a manager of this division',
  'vic cannot approve his own Carpentry timesheet');

reset role;

-- cole (Carpentry manager) ---------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000004","role":"authenticated"}';

select lives_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000031')$$,
  'cole approves vic''s Carpentry timesheet');
select lives_ok(
  $$select public.reject_timesheet('c0000000-0000-4000-8000-000000000030', 'Wrong job code.')$$,
  'cole rejects cara''s timesheet');
select throws_ok(
  $$select public.approve_timesheet('c0000000-0000-4000-8000-000000000017')$$,
  '42501', 'not a manager of this division',
  'cole cannot approve a Landscaping timesheet');

-- Manager writes in his own division.
select lives_ok(
  $$insert into public.jobs (id, division_id, name, client_name, site_suburb)
    values ('b0000000-0000-4000-8000-000000000950', 'd0000000-0000-4000-8000-000000000002',
            'Garden shed', 'Test client', 'Kedron')$$,
  'cole inserts a Carpentry job');
select lives_ok(
  $$insert into public.job_financials (job_id, budget, contract_value)
    values ('b0000000-0000-4000-8000-000000000950', 1000, 1500)$$,
  'cole inserts its financials');
select lives_ok(
  $$insert into public.materials (id, job_id, supplier, description, amount)
    values ('e0000000-0000-4000-8000-000000000950', 'b0000000-0000-4000-8000-000000000950',
            'Timberline Hardwoods', 'Cladding', 1200)$$,
  'cole adds materials');
select is(
  (select (labour_cost, materials_cost, margin, over_budget)::text from public.job_margins
   where job_id = 'b0000000-0000-4000-8000-000000000950'),
  '(0,1200.00,300.00,t)', 'cole: job_margins for the new job (0 labour, 1200 materials, over budget)');
select lives_ok(
  $$update public.job_financials set budget = 2000
    where job_id = 'b0000000-0000-4000-8000-000000000950'$$,
  'cole updates the budget');
select is(
  (select over_budget from public.job_margins where job_id = 'b0000000-0000-4000-8000-000000000950'),
  false, 'cole: raised budget clears over_budget');
delete from public.materials where id = 'e0000000-0000-4000-8000-000000000950';
select is(
  (select count(*) from public.materials where id = 'e0000000-0000-4000-8000-000000000950'),
  0::bigint, 'cole deletes materials');
-- No delete policy on job_financials or jobs: 0 rows.
delete from public.job_financials where job_id = 'b0000000-0000-4000-8000-000000000950';
delete from public.jobs where id = 'b0000000-0000-4000-8000-000000000950';
select is(
  (select count(*) from public.job_financials where job_id = 'b0000000-0000-4000-8000-000000000950'),
  1::bigint, 'cole cannot delete job_financials');
select is(
  (select count(*) from public.jobs where id = 'b0000000-0000-4000-8000-000000000950'),
  1::bigint, 'cole cannot delete jobs');

reset role;

select is(
  (select (status::text, reviewed_by)::text from public.timesheets
   where id = 'c0000000-0000-4000-8000-000000000031'),
  '(approved,aaaaaaaa-0000-4000-8000-000000000004)', 'c...31 approved by cole');
select is(
  (select (status::text, reviewed_by, note)::text from public.timesheets
   where id = 'c0000000-0000-4000-8000-000000000030'),
  '(rejected,aaaaaaaa-0000-4000-8000-000000000004,"Wrong job code.")', 'c...30 rejected by cole with a note');
select ok(
  (select reviewed_at is not null from public.timesheets where id = 'c0000000-0000-4000-8000-000000000030'),
  'c...30 reviewed_at is set');

-- An audited write as liam (one actor, one division) -----------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';

select lives_ok(
  $$update public.jobs set name = 'Retaining wall, turf and edging'
    where id = 'b0000000-0000-4000-8000-000000000001'$$,
  'liam renames a Landscaping job');
update public.jobs set name = 'renamed by liam' where id = 'b0000000-0000-4000-8000-000000000007';
select is(
  (select count(*) from public.audit_log
   where table_name = 'jobs' and row_id = 'b0000000-0000-4000-8000-000000000001'
     and action = 'UPDATE'),
  1::bigint, 'liam can read the audit row for his change');

reset role;

select is(
  (select (actor_id, division_id)::text from public.audit_log
   where table_name = 'jobs' and row_id = 'b0000000-0000-4000-8000-000000000001'),
  '(aaaaaaaa-0000-4000-8000-000000000002,d0000000-0000-4000-8000-000000000001)',
  'audit row: actor is liam, division is Landscaping');
select is(
  (select new ->> 'name' from public.audit_log
   where table_name = 'jobs' and row_id = 'b0000000-0000-4000-8000-000000000001'),
  'Retaining wall, turf and edging', 'audit row holds the new name');
select is(
  (select name from public.jobs where id = 'b0000000-0000-4000-8000-000000000007'),
  'Deck replacement', 'liam''s rename of a Carpentry job changed nothing');

select * from finish();
rollback;
