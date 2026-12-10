-- The function uses a secret server key, but custom tables still need SQL grants.
-- RLS remains closed to anon and authenticated clients.
grant select, insert, update on public.loka_orders to service_role;
