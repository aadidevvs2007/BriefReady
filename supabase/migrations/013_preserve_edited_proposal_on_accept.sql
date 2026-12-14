-- BriefReady Client Feedback Intelligence Fix
-- Migration 013: Preserve Saved Owner Edits & Notes on Proposal Accept/Reject Triage
--
-- Apply AFTER Migrations 001-012.
-- Safe and idempotent on repeated execution.
--
-- Fixes:
--   1. `public.triage_feedback_proposal` previously nulled `owner_edited_title` and
--      `owner_edited_description` whenever `p_status <> 'edited'`, and unconditionally
--      overwrote `owner_confirmation_note` and `linked_decision_id` with defaults.
--   2. When transitioning to `'accepted'`, `'rejected'`, or `'pending'`, preserve all
--      saved owner edits (`owner_edited_title`, `owner_edited_description`),
--      `owner_confirmation_note` (unless a non-empty note is supplied), and
--      `linked_decision_id` (unless a non-empty decision ID is supplied).
--   3. Preserves the exact 7-argument RPC signature `(text, text, text, text, text, text, text)`,
--      `SECURITY DEFINER`, `SET search_path = ''`, least-privilege `authenticated` grant,
--      quote-verification enforcement, and provenance immutability triggers.

begin;

create or replace function public.triage_feedback_proposal(
  p_project_id text,
  p_proposal_id text,
  p_status text,
  p_edited_title text default null,
  p_edited_description text default null,
  p_confirmation_note text default null,
  p_linked_decision_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_project public.projects%rowtype;
  v_prop public.feedback_proposals%rowtype;
  v_clean_edited_title text;
  v_clean_edited_desc text;
  v_clean_note text;
  v_clean_decision_id text;
begin
  if v_uid is null then
    raise exception 'BRIEFREADY_FORBIDDEN: Authentication is required.';
  end if;

  if p_status not in ('pending', 'accepted', 'edited', 'rejected') then
    raise exception 'BRIEFREADY_INVALID_STATE: Unsupported proposal status (%).', p_status;
  end if;

  select *
  into v_project
  from public.projects p
  where p.id = p_project_id
  for update;

  if v_project.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Project was not found.';
  end if;
  if v_project.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this project.';
  end if;

  select *
  into v_prop
  from public.feedback_proposals fp
  where fp.id = p_proposal_id
    and fp.project_id = v_project.id
  for update;

  if v_prop.id is null then
    raise exception 'BRIEFREADY_NOT_FOUND: Feedback proposal was not found.';
  end if;
  if v_prop.owner_id <> v_uid then
    raise exception 'BRIEFREADY_FORBIDDEN: You do not have access to this feedback proposal.';
  end if;

  if not v_prop.quote_verified and p_status in ('accepted', 'edited') then
    raise exception 'BRIEFREADY_INVALID_STATE: Unverified feedback proposals cannot be accepted or edited.';
  end if;

  if p_status = 'edited' then
    v_clean_edited_title := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_edited_title, '')), 300), '');
    if v_clean_edited_title is null then
      raise exception 'BRIEFREADY_INVALID_STATE: Edited proposal status requires a non-empty edited title.';
    end if;

    v_clean_edited_desc := case
      when p_edited_description is null then null
      else pg_catalog.left(p_edited_description, 4000)
    end;
    v_clean_note := case
      when p_confirmation_note is null then v_prop.owner_confirmation_note
      else pg_catalog.left(pg_catalog.btrim(p_confirmation_note), 2000)
    end;
    v_clean_decision_id := case
      when p_linked_decision_id is null then v_prop.linked_decision_id
      else nullif(pg_catalog.left(pg_catalog.btrim(p_linked_decision_id), 120), '')
    end;
  else
    -- Status-only transitions ('accepted', 'rejected', 'pending') must preserve
    -- previously saved owner edits, confirmation notes, and linked decisions.
    v_clean_edited_title := v_prop.owner_edited_title;
    v_clean_edited_desc := v_prop.owner_edited_description;
    v_clean_note := case
      when p_confirmation_note is null or pg_catalog.btrim(p_confirmation_note) = ''
        then v_prop.owner_confirmation_note
      else pg_catalog.left(pg_catalog.btrim(p_confirmation_note), 2000)
    end;
    v_clean_decision_id := case
      when p_linked_decision_id is null or pg_catalog.btrim(p_linked_decision_id) = ''
        then v_prop.linked_decision_id
      else nullif(pg_catalog.left(pg_catalog.btrim(p_linked_decision_id), 120), '')
    end;
  end if;

  update public.feedback_proposals
  set owner_status = p_status,
      owner_edited_title = v_clean_edited_title,
      owner_edited_description = v_clean_edited_desc,
      owner_confirmation_note = v_clean_note,
      linked_decision_id = v_clean_decision_id
  where id = v_prop.id
    and project_id = v_project.id
    and owner_id = v_uid
  returning * into v_prop;

  return pg_catalog.to_jsonb(v_prop);
end;
$$;

revoke all on function public.triage_feedback_proposal(
  text, text, text, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.triage_feedback_proposal(
  text, text, text, text, text, text, text
) to authenticated;

notify pgrst, 'reload schema';

commit;
