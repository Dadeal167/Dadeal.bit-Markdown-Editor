begin;

create table if not exists public.markdown_document_shares (
  token uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id text not null check (octet_length(document_id) between 1 and 512),
  title text not null,
  html text not null,
  updated_at timestamptz not null default clock_timestamp(),
  unique (user_id, document_id)
);

alter table public.markdown_document_shares enable row level security;
revoke all on public.markdown_document_shares from public, anon, authenticated;
grant select (token, user_id, document_id, title, updated_at), delete
  on public.markdown_document_shares to authenticated;

drop policy if exists read_own_document_shares on public.markdown_document_shares;
create policy read_own_document_shares on public.markdown_document_shares
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists delete_own_document_shares on public.markdown_document_shares;
create policy delete_own_document_shares on public.markdown_document_shares
  for delete to authenticated using (user_id = (select auth.uid()));

create or replace function public.publish_markdown_share(p_document_id text, p_title text, p_html text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  share_token uuid;
begin
  if owner_id is null then
    raise exception 'Sign in to share a document' using errcode = '42501';
  end if;

  insert into public.markdown_document_shares (user_id, document_id, title, html)
  values (owner_id, p_document_id, p_title, p_html)
  on conflict (user_id, document_id) do update
    set title = excluded.title, html = excluded.html, updated_at = clock_timestamp()
  returning token into share_token;

  return share_token;
end;
$$;

create or replace function public.read_markdown_share(p_token uuid)
returns table (title text, html text)
language sql
stable
security definer
set search_path = ''
as $$
  select shares.title, shares.html
  from public.markdown_document_shares as shares
  where shares.token = p_token;
$$;

revoke execute on function public.publish_markdown_share(text, text, text) from public, anon, authenticated;
grant execute on function public.publish_markdown_share(text, text, text) to authenticated;
revoke execute on function public.read_markdown_share(uuid) from public, anon, authenticated;
grant execute on function public.read_markdown_share(uuid) to anon, authenticated;

commit;
