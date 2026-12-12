-- BriefReady Round 3 Improvement 3: Client Review Portal & Persistent Cloud Collaboration
-- Depends on 001_init_profiles_and_projects.sql (public.projects & public.set_updated_at).
-- Safe to run once on your Supabase project via SQL Editor or `supabase db push` AFTER 001.
-- DO NOT run this in development against production without backup; zero service_role keys required.
--
-- Security design:
--   1. Raw 256-bit review bearer tokens are NEVER stored in PostgreSQL; only SHA-256 hex token_hash values are persisted.
--   2. public.client_review_links & public.client_review_responses grant ZERO table privileges to anon or service_role.
--   3. Authenticated owners manage links & mark feedback applied under strict FORCE ROW LEVEL SECURITY.
--   4. Unauthenticated public clients interact ONLY through two narrow SECURITY DEFINER RPC functions that:
--        - Lock search_path = '' and qualify every schema/table/catalog symbol explicitly
--        - Perform zero dynamic SQL
--        - Verify SHA-256 token_hash format, non-revocation, and expiry
--        - Enforce response payload validation and target item membership inside snapshot_payload
--        - Prevent duplicate writes via idempotency key (submission_key)
--        - Return generic REVIEW_UNAVAILABLE payloads on invalid/expired/revoked tokens (anti-enumeration)

grant usage on schema public to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Client review links storing SHA-256 token hashes & allowlisted immutable snapshots
-- ---------------------------------------------------------------------------
create table if not exists public.client_review_links (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  snapshot_version integer not null,
  snapshot_hash text not null,
  snapshot_payload jsonb not null,
  status text not null default 'pending',
  expires_at timestamptz not null,
  revoked_at timestamptz null,
  replaced_by_id text null,
  latest_response_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crl_id_len check (char_length(id) between 4 and 128),
  constraint crl_token_hash_hex check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint crl_snapshot_version_pos check (snapshot_version >= 1),
  constraint crl_snapshot_hash_hex check (snapshot_hash ~ '^[0-9a-f]{64}$'),
  constraint crl_snapshot_is_object check (jsonb_typeof(snapshot_payload) = 'object'),
  constraint crl_status_valid check (
    status in ('pending', 'approved', 'changes_requested', 'commented')
  )
);

create index if not exists idx_client_review_links_project_created
  on public.client_review_links (project_id, created_at desc);

create index if not exists idx_client_review_links_owner_project
  on public.client_review_links (owner_id, project_id);

drop trigger if exists trg_client_review_links_updated_at on public.client_review_links;
create trigger trg_client_review_links_updated_at
  before update on public.client_review_links
  for each row
  execute function public.set_updated_at();

revoke all on table public.client_review_links from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.client_review_links to authenticated;

alter table public.client_review_links enable row level security;
alter table public.client_review_links force row level security;

drop policy if exists "crl_select_own" on public.client_review_links;
create policy "crl_select_own"
  on public.client_review_links
  for select
  to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "crl_insert_own" on public.client_review_links;
create policy "crl_insert_own"
  on public.client_review_links
  for insert
  to authenticated
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1
      from public.projects p
      where p.id = project_id
        and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists "crl_update_own" on public.client_review_links;
create policy "crl_update_own"
  on public.client_review_links
  for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "crl_delete_own" on public.client_review_links;
create policy "crl_delete_own"
  on public.client_review_links
  for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------------------
-- 2. Append-only client review responses preserving response history
-- ---------------------------------------------------------------------------
create table if not exists public.client_review_responses (
  id text primary key,
  review_link_id text not null references public.client_review_links(id) on delete cascade,
  project_id text not null references public.projects(id) on delete cascade,
  snapshot_hash text not null,
  response_type text not null,
  client_display_name text not null default '',
  comment text not null default '',
  target_item_type text not null default 'overall',
  target_item_id text null,
  submission_key text null,
  applied_to_ledger boolean not null default false,
  applied_at timestamptz null,
  created_at timestamptz not null default now(),
  constraint crr_id_len check (char_length(id) between 4 and 128),
  constraint crr_snapshot_hash_hex check (snapshot_hash ~ '^[0-9a-f]{64}$'),
  constraint crr_type_valid check (
    response_type in ('approve_scope', 'request_changes', 'comment')
  ),
  constraint crr_display_name_len check (char_length(client_display_name) <= 100),
  constraint crr_comment_len check (char_length(comment) <= 4000),
  constraint crr_target_type_valid check (
    target_item_type in ('overall', 'requirement', 'deliverable', 'decision')
  ),
  constraint crr_target_id_len check (
    target_item_id is null or char_length(target_item_id) <= 120
  ),
  constraint crr_submission_key_len check (
    submission_key is null or char_length(submission_key) between 4 and 120
  ),
  constraint crr_comment_required check (
    response_type = 'approve_scope' or char_length(btrim(comment)) >= 3
  )
);

create index if not exists idx_client_review_responses_link_created
  on public.client_review_responses (review_link_id, created_at asc);

create unique index if not exists idx_client_review_responses_idempotency
  on public.client_review_responses (review_link_id, submission_key)
  where submission_key is not null;

revoke all on table public.client_review_responses from public, anon, authenticated, service_role;
grant select, update on table public.client_review_responses to authenticated;

alter table public.client_review_responses enable row level security;
alter table public.client_review_responses force row level security;

drop policy if exists "crr_select_own" on public.client_review_responses;
create policy "crr_select_own"
  on public.client_review_responses
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.client_review_links l
      where l.id = review_link_id
        and l.owner_id = (select auth.uid())
    )
  );

drop policy if exists "crr_update_own" on public.client_review_responses;
create policy "crr_update_own"
  on public.client_review_responses
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.client_review_links l
      where l.id = review_link_id
        and l.owner_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.client_review_links l
      where l.id = review_link_id
        and l.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Narrow public capability RPCs (SECURITY DEFINER + search_path = '')
-- ---------------------------------------------------------------------------
create or replace function public.get_public_client_review(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.client_review_links%rowtype;
  v_latest_version integer;
  v_responses jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'code', 'REVIEW_UNAVAILABLE'
    );
  end if;

  select *
  into v_link
  from public.client_review_links
  where token_hash = p_token_hash
  limit 1;

  if not found or v_link.revoked_at is not null or v_link.expires_at <= pg_catalog.now() then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'code', 'REVIEW_UNAVAILABLE'
    );
  end if;

  select p.version
  into v_latest_version
  from public.projects p
  where p.id = v_link.project_id;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', r.id,
        'review_link_id', r.review_link_id,
        'snapshot_hash', r.snapshot_hash,
        'response_type', r.response_type,
        'client_display_name', r.client_display_name,
        'comment', r.comment,
        'target_item_type', r.target_item_type,
        'target_item_id', r.target_item_id,
        'created_at', r.created_at
      )
      order by r.created_at asc
    ),
    '[]'::jsonb
  )
  into v_responses
  from public.client_review_responses r
  where r.review_link_id = v_link.id;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'review_id', v_link.id,
    'status', v_link.status,
    'snapshot_version', v_link.snapshot_version,
    'snapshot_hash', v_link.snapshot_hash,
    'snapshot_is_latest', coalesce(v_latest_version = v_link.snapshot_version, true),
    'expires_at', v_link.expires_at,
    'created_at', v_link.created_at,
    'latest_response_at', v_link.latest_response_at,
    'snapshot_payload', v_link.snapshot_payload,
    'responses', v_responses
  );
end;
$$;

create or replace function public.submit_public_client_review(
  p_token_hash text,
  p_response_type text,
  p_client_display_name text,
  p_comment text,
  p_target_item_type text,
  p_target_item_id text,
  p_submission_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.client_review_links%rowtype;
  v_existing public.client_review_responses%rowtype;
  v_clean_name text;
  v_clean_comment text;
  v_clean_target_type text;
  v_clean_target_id text;
  v_clean_key text;
  v_target_valid boolean := false;
  v_new_id text;
  v_now timestamptz := pg_catalog.now();
  v_next_status text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'REVIEW_UNAVAILABLE');
  end if;

  if p_response_type not in ('approve_scope', 'request_changes', 'comment') then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_RESPONSE_TYPE');
  end if;

  v_clean_name := pg_catalog.left(pg_catalog.btrim(coalesce(p_client_display_name, '')), 100);
  v_clean_comment := pg_catalog.left(pg_catalog.btrim(coalesce(p_comment, '')), 4000);
  v_clean_target_type := coalesce(nullif(pg_catalog.btrim(p_target_item_type), ''), 'overall');
  v_clean_target_id := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_target_item_id, '')), 120), '');
  v_clean_key := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_submission_key, '')), 120), '');

  if v_clean_target_type not in ('overall', 'requirement', 'deliverable', 'decision') then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_TARGET_TYPE');
  end if;

  if p_response_type in ('request_changes', 'comment') and pg_catalog.char_length(v_clean_comment) < 3 then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'COMMENT_REQUIRED');
  end if;

  if v_clean_key is not null and pg_catalog.char_length(v_clean_key) < 4 then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_SUBMISSION_KEY');
  end if;

  select *
  into v_link
  from public.client_review_links
  where token_hash = p_token_hash
  limit 1
  for update;

  if not found or v_link.revoked_at is not null or v_link.expires_at <= v_now then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'REVIEW_UNAVAILABLE');
  end if;

  if v_clean_target_type = 'overall' then
    v_clean_target_id := null;
    v_target_valid := true;
  elsif v_clean_target_id is not null then
    if v_clean_target_type = 'requirement' then
      select exists (
        select 1
        from pg_catalog.jsonb_array_elements(coalesce(v_link.snapshot_payload -> 'requirements', '[]'::jsonb)) elem
        where elem ->> 'id' = v_clean_target_id
      ) into v_target_valid;
    elsif v_clean_target_type = 'deliverable' then
      select exists (
        select 1
        from pg_catalog.jsonb_array_elements(coalesce(v_link.snapshot_payload -> 'deliverables', '[]'::jsonb)) elem
        where elem ->> 'id' = v_clean_target_id
      ) into v_target_valid;
    elsif v_clean_target_type = 'decision' then
      select exists (
        select 1
        from pg_catalog.jsonb_array_elements(coalesce(v_link.snapshot_payload -> 'decisions_for_review', '[]'::jsonb)) elem
        where elem ->> 'id' = v_clean_target_id
      ) into v_target_valid;
    end if;
  end if;

  if not v_target_valid then
    return pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_TARGET_ITEM');
  end if;

  if v_clean_key is not null then
    select *
    into v_existing
    from public.client_review_responses
    where review_link_id = v_link.id
      and submission_key = v_clean_key
    limit 1;

    if found then
      if (
        v_existing.response_type <> p_response_type
        or v_existing.client_display_name <> v_clean_name
        or v_existing.comment <> v_clean_comment
        or v_existing.target_item_type <> v_clean_target_type
        or coalesce(v_existing.target_item_id, '') <> coalesce(v_clean_target_id, '')
      ) then
        return pg_catalog.jsonb_build_object(
          'ok', false,
          'code', 'IDEMPOTENCY_KEY_MISMATCH'
        );
      end if;

      return pg_catalog.jsonb_build_object(
        'ok', true,
        'duplicate', true,
        'review_status', v_link.status,
        'response', pg_catalog.jsonb_build_object(
          'id', v_existing.id,
          'review_link_id', v_existing.review_link_id,
          'snapshot_hash', v_existing.snapshot_hash,
          'response_type', v_existing.response_type,
          'client_display_name', v_existing.client_display_name,
          'comment', v_existing.comment,
          'target_item_type', v_existing.target_item_type,
          'target_item_id', v_existing.target_item_id,
          'created_at', v_existing.created_at
        )
      );
    end if;
  end if;

  v_new_id := 'resp_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');

  insert into public.client_review_responses (
    id,
    review_link_id,
    project_id,
    snapshot_hash,
    response_type,
    client_display_name,
    comment,
    target_item_type,
    target_item_id,
    submission_key,
    applied_to_ledger,
    created_at
  ) values (
    v_new_id,
    v_link.id,
    v_link.project_id,
    v_link.snapshot_hash,
    p_response_type,
    v_clean_name,
    v_clean_comment,
    v_clean_target_type,
    v_clean_target_id,
    v_clean_key,
    false,
    v_now
  );

  v_next_status := case
    when p_response_type = 'approve_scope' then 'approved'
    when p_response_type = 'request_changes' then 'changes_requested'
    when v_link.status = 'pending' then 'commented'
    else v_link.status
  end;

  update public.client_review_links
  set
    status = v_next_status,
    latest_response_at = v_now
  where id = v_link.id;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'review_status', v_next_status,
    'response', pg_catalog.jsonb_build_object(
      'id', v_new_id,
      'review_link_id', v_link.id,
      'snapshot_hash', v_link.snapshot_hash,
      'response_type', p_response_type,
      'client_display_name', v_clean_name,
      'comment', v_clean_comment,
      'target_item_type', v_clean_target_type,
      'target_item_id', v_clean_target_id,
      'created_at', v_now
    )
  );
end;
$$;

revoke all on function public.get_public_client_review(text) from public, anon, authenticated, service_role;
revoke all on function public.submit_public_client_review(text, text, text, text, text, text, text) from public, anon, authenticated, service_role;

grant execute on function public.get_public_client_review(text) to anon, authenticated;
grant execute on function public.submit_public_client_review(text, text, text, text, text, text, text) to anon, authenticated;
