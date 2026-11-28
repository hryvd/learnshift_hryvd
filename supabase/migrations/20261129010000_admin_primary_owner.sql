-- LearnShift Admin: one primary owner.
-- * Two-step verification (aal2) is required only for the primary owner. Invited admins sign in
--   with their password alone (owner's decision, 2026-11-29).
-- * Only the primary owner can remove admins.

alter table ops.staff add column if not exists primary_owner boolean not null default false;
create unique index if not exists staff_one_primary_owner on ops.staff (primary_owner) where primary_owner;

update ops.staff set primary_owner = true
where lower(email) = 'janvermanlapaz@gmail.com' and role = 'owner'
  and not exists (select 1 from ops.staff where primary_owner);

create or replace function ops.require_staff(allowed text[]) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  s ops.staff;
begin
  select * into s from ops.staff where user_id = (select auth.uid()) and status = 'active';
  if not found then
    raise exception 'Not an admin' using errcode = '42501';
  end if;
  if s.primary_owner and coalesce((select auth.jwt()) ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'Two-step verification required' using errcode = '42501';
  end if;
  if not (s.role = any (allowed)) then
    raise exception 'Your admin role cannot see this' using errcode = '42501';
  end if;
  return s.role;
end $$;

create or replace function public.admin_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s ops.staff;
begin
  select * into s from ops.staff where user_id = (select auth.uid()) and status = 'active';
  if not found then return null; end if;
  return jsonb_build_object('user_id', s.user_id, 'email', s.email, 'display_name', s.display_name, 'role', s.role,
                            'primary_owner', s.primary_owner, 'needs_mfa', s.primary_owner,
                            'aal', coalesce((select auth.jwt()) ->> 'aal', 'aal1'));
end $$;

create or replace function public.admin_staff_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'email', s.email, 'display_name', s.display_name,
      'role', s.role, 'status', s.status, 'app_account', s.app_account, 'created_at', s.created_at, 'primary_owner', s.primary_owner,
      'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.status = 'verified'),
      'last_sign_in_at', (select last_sign_in_at from auth.users u where u.id = s.user_id)) order by s.primary_owner desc, s.created_at)
    from ops.staff s), '[]'::jsonb);
end $$;

-- Remove an admin (primary owner only). An app account keeps its LearnShift profile and only
-- loses console access; an admin-only account is deleted entirely (sessions end with it).
create or replace function public.admin_staff_remove(p_user uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me ops.staff;
  t ops.staff;
begin
  perform ops.require_staff(array['owner']);
  select * into me from ops.staff where user_id = (select auth.uid());
  if not me.primary_owner then
    raise exception 'Only the primary owner can remove admins' using errcode = '42501';
  end if;
  select * into t from ops.staff where user_id = p_user;
  if not found then raise exception 'Admin not found' using errcode = 'P0002'; end if;
  if t.primary_owner then raise exception 'The primary owner cannot be removed' using errcode = '22023'; end if;
  update ops.issues set assignee = null where assignee = p_user;
  update ops.issue_notes set author = null where author = p_user;
  delete from ops.staff where user_id = p_user;
  insert into ops.access_audit (actor, actor_email, action, target_type, target_id, detail)
  values (me.user_id, me.email, 'staff.remove', 'staff', p_user::text,
          jsonb_build_object('email', t.email, 'role', t.role, 'app_account', t.app_account));
  if not t.app_account then
    delete from auth.users where id = p_user;
    return 'deleted';
  end if;
  return 'access_removed';
end $$;
revoke execute on function public.admin_staff_remove(uuid) from public, anon;
grant execute on function public.admin_staff_remove(uuid) to authenticated;

-- Test/bootstrap helper: mark the primary owner (service role only).
create or replace function public.ops_set_primary_owner(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  update ops.staff set primary_owner = false where primary_owner and user_id <> p_user;
  update ops.staff set primary_owner = true where user_id = p_user;
$$;
revoke execute on function public.ops_set_primary_owner(uuid) from public, anon, authenticated;
grant execute on function public.ops_set_primary_owner(uuid) to service_role;
