begin;

create table if not exists public.markdown_sync_documents (
  user_id uuid not null references auth.users (id) on delete cascade,
  document_id text not null check (octet_length(document_id) between 1 and 512),
  payload jsonb check (payload is null or jsonb_typeof(payload) = 'object'),
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, document_id)
);

alter table public.markdown_sync_documents enable row level security;
revoke all on table public.markdown_sync_documents from public, anon, authenticated;
grant select on table public.markdown_sync_documents to authenticated;

drop policy if exists markdown_sync_documents_read_own on public.markdown_sync_documents;
create policy markdown_sync_documents_read_own on public.markdown_sync_documents
  for select to authenticated
  using (user_id = (select auth.uid()));

-- A null payload records deletion so offline devices can receive it later.
-- Clients must use this function to write a document at the revision they last read.
create or replace function public.write_markdown_sync_document(
  p_user_id uuid,
  p_document_id text,
  p_expected_revision bigint,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_document public.markdown_sync_documents%rowtype;
begin
  if v_user_id is null or v_user_id is distinct from p_user_id then
    raise exception 'The requested account does not match the current session' using errcode = '42501';
  end if;

  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'Expected revision must be nonnegative' using errcode = '22023';
  end if;

  if p_expected_revision = 0 then
    insert into public.markdown_sync_documents as document (user_id, document_id, payload)
    values (v_user_id, p_document_id, p_payload)
    on conflict (user_id, document_id) do nothing
    returning document.* into v_document;
  else
    update public.markdown_sync_documents as document
    set payload = p_payload, revision = document.revision + 1, updated_at = clock_timestamp()
    where document.user_id = v_user_id
      and document.document_id = p_document_id
      and document.revision = p_expected_revision
    returning document.* into v_document;
  end if;

  if not found then
    return null;
  end if;

  return to_jsonb(v_document);
end;
$$;

revoke execute on function public.write_markdown_sync_document(uuid, text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.write_markdown_sync_document(uuid, text, bigint, jsonb) to authenticated;

commit;
