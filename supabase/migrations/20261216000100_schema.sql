-- CrewHub schema, triggers and audit log (spec 7.3).
-- RLS is enabled on every table here; policies come in a later migration.
-- Until then only the table owner (postgres) can read or write.

-- Schema for helper and trigger functions. Not listed in [api] schemas,
-- so PostgREST never exposes it.
create schema if not exists private;

-- Enums ----------------------------------------------------------------------
create type public.division_role as enum ('staff', 'manager');
create type public.job_status as enum ('quoted', 'active', 'complete');
create type public.timesheet_status as enum ('submitted', 'approved', 'rejected');

-- Tables ---------------------------------------------------------------------
create table public.divisions (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null,
  is_admin boolean not null default false
);

create table public.division_members (
  user_id uuid not null references public.profiles (id) on delete cascade,
  division_id uuid not null references public.divisions (id) on delete cascade,
  role public.division_role not null,
  hourly_rate numeric(8, 2) not null check (hourly_rate >= 0),
  -- The pk's leading column serves lookups by user_id.
  primary key (user_id, division_id)
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  division_id uuid not null references public.divisions (id),
  name text not null,
  client_name text not null,
  site_suburb text not null,
  status public.job_status not null default 'quoted',
  created_at timestamptz not null default now()
);

-- Money is split out so RLS can hide it from staff.
create table public.job_financials (
  job_id uuid primary key references public.jobs (id) on delete cascade,
  division_id uuid not null references public.divisions (id),
  budget numeric(12, 2) not null check (budget >= 0),
  contract_value numeric(12, 2) not null check (contract_value >= 0)
);

create table public.materials (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  division_id uuid not null references public.divisions (id),
  supplier text not null,
  description text not null,
  amount numeric(12, 2) not null check (amount >= 0),
  purchased_on date not null default current_date
);

create table public.timesheets (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  division_id uuid not null references public.divisions (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  work_date date not null,
  hours numeric(4, 2) not null check (hours > 0 and hours <= 24),
  -- Set by private.set_hourly_rate(), never from the client.
  hourly_rate numeric(8, 2) not null,
  status public.timesheet_status not null default 'submitted',
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  note text
);

-- Written only by private.write_audit(). No FKs, so audit rows outlive the
-- rows and users they describe.
create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id uuid not null,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  actor_id uuid,
  division_id uuid,
  old jsonb,
  new jsonb,
  at timestamptz not null default now()
);

-- bucket is 'ip:<address>' or 'global'.
create table public.ai_usage (
  bucket text not null,
  day date not null,
  count int not null default 0 check (count >= 0),
  primary key (bucket, day)
);

-- Indexes --------------------------------------------------------------------
create index division_members_division_id_idx on public.division_members (division_id);
create index jobs_division_id_idx on public.jobs (division_id);
create index job_financials_division_id_idx on public.job_financials (division_id);
create index materials_division_id_idx on public.materials (division_id);
create index materials_job_id_idx on public.materials (job_id);
create index timesheets_division_id_idx on public.timesheets (division_id);
create index timesheets_user_id_idx on public.timesheets (user_id);
create index timesheets_job_id_idx on public.timesheets (job_id);
create index audit_log_division_id_idx on public.audit_log (division_id);

-- Row level security ---------------------------------------------------------
alter table public.divisions enable row level security;
alter table public.profiles enable row level security;
alter table public.division_members enable row level security;
alter table public.jobs enable row level security;
alter table public.job_financials enable row level security;
alter table public.materials enable row level security;
alter table public.timesheets enable row level security;
alter table public.audit_log enable row level security;
alter table public.ai_usage enable row level security;

-- Trigger functions ----------------------------------------------------------
-- All are security definer so they read parent rows and write audit_log
-- regardless of the caller's RLS. search_path is empty, so every name is
-- schema-qualified.

-- Keeps a child row's division_id equal to its parent job's division.
create function private.sync_division_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select j.division_id into new.division_id
  from public.jobs j
  where j.id = new.job_id;

  if not found then
    raise exception 'job % not found', new.job_id;
  end if;

  return new;
end;
$$;

-- Sets a timesheet's rate from the worker's membership in the job's division.
-- Needs new.division_id already synced, see trigger names below.
create function private.set_hourly_rate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select dm.hourly_rate into new.hourly_rate
  from public.division_members dm
  where dm.user_id = new.user_id
    and dm.division_id = new.division_id;

  if not found then
    raise exception 'not a member of this division';
  end if;

  return new;
end;
$$;

-- Writes one audit_log row per changed row.
create function private.write_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  insert into public.audit_log (table_name, row_id, action, actor_id, division_id, old, new)
  values (
    tg_table_name,
    -- job_financials has no id; its key is job_id.
    coalesce(v_row ->> 'id', v_row ->> 'job_id')::uuid,
    tg_op,
    auth.uid(),
    (v_row ->> 'division_id')::uuid,
    v_old,
    v_new
  );

  return null;
end;
$$;

-- Triggers -------------------------------------------------------------------
-- Postgres fires triggers of the same timing and event in name order.
-- The numeric prefixes make the order explicit: on timesheets,
-- trg_10_sync_division_id runs before trg_20_set_hourly_rate.

create trigger trg_10_sync_division_id
before insert or update on public.job_financials
for each row execute function private.sync_division_id();

create trigger trg_10_sync_division_id
before insert or update on public.materials
for each row execute function private.sync_division_id();

create trigger trg_10_sync_division_id
before insert or update on public.timesheets
for each row execute function private.sync_division_id();

create trigger trg_20_set_hourly_rate
before insert on public.timesheets
for each row execute function private.set_hourly_rate();

create trigger trg_90_write_audit
after insert or update or delete on public.jobs
for each row execute function private.write_audit();

create trigger trg_90_write_audit
after insert or update or delete on public.job_financials
for each row execute function private.write_audit();

create trigger trg_90_write_audit
after insert or update or delete on public.materials
for each row execute function private.write_audit();

create trigger trg_90_write_audit
after insert or update or delete on public.timesheets
for each row execute function private.write_audit();
