create table if not exists public.loka_products (
  id text primary key check (id ~ '^custom-[0-9a-f-]{36}$'),
  section text not null check (section in ('signature','coffee','noncoffee','tea','fresh','special')),
  name text not null check (length(name) between 2 and 60),
  variants jsonb not null,
  image_path text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists loka_products_active_created_idx on public.loka_products (active, created_at);
alter table public.loka_products enable row level security;
revoke all on public.loka_products from anon, authenticated;
grant select, insert on public.loka_products to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('loka-products', 'loka-products', true, 2000000, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
