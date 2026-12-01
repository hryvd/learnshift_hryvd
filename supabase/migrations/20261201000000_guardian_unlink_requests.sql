-- Guardian unlink now needs the guardian's approval.
--  * account_requests gains kind 'unlink' + target_id (the guardian being unlinked).
--  * A student can no longer delete their own guardian_links row (that was a loophole that
--    also skipped the guardian approval needed to delete an account).
--  * Approving an unlink removes the link in the same transaction.

alter table public.account_requests
  add column if not exists target_id uuid references public.profiles (id) on delete cascade;

alter table public.account_requests drop constraint if exists account_requests_kind_check;
alter table public.account_requests add constraint account_requests_kind_check
  check (kind in ('sign_out', 'delete_account', 'unlink'));

alter table public.account_requests drop constraint if exists account_requests_status_check;
alter table public.account_requests add constraint account_requests_status_check
  check (status in ('pending', 'approved', 'declined', 'completed', 'cancelled'));

alter table public.account_requests drop constraint if exists account_requests_target_check;
alter table public.account_requests add constraint account_requests_target_check
  check ((kind = 'unlink') = (target_id is not null));

-- One open unlink request per student and guardian.
create unique index if not exists account_requests_one_pending_unlink
  on public.account_requests (student_id, target_id)
  where kind = 'unlink' and status = 'pending';

drop policy if exists "account requests: read" on public.account_requests;
create policy "account requests: read" on public.account_requests
  for select to authenticated
  using (
    student_id = (select auth.uid())
    or (
      private.is_guardian_of(student_id)
      -- An unlink request is only for the guardian being unlinked.
      and (kind <> 'unlink' or target_id = (select auth.uid()))
    )
  );

drop policy if exists "account requests: student asks" on public.account_requests;
create policy "account requests: student asks" on public.account_requests
  for insert to authenticated
  with check (
    student_id = (select auth.uid())
    and status = 'pending'
    and private.my_role() = 'student'
    and (
      kind <> 'unlink'
      or exists (
        select 1 from public.guardian_links l
        where l.student_id = (select auth.uid()) and l.guardian_id = target_id
      )
    )
  );

grant insert (kind, target_id) on public.account_requests to authenticated;

-- Only the guardian may delete a link directly; students go through an approved request.
drop policy if exists "links: either side unlinks" on public.guardian_links;
drop policy if exists "links: guardian unlinks" on public.guardian_links;
create policy "links: guardian unlinks" on public.guardian_links for delete to authenticated
  using (guardian_id = (select auth.uid()));

create or replace function public.decide_account_request(p_id uuid, p_approve boolean) returns public.account_requests
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  r public.account_requests;
begin
  select * into r from public.account_requests where id = p_id for update;
  if r.id is null or not private.is_guardian_of(r.student_id) then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if r.kind = 'unlink' and r.target_id is distinct from uid then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if r.status <> 'pending' then
    return r;
  end if;
  update public.account_requests
    set status = case when p_approve then 'approved' else 'declined' end,
        decided_at = now(),
        decided_by = uid
    where id = p_id
    returning * into r;
  if p_approve and r.kind = 'unlink' then
    delete from public.guardian_links
      where guardian_id = r.target_id and student_id = r.student_id;
  end if;
  return r;
end $$;

create or replace function public.cancel_account_request(p_id uuid) returns public.account_requests
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  r public.account_requests;
begin
  select * into r from public.account_requests where id = p_id for update;
  if r.id is null or r.student_id <> uid then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if r.status = 'pending' then
    update public.account_requests set status = 'cancelled', decided_at = now()
      where id = p_id
      returning * into r;
  end if;
  return r;
end $$;

revoke execute on function public.decide_account_request(uuid, boolean), public.cancel_account_request(uuid) from public, anon;
grant execute on function public.decide_account_request(uuid, boolean), public.cancel_account_request(uuid) to authenticated;
