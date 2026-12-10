create table if not exists public.loka_orders (
  id text primary key,
  checkout_token uuid unique not null,
  status text not null check (status in ('creating', 'pending_qris', 'awaiting_qris_manual', 'awaiting_cash', 'paid_qris', 'paid_qris_manual', 'paid_cash', 'double_paid', 'payment_error', 'expired')),
  payment_method text check (payment_method in ('qris', 'cash', 'cash+qris')),
  amount integer not null check (amount > 0),
  lines jsonb not null,
  provider_transaction_id text unique,
  qr_url text,
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  paid_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists loka_orders_created_at_idx on public.loka_orders (created_at desc);
create index if not exists loka_orders_status_idx on public.loka_orders (status, created_at desc);

alter table public.loka_orders enable row level security;
-- Deliberately no anon/authenticated policies. Only the Edge Function's secret
-- server key may access orders; the customer and POS use guarded endpoints.
revoke all on public.loka_orders from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('loka-qris', 'loka-qris', false, 1000000, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
