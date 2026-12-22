begin;

create table public.dadealbit_zhihu_flows (
  state text primary key check (state ~ '^[a-f0-9]{64}$'),
  proof_hash text not null check (proof_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
create index dadealbit_zhihu_flows_expiry on public.dadealbit_zhihu_flows (expires_at);

create table public.dadealbit_zhihu_accounts (
  uid text primary key check (uid ~ '^[1-9][0-9]{0,18}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  display_name text not null default '',
  access_token text not null,
  expires_at timestamptz not null,
  last_data_read_at timestamptz
);

alter table public.dadealbit_zhihu_flows enable row level security;
alter table public.dadealbit_zhihu_accounts enable row level security;
revoke all on public.dadealbit_zhihu_flows, public.dadealbit_zhihu_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.dadealbit_zhihu_flows, public.dadealbit_zhihu_accounts to service_role;

commit;
