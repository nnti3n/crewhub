-- Second layer under RLS: take away write grants the client roles never need.
-- Supabase grants anon and authenticated INSERT/UPDATE/DELETE on every public
-- table by default; until now only RLS (no write policy) refused those writes.
--
-- * audit_log, ai_usage, member_rates: no client role writes them. They are
--   written only by security definer functions owned by postgres
--   (private.write_audit, public.consume_ai_quota, private.reset_demo_data),
--   which run with the owner's rights, so these revokes do not affect them.
-- * anon: signed-out visitors write nothing anywhere.
--
-- authenticated keeps its writes on the other tables (timesheets is written by
-- users, under RLS). service_role is untouched. SELECT grants are untouched.

revoke insert, update, delete on public.audit_log, public.ai_usage, public.member_rates
from anon, authenticated;

revoke insert, update, delete on all tables in schema public from anon;

-- Tables created later by postgres start without anon writes too.
alter default privileges for role postgres in schema public
revoke insert, update, delete on tables from anon;
