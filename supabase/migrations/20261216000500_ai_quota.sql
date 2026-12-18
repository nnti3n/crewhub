-- AI quota (spec 7.7): the assistant edge function calls this with the
-- service role before every model call.
-- Limits: 15 questions per IP per day, 300 per day globally.
-- Day = calendar day in Australia/Brisbane.
--
-- Each bucket is a conditional upsert (`... do update ... where count < limit
-- returning`): Postgres locks the row, so two parallel calls can never both
-- take the last slot. A refused call does not raise the count, so a client
-- that keeps retrying past its IP limit does not use the global budget.
-- When the global bucket is full, the IP slot taken a moment earlier is given
-- back in the same transaction.
-- ai_usage keeps old days (a few rows per visitor per day); the hourly demo
-- reset does not touch it, so the reset cannot hand out a fresh quota.

create function public.consume_ai_quota(p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'Australia/Brisbane')::date;
  v_ip_bucket text := 'ip:' || left(coalesce(nullif(btrim(p_ip), ''), 'unknown'), 64);
  v_count int;
begin
  insert into public.ai_usage as u (bucket, day, count)
  values (v_ip_bucket, v_day, 1)
  on conflict (bucket, day) do update
    set count = u.count + 1
    where u.count < 15
  returning u.count into v_count;

  if v_count is null then
    return jsonb_build_object('allowed', false, 'reason', 'ip');
  end if;

  v_count := null;
  insert into public.ai_usage as u (bucket, day, count)
  values ('global', v_day, 1)
  on conflict (bucket, day) do update
    set count = u.count + 1
    where u.count < 300
  returning u.count into v_count;

  if v_count is null then
    update public.ai_usage
    set count = count - 1
    where bucket = v_ip_bucket and day = v_day;
    return jsonb_build_object('allowed', false, 'reason', 'global');
  end if;

  return jsonb_build_object('allowed', true);
end;
$$;

-- Functions in public get execute for anon / authenticated / service_role
-- from Supabase's default privileges, so take it away explicitly.
revoke all on function public.consume_ai_quota(text) from public, anon, authenticated;
grant execute on function public.consume_ai_quota(text) to service_role;
