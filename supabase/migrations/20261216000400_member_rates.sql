-- Fix round 1 for the access rules: pay rates are money, so staff must not
-- see coworkers' rates. hourly_rate moves out of division_members (readable
-- by everyone in the division) into member_rates (own row, managers, admin).
-- Also: execute on new private functions is never granted to PUBLIC, and the
-- timesheet guard locks note and clears the old review on resubmit.

-- New functions get no PUBLIC execute by default, so a future private
-- function is never callable by authenticated (which has usage on private)
-- by accident. This must be the global default for role postgres:
-- `... in schema private revoke ...` is a no-op, because per-schema default
-- privileges only add to the global ones. Functions in public still get
-- anon / authenticated / service_role execute from Supabase's public-schema
-- defaults; every RPC states its own grants anyway.
alter default privileges for role postgres revoke execute on functions from public;

-- member_rates ------------------------------------------------------------------
create table public.member_rates (
  user_id uuid not null,
  division_id uuid not null,
  hourly_rate numeric(8, 2) not null check (hourly_rate >= 0),
  primary key (user_id, division_id),
  foreign key (user_id, division_id)
    references public.division_members (user_id, division_id) on delete cascade
);

create index member_rates_division_id_idx on public.member_rates (division_id);

alter table public.member_rates enable row level security;
revoke truncate on public.member_rates from anon, authenticated;

-- Copy existing rates before the column goes (empty on a fresh db reset).
insert into public.member_rates (user_id, division_id, hourly_rate)
select dm.user_id, dm.division_id, dm.hourly_rate
from public.division_members dm;

alter table public.division_members drop column hourly_rate;

-- Read: your own rates (your own pay), every rate in a division you manage,
-- or everything as admin. No client writes.
create policy member_rates_read_own on public.member_rates
for select to authenticated
using (user_id = (select auth.uid()));

create policy member_rates_managers_read_division on public.member_rates
for select to authenticated
using (division_id = any ((select private.manager_division_ids())::uuid[]));

create policy member_rates_admin_read on public.member_rates
for select to authenticated
using ((select private.is_admin()));

-- Timesheet rate now comes from member_rates ----------------------------------------
create or replace function private.set_hourly_rate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.division_members dm
    where dm.user_id = new.user_id
      and dm.division_id = new.division_id
  ) then
    raise exception 'not a member of this division';
  end if;

  select mr.hourly_rate into new.hourly_rate
  from public.member_rates mr
  where mr.user_id = new.user_id
    and mr.division_id = new.division_id;

  if not found then
    raise exception 'no hourly rate for this member';
  end if;

  return new;
end;
$$;

-- Timesheet guard: also locks note, and clears the old review on resubmit ----------
create or replace function private.guard_timesheet_update()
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
     or new.user_id is distinct from old.user_id
     -- Only reject_timesheet writes the reviewer's note.
     or new.note is distinct from old.note then
    raise exception 'use approve_timesheet / reject_timesheet' using errcode = '42501';
  end if;

  -- The owner editing a rejected row resubmits it. The old review no longer
  -- applies, so clear it. The rejection note stays as context.
  if old.status = 'rejected'
     and new.status in ('rejected', 'submitted')
     and old.user_id = auth.uid() then
    new.status := 'submitted';
    new.reviewed_by := null;
    new.reviewed_at := null;
  elsif new.status is distinct from old.status then
    raise exception 'use approve_timesheet / reject_timesheet' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- New timesheets carry no note either.
alter policy timesheets_staff_insert_own on public.timesheets
with check (
  user_id = (select auth.uid())
  and status = 'submitted'
  and reviewed_by is null
  and reviewed_at is null
  and note is null
  and division_id = any ((select private.member_division_ids())::uuid[])
);

-- Reset seeds member_rates ----------------------------------------------------------
-- Same as 20261216000200_demo_data.sql, except division_members has no rate
-- and member_rates is truncated and seeded.
create or replace function private.reset_demo_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Divisions
  d_land constant uuid := 'd0000000-0000-4000-8000-000000000001';
  d_carp constant uuid := 'd0000000-0000-4000-8000-000000000002';
  d_civil constant uuid := 'd0000000-0000-4000-8000-000000000003';
  -- Demo identities
  u_lena constant uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
  u_liam constant uuid := 'aaaaaaaa-0000-4000-8000-000000000002';
  u_cara constant uuid := 'aaaaaaaa-0000-4000-8000-000000000003';
  u_cole constant uuid := 'aaaaaaaa-0000-4000-8000-000000000004';
  u_vic constant uuid := 'aaaaaaaa-0000-4000-8000-000000000005';
  u_ada constant uuid := 'aaaaaaaa-0000-4000-8000-000000000006';
  v_password text := extensions.crypt('crewhub-demo-2026', extensions.gen_salt('bf'));
begin
  -- 1. Demo accounts. Upsert in place and never delete: profiles, sessions and
  --    identities hang off these ids. A visitor who changes a demo email or
  --    password is undone here within the hour.
  --    Email changes autoconfirm, so two demo users can swap emails. The upsert
  --    below updates row by row against the unique index on email, so clear
  --    the demo emails first (NULLs never collide).
  update auth.users
  set email = null
  where id in (u_lena, u_liam, u_cara, u_cole, u_vic, u_ada);

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    -- GoTrue scans these into Go strings and fails on NULL.
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  )
  select
    '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
    u.email, v_password, now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', u.full_name), now(), now(),
    '', '', '', '', '', '', '', ''
  from (values
    (u_lena, 'landscaping.staff@crewhub.demo', 'Lena Park'),
    (u_liam, 'landscaping.manager@crewhub.demo', 'Liam Ross'),
    (u_cara, 'carpentry.staff@crewhub.demo', 'Cara Doyle'),
    (u_cole, 'carpentry.manager@crewhub.demo', 'Cole Baker'),
    (u_vic, 'civil.manager@crewhub.demo', 'Vic Moreno'),
    (u_ada, 'admin@crewhub.demo', 'Ada Grant')
  ) as u (id, email, full_name)
  on conflict (id) do update set
    instance_id = excluded.instance_id,
    aud = excluded.aud,
    role = excluded.role,
    email = excluded.email,
    encrypted_password = excluded.encrypted_password,
    email_confirmed_at = excluded.email_confirmed_at,
    raw_app_meta_data = excluded.raw_app_meta_data,
    raw_user_meta_data = excluded.raw_user_meta_data,
    updated_at = now(),
    confirmation_token = '',
    recovery_token = '',
    email_change_token_new = '',
    email_change = '',
    email_change_token_current = '',
    email_change_confirm_status = 0,
    phone = null,
    phone_change = '',
    phone_change_token = '',
    reauthentication_token = '',
    banned_until = null,
    deleted_at = null;

  insert into auth.identities (
    provider_id, user_id, identity_data, provider, created_at, updated_at
  )
  select
    u.id::text, u.id,
    jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
    'email', now(), now()
  from auth.users u
  where u.id in (u_lena, u_liam, u_cara, u_cole, u_vic, u_ada)
  on conflict (provider_id, provider) do update set
    user_id = excluded.user_id,
    identity_data = excluded.identity_data,
    updated_at = now();

  -- 2. Business tables. TRUNCATE fires no row triggers, so it writes no audit.
  truncate
    public.timesheets,
    public.materials,
    public.job_financials,
    public.jobs,
    public.member_rates,
    public.division_members,
    public.profiles,
    public.divisions;

  insert into public.divisions (id, name) values
    (d_land, 'Landscaping'),
    (d_carp, 'Carpentry'),
    (d_civil, 'Civil');

  insert into public.profiles (id, full_name, is_admin) values
    (u_lena, 'Lena Park', false),
    (u_liam, 'Liam Ross', false),
    (u_cara, 'Cara Doyle', false),
    (u_cole, 'Cole Baker', false),
    (u_vic, 'Vic Moreno', false),
    (u_ada, 'Ada Grant', true);

  insert into public.division_members (user_id, division_id, role) values
    (u_lena, d_land, 'staff'),
    (u_liam, d_land, 'manager'),
    (u_cara, d_carp, 'staff'),
    (u_cole, d_carp, 'manager'),
    (u_vic, d_civil, 'manager'),
    (u_vic, d_carp, 'staff');

  -- Pay rates are money: managers and the member only (see member_rates policies).
  insert into public.member_rates (user_id, division_id, hourly_rate) values
    (u_lena, d_land, 45),
    (u_liam, d_land, 65),
    (u_cara, d_carp, 45),
    (u_cole, d_carp, 65),
    (u_vic, d_civil, 65),
    (u_vic, d_carp, 45);

  -- Jobs b...01-06 Landscaping, 07-11 Carpentry, 12-15 Civil.
  insert into public.jobs (id, division_id, name, client_name, site_suburb, status, created_at)
  select j.id::uuid, j.division_id, j.name, j.client_name, j.site_suburb,
         j.status::public.job_status, now() - make_interval(days => j.age_days)
  from (values
    ('b0000000-0000-4000-8000-000000000001', d_land, 'Retaining wall and turf', 'Harlow family', 'Paddington', 'active', 35),
    ('b0000000-0000-4000-8000-000000000002', d_land, 'Courtyard garden refresh', 'Okafor townhouse', 'New Farm', 'complete', 40),
    ('b0000000-0000-4000-8000-000000000003', d_land, 'Pool surrounds planting', 'Brennan family', 'Bulimba', 'active', 24),
    ('b0000000-0000-4000-8000-000000000004', d_land, 'Native verge planting', 'Juniper Lane Body Corporate', 'Ashgrove', 'quoted', 3),
    ('b0000000-0000-4000-8000-000000000005', d_land, 'Sports oval drainage', 'Marlow Creek Sports Club', 'Wavell Heights', 'active', 28),
    ('b0000000-0000-4000-8000-000000000006', d_land, 'Rooftop planter boxes', 'Tessaro Apartments', 'Fortitude Valley', 'complete', 30),
    ('b0000000-0000-4000-8000-000000000007', d_carp, 'Deck replacement', 'Pham residence', 'Carindale', 'active', 26),
    ('b0000000-0000-4000-8000-000000000008', d_carp, 'Kitchen cabinetry', 'Lindqvist home', 'Ascot', 'active', 18),
    ('b0000000-0000-4000-8000-000000000009', d_carp, 'Built-in wardrobes', 'Reyes family', 'Indooroopilly', 'complete', 32),
    ('b0000000-0000-4000-8000-000000000010', d_carp, 'Pergola and screening', 'Ashby family', 'Coorparoo', 'quoted', 2),
    ('b0000000-0000-4000-8000-000000000011', d_carp, 'Stair balustrade', 'Moreau residence', 'Hamilton', 'active', 12),
    ('b0000000-0000-4000-8000-000000000012', d_civil, 'Driveway and crossover', 'Galloway residence', 'Toowong', 'complete', 30),
    ('b0000000-0000-4000-8000-000000000013', d_civil, 'Car park resurfacing', 'Oakridge Medical Centre', 'Sunnybank', 'active', 20),
    ('b0000000-0000-4000-8000-000000000014', d_civil, 'Stormwater upgrade', 'Bayview Terrace Owners', 'Wynnum', 'active', 10),
    ('b0000000-0000-4000-8000-000000000015', d_civil, 'Footpath extension', 'Lakeside Retirement Village', 'Carseldine', 'quoted', 4)
  ) as j (id, division_id, name, client_name, site_suburb, status, age_days);

  -- division_id is filled by trg_10_sync_division_id from the job.
  insert into public.job_financials (job_id, budget, contract_value)
  select f.job_id::uuid, f.budget, f.contract_value
  from (values
    ('b0000000-0000-4000-8000-000000000001', 16500, 24500), -- over budget
    ('b0000000-0000-4000-8000-000000000002', 9500, 13200),
    ('b0000000-0000-4000-8000-000000000003', 12000, 15800), -- over budget
    ('b0000000-0000-4000-8000-000000000004', 6200, 8400),
    ('b0000000-0000-4000-8000-000000000005', 22000, 28500),
    ('b0000000-0000-4000-8000-000000000006', 7800, 11000),
    ('b0000000-0000-4000-8000-000000000007', 18000, 27000), -- over budget
    ('b0000000-0000-4000-8000-000000000008', 16000, 22500),
    ('b0000000-0000-4000-8000-000000000009', 8500, 12400),
    ('b0000000-0000-4000-8000-000000000010', 11000, 14800),
    ('b0000000-0000-4000-8000-000000000011', 9800, 13500),
    ('b0000000-0000-4000-8000-000000000012', 14000, 18600),
    ('b0000000-0000-4000-8000-000000000013', 36500, 46000), -- over budget
    ('b0000000-0000-4000-8000-000000000014', 26000, 33000),
    ('b0000000-0000-4000-8000-000000000015', 12500, 16000)
  ) as f (job_id, budget, contract_value);

  -- Quoted jobs (04, 10, 15) have no materials yet.
  insert into public.materials (id, job_id, supplier, description, amount, purchased_on)
  select m.id::uuid, m.job_id::uuid, m.supplier, m.description, m.amount, current_date - m.days_ago
  from (values
    ('e0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Brisbane Stone Supply', 'Sandstone retaining blocks', 9800, 25),
    ('e0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'GreenEdge Turf', 'Sir Walter turf, 180 m²', 3200, 15),
    ('e0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'Bayside Landscape Supplies', 'Drainage gravel and ag pipe', 2950, 20),
    ('e0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', 'Coastal Nursery', 'Feature plants and shrubs', 2400, 22),
    ('e0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000002', 'Bayside Landscape Supplies', 'Garden mix and mulch', 680, 21),
    ('e0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000003', 'Bayside Landscape Supplies', 'Feature boulders', 4600, 12),
    ('e0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000003', 'Coastal Nursery', 'Screening plants', 5900, 10),
    ('e0000000-0000-4000-8000-000000000008', 'b0000000-0000-4000-8000-000000000003', 'Rainmaster Irrigation', 'Drip irrigation kit', 1450, 9),
    ('e0000000-0000-4000-8000-000000000009', 'b0000000-0000-4000-8000-000000000005', 'Bayside Landscape Supplies', 'Slotted drain and gravel', 7800, 14),
    ('e0000000-0000-4000-8000-000000000010', 'b0000000-0000-4000-8000-000000000005', 'GreenEdge Turf', 'Couch turf, 400 m²', 4100, 11),
    ('e0000000-0000-4000-8000-000000000011', 'b0000000-0000-4000-8000-000000000006', 'Urban Planter Co', 'Powder-coated planter boxes', 3200, 18),
    ('e0000000-0000-4000-8000-000000000012', 'b0000000-0000-4000-8000-000000000006', 'Coastal Nursery', 'Potting mix', 540, 16),
    ('e0000000-0000-4000-8000-000000000013', 'b0000000-0000-4000-8000-000000000007', 'Timberline Hardwoods', 'Spotted gum decking boards', 11600, 16),
    ('e0000000-0000-4000-8000-000000000014', 'b0000000-0000-4000-8000-000000000007', 'Coastline Fixings', 'Stainless screws and joist tape', 1350, 15),
    ('e0000000-0000-4000-8000-000000000015', 'b0000000-0000-4000-8000-000000000007', 'Timberline Hardwoods', 'Treated pine framing', 3900, 16),
    ('e0000000-0000-4000-8000-000000000016', 'b0000000-0000-4000-8000-000000000008', 'Panelcraft Supplies', 'Moisture-resistant board and hardware', 6400, 10),
    ('e0000000-0000-4000-8000-000000000017', 'b0000000-0000-4000-8000-000000000008', 'Stoneworks Benchtops', 'Engineered stone benchtop', 3800, 6),
    ('e0000000-0000-4000-8000-000000000018', 'b0000000-0000-4000-8000-000000000009', 'Panelcraft Supplies', 'Wardrobe carcasses and drawer runners', 3100, 22),
    ('e0000000-0000-4000-8000-000000000019', 'b0000000-0000-4000-8000-000000000011', 'Timberline Hardwoods', 'Hardwood stair treads', 2900, 7),
    ('e0000000-0000-4000-8000-000000000020', 'b0000000-0000-4000-8000-000000000011', 'Coastline Fixings', 'Stainless wire balustrade kit', 2450, 6),
    ('e0000000-0000-4000-8000-000000000021', 'b0000000-0000-4000-8000-000000000012', 'Metro Concrete Co', '32 MPa concrete, 14 m³', 4900, 21),
    ('e0000000-0000-4000-8000-000000000022', 'b0000000-0000-4000-8000-000000000012', 'Southside Quarry', 'Road base', 1300, 22),
    ('e0000000-0000-4000-8000-000000000023', 'b0000000-0000-4000-8000-000000000012', 'Metro Concrete Co', 'Reo mesh and bar chairs', 860, 21),
    ('e0000000-0000-4000-8000-000000000024', 'b0000000-0000-4000-8000-000000000013', 'Roadline Asphalt', 'Asphalt, 120 t', 26500, 11),
    ('e0000000-0000-4000-8000-000000000025', 'b0000000-0000-4000-8000-000000000013', 'Brightline Marking', 'Line marking and signage', 3200, 8),
    ('e0000000-0000-4000-8000-000000000026', 'b0000000-0000-4000-8000-000000000013', 'Pipeline Plastics', 'Drainage pits and grates', 7400, 12),
    ('e0000000-0000-4000-8000-000000000027', 'b0000000-0000-4000-8000-000000000014', 'Southside Quarry', 'Bedding sand', 1800, 5),
    ('e0000000-0000-4000-8000-000000000028', 'b0000000-0000-4000-8000-000000000014', 'Pipeline Plastics', '375 mm stormwater pipe', 6200, 5)
  ) as m (id, job_id, supplier, description, amount, days_ago);

  -- hourly_rate comes from trg_20_set_hourly_rate. Approved staff rows are
  -- reviewed by their division's manager. Each division has one manager, and
  -- nobody may review their own row, so managers' approved rows have no reviewer.
  insert into public.timesheets (
    id, job_id, user_id, work_date, hours, status, reviewed_by, reviewed_at, note
  )
  select t.id::uuid, t.job_id::uuid, t.user_id, current_date - t.days_ago, t.hours,
         t.status::public.timesheet_status, t.reviewed_by,
         case when t.reviewed_by is not null
              then (current_date - t.days_ago + 1) + time '09:00' end,
         t.note
  from (values
    -- Landscaping: lena (staff 45), liam (manager 65)
    ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', u_lena, 18, 8.0, 'approved', u_liam, null::text),
    ('c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', u_lena, 17, 8.0, 'approved', u_liam, null),
    ('c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', u_lena, 16, 7.5, 'approved', u_liam, null),
    ('c0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001', u_liam, 18, 8.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000001', u_liam, 16, 6.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000001', u_liam, 10, 4.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000002', u_lena, 20, 8.0, 'approved', u_liam, null),
    ('c0000000-0000-4000-8000-000000000008', 'b0000000-0000-4000-8000-000000000002', u_lena, 19, 8.0, 'approved', u_liam, null),
    ('c0000000-0000-4000-8000-000000000009', 'b0000000-0000-4000-8000-000000000002', u_liam, 19, 6.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000010', 'b0000000-0000-4000-8000-000000000003', u_lena, 9, 8.0, 'approved', u_liam, null),
    ('c0000000-0000-4000-8000-000000000011', 'b0000000-0000-4000-8000-000000000003', u_liam, 9, 7.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000012', 'b0000000-0000-4000-8000-000000000003', u_lena, 6, 9.0, 'rejected', u_liam,
     'Hours don''t match the site diary. Please check and resubmit.'),
    ('c0000000-0000-4000-8000-000000000013', 'b0000000-0000-4000-8000-000000000003', u_lena, 2, 7.5, 'submitted', null, null),
    ('c0000000-0000-4000-8000-000000000014', 'b0000000-0000-4000-8000-000000000005', u_lena, 12, 8.0, 'approved', u_liam, null),
    ('c0000000-0000-4000-8000-000000000015', 'b0000000-0000-4000-8000-000000000005', u_lena, 11, 8.0, 'approved', u_liam, null),
    ('c0000000-0000-4000-8000-000000000016', 'b0000000-0000-4000-8000-000000000005', u_liam, 11, 8.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000017', 'b0000000-0000-4000-8000-000000000005', u_lena, 1, 8.0, 'submitted', null, null),
    ('c0000000-0000-4000-8000-000000000018', 'b0000000-0000-4000-8000-000000000001', u_liam, 3, 5.0, 'submitted', null, null),
    ('c0000000-0000-4000-8000-000000000019', 'b0000000-0000-4000-8000-000000000006', u_lena, 15, 6.0, 'approved', u_liam, null),
    ('c0000000-0000-4000-8000-000000000020', 'b0000000-0000-4000-8000-000000000006', u_liam, 15, 5.0, 'approved', null, null),
    -- Carpentry: cara (staff 45), cole (manager 65), vic (staff 45)
    ('c0000000-0000-4000-8000-000000000021', 'b0000000-0000-4000-8000-000000000007', u_cara, 14, 8.0, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000022', 'b0000000-0000-4000-8000-000000000007', u_cara, 13, 8.0, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000023', 'b0000000-0000-4000-8000-000000000007', u_cara, 12, 8.0, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000024', 'b0000000-0000-4000-8000-000000000007', u_cole, 14, 8.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000025', 'b0000000-0000-4000-8000-000000000007', u_cole, 13, 6.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000026', 'b0000000-0000-4000-8000-000000000007', u_vic, 12, 8.0, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000027', 'b0000000-0000-4000-8000-000000000008', u_cara, 8, 8.0, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000028', 'b0000000-0000-4000-8000-000000000008', u_cara, 7, 7.5, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000029', 'b0000000-0000-4000-8000-000000000008', u_cole, 7, 6.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000030', 'b0000000-0000-4000-8000-000000000008', u_cara, 1, 8.0, 'submitted', null, null),
    ('c0000000-0000-4000-8000-000000000031', 'b0000000-0000-4000-8000-000000000008', u_vic, 3, 6.0, 'submitted', null, null),
    ('c0000000-0000-4000-8000-000000000032', 'b0000000-0000-4000-8000-000000000009', u_cara, 20, 8.0, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000033', 'b0000000-0000-4000-8000-000000000009', u_cara, 19, 8.0, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000034', 'b0000000-0000-4000-8000-000000000009', u_vic, 19, 7.0, 'approved', u_cole, null),
    ('c0000000-0000-4000-8000-000000000035', 'b0000000-0000-4000-8000-000000000011', u_cole, 5, 7.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000036', 'b0000000-0000-4000-8000-000000000011', u_cara, 4, 8.0, 'approved', u_cole, null),
    -- Civil: vic (manager 65)
    ('c0000000-0000-4000-8000-000000000037', 'b0000000-0000-4000-8000-000000000012', u_vic, 20, 8.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000038', 'b0000000-0000-4000-8000-000000000012', u_vic, 19, 8.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000039', 'b0000000-0000-4000-8000-000000000013', u_vic, 10, 8.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000040', 'b0000000-0000-4000-8000-000000000013', u_vic, 9, 8.0, 'approved', null, null),
    ('c0000000-0000-4000-8000-000000000041', 'b0000000-0000-4000-8000-000000000014', u_vic, 4, 6.0, 'approved', null, null)
  ) as t (id, job_id, user_id, days_ago, hours, status, reviewed_by, note);

  -- 3. The inserts above fired trg_90_write_audit. Clear the log last, so a
  --    fresh demo starts with an empty history.
  truncate public.audit_log restart identity;
end;
$$;

-- create or replace keeps the ACL; restate it anyway.
revoke all on function private.reset_demo_data() from public, anon, authenticated;
grant execute on function private.reset_demo_data() to service_role;
