-- Task 5: AI quota (spec 7.7). Limits: 15 per IP per day, 300 per day globally.
-- Day = calendar day in Australia/Brisbane. Only service_role may call it.
begin;

select plan(19);

-- Shape and grants ----------------------------------------------------------------
select has_function('public', 'consume_ai_quota', array['text'], 'consume_ai_quota(text) exists');
select is_definer('public', 'consume_ai_quota', array['text'], 'consume_ai_quota is security definer');
select function_returns('public', 'consume_ai_quota', array['text'], 'jsonb', 'consume_ai_quota returns jsonb');
select ok(not has_function_privilege('anon', 'public.consume_ai_quota(text)', 'execute'),
  'anon cannot execute consume_ai_quota');
select ok(not has_function_privilege('authenticated', 'public.consume_ai_quota(text)', 'execute'),
  'authenticated cannot execute consume_ai_quota');
select ok(not has_function_privilege('public', 'public.consume_ai_quota(text)', 'execute'),
  'PUBLIC cannot execute consume_ai_quota');
select ok(has_function_privilege('service_role', 'public.consume_ai_quota(text)', 'execute'),
  'service_role can execute consume_ai_quota');

-- Start from empty buckets so the counts below are exact.
delete from public.ai_usage;

-- Per-IP limit ----------------------------------------------------------------------
set local role service_role;

select is(
  (select count(*)::int
   from generate_series(1, 15)
   where public.consume_ai_quota('1.2.3.4') = '{"allowed": true}'::jsonb),
  15, '15 calls from one ip are all allowed');
select is(public.consume_ai_quota('1.2.3.4'), '{"allowed": false, "reason": "ip"}'::jsonb,
  'the 16th call from that ip is refused with reason ip');
select is(
  (select count from public.ai_usage
   where bucket = 'ip:1.2.3.4' and day = (now() at time zone 'Australia/Brisbane')::date),
  15, 'the ip bucket for the Brisbane day holds 15 (a refused call adds nothing)');
select is(
  (select count from public.ai_usage
   where bucket = 'global' and day = (now() at time zone 'Australia/Brisbane')::date),
  15, 'a call refused for its ip does not use the global budget');
select is(public.consume_ai_quota('5.6.7.8'), '{"allowed": true}'::jsonb,
  'another ip is still allowed');
select is(public.consume_ai_quota(null), '{"allowed": true}'::jsonb,
  'a null ip is allowed once ...');
select is(
  (select count from public.ai_usage
   where bucket = 'ip:unknown' and day = (now() at time zone 'Australia/Brisbane')::date),
  1, '... and counts in the ip:unknown bucket');

-- Day boundary: yesterday's full bucket does not block today ---------------------------
reset role;
insert into public.ai_usage (bucket, day, count)
values ('ip:7.7.7.7', (now() at time zone 'Australia/Brisbane')::date - 1, 15);
set local role service_role;
select is(public.consume_ai_quota('7.7.7.7'), '{"allowed": true}'::jsonb,
  'a full bucket from yesterday (Brisbane) does not block today');

-- Global limit ------------------------------------------------------------------------
reset role;
update public.ai_usage set count = 300
where bucket = 'global' and day = (now() at time zone 'Australia/Brisbane')::date;
set local role service_role;
select is(public.consume_ai_quota('9.9.9.9'), '{"allowed": false, "reason": "global"}'::jsonb,
  'when the global bucket is at 300 a new ip is refused with reason global');
select is(
  (select coalesce(sum(count), 0)::int from public.ai_usage
   where bucket = 'ip:9.9.9.9' and day = (now() at time zone 'Australia/Brisbane')::date),
  0, 'a call refused globally does not use the ip budget');
reset role;

-- Client roles cannot call it ------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.consume_ai_quota('1.1.1.1')$$, '42501', null,
  'authenticated (lena) gets permission denied');
reset role;

set local role anon;
select throws_ok($$select public.consume_ai_quota('1.1.1.1')$$, '42501', null,
  'anon gets permission denied');
reset role;

select * from finish();
rollback;
