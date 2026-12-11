alter table public.loka_orders
  add column if not exists customer_name text,
  add column if not exists table_number text;
