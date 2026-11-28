-- LearnShift Admin (teampaty) operations data.
--
-- Everything lives in the `ops` schema, which is NOT exposed through the Data API.
-- The admin console reaches it only through the `admin_*` functions below. Each one
-- checks that the caller is an active staff member, signed in with a second factor
-- (aal2), and has the role the data needs. Nothing here writes to LearnShift app
-- tables; the only app object touched is a one-line guard in handle_new_user so a
-- brand-new staff-only account never gets a student profile.
--
-- Privacy walls stay as they are: no function returns chat bodies, quiz answers or
-- grades, per-student screen time, or tutor text. Usage is counted, never shown.

create schema if not exists ops;
revoke all on schema ops from public, anon, authenticated;
grant usage on schema ops to service_role;

-- ── Staff and access audit ────────────────────────────────────────────────

create table ops.staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text not null check (char_length(display_name) between 1 and 80),
  role text not null check (role in ('owner', 'operator', 'analyst')),
  status text not null default 'active' check (status in ('active', 'disabled')),
  app_account boolean not null default false, -- also a LearnShift app user
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index staff_email_idx on ops.staff (lower(email));

create table ops.access_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_email text,
  action text not null,
  target_type text,
  target_id text,
  detail jsonb not null default '{}'::jsonb
);
create index access_audit_at_idx on ops.access_audit (at desc);

-- Accounts kept out of production metrics (test accounts, staff, demo devices).
create table ops.excluded_users (
  user_id uuid primary key,
  reason text not null check (reason in ('test', 'staff', 'demo', 'internal')),
  note text check (char_length(note) <= 200),
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ── Logs, sign-ins and client events ─────────────────────────────────────

-- Sanitized warning/error events copied from Supabase logs (kept 90 days).
create table ops.log_events (
  id bigint generated always as identity primary key,
  external_id text not null,
  ts timestamptz not null,
  source text not null,          -- edge_logs, auth_logs, postgres_logs, function_logs, ...
  severity text not null check (severity in ('debug', 'info', 'warning', 'error', 'critical')),
  env text not null default 'production',
  app text not null default 'unknown', -- android, ios, web, teacher-web, student-web, server, script, unknown
  status int,
  method text,
  path text,
  message text not null,
  fingerprint text,
  user_id uuid,
  request_id text,
  attrs jsonb not null default '{}'::jsonb,
  ingested_at timestamptz not null default now(),
  unique (source, external_id)
);
create index log_events_ts_idx on ops.log_events (ts desc);
create index log_events_source_ts_idx on ops.log_events (source, ts desc);
create index log_events_fp_idx on ops.log_events (fingerprint, ts desc);

-- Hourly request counts for everything (normal traffic is not stored row by row).
create table ops.log_hourly (
  hour timestamptz not null,
  source text not null,
  app text not null,
  status_class text not null, -- 2xx, 3xx, 4xx, 5xx, log
  env text not null default 'production',
  n int not null default 0,
  primary key (hour, source, app, status_class, env)
);

-- Sign-in history (success and failure) from Auth logs.
create table ops.auth_events (
  id bigint generated always as identity primary key,
  external_id text not null unique,
  ts timestamptz not null,
  user_id uuid,
  action text not null,           -- login, logout, user_signedup, token_revoked, ...
  outcome text not null check (outcome in ('success', 'failure')),
  error_code text,
  grant_type text,
  app text not null default 'unknown',
  ip_masked text,                 -- a.b.c.0 / first 3 IPv6 groups
  env text not null default 'production'
);
create index auth_events_user_idx on ops.auth_events (user_id, ts desc);
create index auth_events_ts_idx on ops.auth_events (ts desc);

-- Errors and session starts reported by the apps (client-report function).
create table ops.client_events (
  id bigint generated always as identity primary key,
  ts timestamptz not null,
  received_at timestamptz not null default now(),
  kind text not null check (kind in ('error', 'session_start')),
  user_id uuid,
  app text not null check (app in ('mobile', 'student-web', 'teacher-web', 'unknown')),
  shell text not null check (shell in ('native', 'installed', 'browser', 'unknown')),
  platform text not null check (platform in ('android', 'ios', 'web', 'windows', 'other')),
  version text check (char_length(version) <= 40),
  env text not null default 'production',
  route text check (char_length(route) <= 200),
  message text check (char_length(message) <= 500),
  stack text check (char_length(stack) <= 4000),
  fingerprint text,
  severity text not null default 'error' check (severity in ('info', 'warning', 'error', 'critical'))
);
create index client_events_ts_idx on ops.client_events (ts desc);
create index client_events_user_idx on ops.client_events (user_id, ts desc);
create index client_events_kind_idx on ops.client_events (kind, ts desc);

-- ── Issue inbox ──────────────────────────────────────────────────────────

create table ops.issues (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  title text not null,
  category text not null,
  source text not null,
  app text not null default 'unknown',
  feature text,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved', 'muted')),
  occurrences int not null default 0,
  users_affected int not null default 0,
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  env text not null default 'production',
  evidence jsonb not null default '[]'::jsonb, -- up to 5 newest sanitized samples
  next_step text not null,
  hypothesis text,
  assignee uuid references ops.staff (user_id) on delete set null,
  muted_until timestamptz,
  resolved_at timestamptz,
  reopened_count int not null default 0,
  updated_at timestamptz not null default now()
);
create index issues_rank_idx on ops.issues (status, severity, last_seen desc);

create table ops.issue_users (
  issue_id uuid not null references ops.issues (id) on delete cascade,
  user_id uuid not null,
  primary key (issue_id, user_id)
);

create table ops.issue_notes (
  id bigint generated always as identity primary key,
  issue_id uuid not null references ops.issues (id) on delete cascade,
  author uuid references ops.staff (user_id) on delete set null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

-- Ingestion cursors and health, one row per log source.
create table ops.ingest_state (
  source text primary key,
  cursor_ts timestamptz,
  last_run_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  rows_last_run int not null default 0
);

-- Alert queue for new or regressed high/critical issues (sent by ops-ingest).
create table ops.alerts (
  id bigint generated always as identity primary key,
  issue_id uuid not null references ops.issues (id) on delete cascade,
  reason text not null check (reason in ('new', 'regressed', 'spike')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  seen_at timestamptz
);

alter table ops.staff enable row level security;
alter table ops.access_audit enable row level security;
alter table ops.excluded_users enable row level security;
alter table ops.log_events enable row level security;
alter table ops.log_hourly enable row level security;
alter table ops.auth_events enable row level security;
alter table ops.client_events enable row level security;
alter table ops.issues enable row level security;
alter table ops.issue_users enable row level security;
alter table ops.issue_notes enable row level security;
alter table ops.ingest_state enable row level security;
alter table ops.alerts enable row level security;
-- No policies: only service_role (ingest) and the definer functions below reach these.
grant all on all tables in schema ops to service_role;
grant usage, select on all sequences in schema ops to service_role;

-- ── Guard: staff-only accounts never get an app profile ──────────────────
-- admin-invite (service role) reserves the email for 10 minutes right before it
-- creates the account. Auth inserts the user before it writes app_metadata, so the
-- reservation (not metadata) is what the trigger checks. App users cannot write it.
create table ops.staff_reservations (
  email text primary key,
  expires_at timestamptz not null default now() + interval '10 minutes'
);
alter table ops.staff_reservations enable row level security;
grant all on ops.staff_reservations to service_role;

create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r text := coalesce(new.raw_user_meta_data ->> 'role', 'student');
  n text := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1)), 60);
  l text := coalesce(new.raw_user_meta_data ->> 'lang', 'en');
  grade_text text := new.raw_user_meta_data ->> 'grade';
  g smallint;
begin
  if exists (select 1 from ops.staff_reservations r where r.email = lower(new.email) and r.expires_at > now()) then
    delete from ops.staff_reservations where email = lower(new.email);
    return new;
  end if;
  if r not in ('student', 'guardian', 'teacher') then r := 'student'; end if;
  if l not in ('en', 'fil') then l := 'en'; end if;
  if grade_text ~ '^(0?[1-9]|1[0-2])$' then g := grade_text::smallint; end if;
  insert into public.profiles (id, role, display_name, grade, lang) values (new.id, r, n, g, l);
  if r = 'student' then
    insert into public.student_settings (student_id) values (new.id);
    insert into public.progress (student_id) values (new.id);
  end if;
  return new;
end $$;

-- ── Helpers ──────────────────────────────────────────────────────────────

create or replace function ops.staff_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from ops.staff where user_id = (select auth.uid()) and status = 'active'
$$;

-- Raises unless the caller is active staff, at aal2, with one of the allowed roles.
create or replace function ops.require_staff(allowed text[]) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  r text := ops.staff_role();
begin
  if r is null then
    raise exception 'Not an admin' using errcode = '42501';
  end if;
  if coalesce((select auth.jwt()) ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'Two-step verification required' using errcode = '42501';
  end if;
  if not (r = any (allowed)) then
    raise exception 'Your admin role cannot see this' using errcode = '42501';
  end if;
  return r;
end $$;

create or replace function ops.audit(p_action text, p_type text, p_id text, p_detail jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into ops.access_audit (actor, actor_email, action, target_type, target_id, detail)
  values ((select auth.uid()), (select email from ops.staff where user_id = (select auth.uid())), p_action, p_type, p_id, p_detail)
$$;

-- Users counted in production metrics: not test, not staff, not excluded.
create or replace function ops.is_counted(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from ops.excluded_users e where e.user_id = uid)
     and not exists (select 1 from ops.staff s where s.user_id = uid)
     and not exists (select 1 from auth.users u where u.id = uid and lower(u.email) like '%@learnshift-test.com')
$$;

create or replace function ops.mask_name(n text) returns text
language sql immutable set search_path = '' as $$
  select case when n is null or n = '' then '' else left(n, 1) || repeat('•', greatest(char_length(n) - 1, 2)) end
$$;

create or replace function ops.mask_email(e text) returns text
language sql immutable set search_path = '' as $$
  select case when e is null or position('@' in e) = 0 then null
    else left(e, 1) || '•••@' || split_part(e, '@', 2) end
$$;

-- ── Issue grouping (called by ingest and client-report with service_role) ─

create or replace function ops.record_issue(
  p_fingerprint text, p_title text, p_category text, p_source text, p_app text, p_feature text,
  p_severity text, p_ts timestamptz, p_env text, p_sample jsonb, p_next_step text, p_hypothesis text,
  p_user uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  iss ops.issues;
  was_status text;
  rank_new int := array_position(array['low','medium','high','critical'], p_severity);
begin
  select * into iss from ops.issues where fingerprint = p_fingerprint for update;
  if not found then
    insert into ops.issues (fingerprint, title, category, source, app, feature, severity, occurrences,
                            first_seen, last_seen, env, evidence, next_step, hypothesis)
    values (p_fingerprint, left(p_title, 200), p_category, p_source, coalesce(p_app, 'unknown'), p_feature,
            p_severity, 1, p_ts, p_ts, coalesce(p_env, 'production'), jsonb_build_array(p_sample), p_next_step, p_hypothesis)
    returning * into iss;
    if p_severity in ('high', 'critical') then
      insert into ops.alerts (issue_id, reason) values (iss.id, 'new');
    end if;
  else
    was_status := iss.status;
    update ops.issues set
      occurrences = occurrences + 1,
      first_seen = least(first_seen, p_ts),
      last_seen = greatest(last_seen, p_ts),
      severity = case when rank_new > array_position(array['low','medium','high','critical'], severity) then p_severity else severity end,
      evidence = (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
                    select x from jsonb_array_elements(jsonb_build_array(p_sample) || evidence) x limit 5) s),
      status = case
                 when status = 'resolved' and p_ts > coalesce(resolved_at, '-infinity') then 'open'
                 when status = 'muted' and muted_until is not null and muted_until < now() then 'open'
                 else status end,
      reopened_count = reopened_count + case when status = 'resolved' and p_ts > coalesce(resolved_at, '-infinity') then 1 else 0 end,
      updated_at = now()
    where id = iss.id
    returning * into iss;
    if was_status = 'resolved' and iss.status = 'open' then
      insert into ops.alerts (issue_id, reason) values (iss.id, 'regressed');
    end if;
  end if;
  if p_user is not null then
    insert into ops.issue_users (issue_id, user_id) values (iss.id, p_user) on conflict do nothing;
    if found then
      update ops.issues set users_affected = (select count(*) from ops.issue_users where issue_id = iss.id) where id = iss.id;
    end if;
  end if;
  return iss.id;
end $$;
revoke execute on function ops.record_issue(text, text, text, text, text, text, text, timestamptz, text, jsonb, text, text, uuid) from public;
grant execute on function ops.record_issue(text, text, text, text, text, text, text, timestamptz, text, jsonb, text, text, uuid) to service_role;

-- Client report rate limit (per user or per hashed IP), 60 events / 10 min.
create table ops.client_rate (
  key text not null,
  at timestamptz not null default now()
);
create index client_rate_idx on ops.client_rate (key, at);
alter table ops.client_rate enable row level security;
grant all on ops.client_rate to service_role;

create or replace function ops.client_rate_take(p_key text, p_max int default 60, p_window_s int default 600) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from ops.client_rate where key = p_key and at > now() - make_interval(secs => p_window_s)) >= p_max then
    return false;
  end if;
  insert into ops.client_rate (key) values (p_key);
  return true;
end $$;
revoke execute on function ops.client_rate_take(text, int, int) from public;
grant execute on function ops.client_rate_take(text, int, int) to service_role;

-- ── Admin API (called by the console with the admin's own JWT) ──────────

-- Who am I? Works at aal1 so the console can route to two-step setup.
create or replace function public.admin_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s ops.staff;
begin
  select * into s from ops.staff where user_id = (select auth.uid()) and status = 'active';
  if not found then return null; end if;
  return jsonb_build_object('user_id', s.user_id, 'email', s.email, 'display_name', s.display_name, 'role', s.role,
                            'aal', coalesce((select auth.jwt()) ->> 'aal', 'aal1'));
end $$;

-- Freshness of every feed, for stale/partial banners.
create or replace function public.admin_feed_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  return jsonb_build_object(
    'now', now(),
    'sources', coalesce((select jsonb_agg(to_jsonb(i) order by i.source) from ops.ingest_state i), '[]'::jsonb),
    'client_events_last', (select max(received_at) from ops.client_events),
    'client_events_first', (select min(received_at) from ops.client_events)
  );
end $$;

-- Overview numbers. Dates are UTC days; the console shows them in local time.
create or replace function public.admin_overview(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb;
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  if p_to < p_from or p_to - p_from > 370 then
    raise exception 'Choose a range of one year or less' using errcode = '22023';
  end if;
  with counted as (
    select p.id, p.role, p.created_at from public.profiles p where ops.is_counted(p.id)
  ),
  activity as (
    select student_id uid, created_at at from public.attempts
    union all select student_id, created_at from public.tutor_answers
    union all select sender_id, created_at from public.messages
    union all select teacher_id, created_at from public.class_modules
    union all select teacher_id, updated_at from public.quiz_drafts
    union all select teacher_id, created_at from public.module_sources
    union all select teacher_id, created_at from public.classes
    union all select reviewed_by, reviewed_at from public.tutor_answers where reviewed_by is not null
    union all select student_id, created_at from public.reward_events
    union all select requester_id, created_at from public.friendships
    union all select sender_id, created_at from public.sagwan_nudges
    union all select student_id, created_at from public.time_requests
    union all select decided_by, decided_at from public.time_requests where decided_by is not null
    union all select user_id, ts from ops.client_events where kind = 'session_start' and user_id is not null
    union all select user_id, ts from ops.auth_events where action = 'login' and outcome = 'success' and user_id is not null
  ),
  act as (
    select a.uid, (a.at at time zone 'utc')::date d from activity a
    join counted c on c.id = a.uid
    where a.at >= p_from and a.at < p_to + 1
  ),
  days as (select generate_series(p_from, p_to, interval '1 day')::date d)
  select jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to),
    'generated_at', now(),
    'totals', jsonb_build_object(
      'accounts', (select count(*) from counted),
      'students', (select count(*) from counted where role = 'student'),
      'guardians', (select count(*) from counted where role = 'guardian'),
      'teachers', (select count(*) from counted where role = 'teacher'),
      'excluded', (select count(*) from public.profiles p where not ops.is_counted(p.id)),
      'new_in_range', (select count(*) from counted where created_at >= p_from and created_at < p_to + 1),
      'active_in_range', (select count(distinct uid) from act),
      'active_7d', (select count(distinct a.uid) from activity a join counted c on c.id = a.uid where a.at > now() - interval '7 days'),
      'active_1d', (select count(distinct a.uid) from activity a join counted c on c.id = a.uid where a.at > now() - interval '1 day')
    ),
    'daily', (select jsonb_agg(jsonb_build_object(
        'day', d.d,
        'signups', (select count(*) from counted c where (c.created_at at time zone 'utc')::date = d.d),
        'active', (select count(distinct uid) from act where act.d = d.d),
        'active_students', (select count(distinct act.uid) from act join counted c on c.id = act.uid where act.d = d.d and c.role = 'student'),
        'active_teachers', (select count(distinct act.uid) from act join counted c on c.id = act.uid where act.d = d.d and c.role = 'teacher'),
        'active_guardians', (select count(distinct act.uid) from act join counted c on c.id = act.uid where act.d = d.d and c.role = 'guardian')
      ) order by d.d) from days d),
    'open_issues', (select jsonb_build_object(
        'critical', count(*) filter (where severity = 'critical'),
        'high', count(*) filter (where severity = 'high'),
        'medium', count(*) filter (where severity = 'medium'),
        'low', count(*) filter (where severity = 'low'))
      from ops.issues where status in ('open', 'acknowledged'))
  ) into r;
  return r;
end $$;

-- Feature usage counts per day (actions, and distinct users doing them).
create or replace function public.admin_feature_usage(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  if p_to < p_from or p_to - p_from > 370 then
    raise exception 'Choose a range of one year or less' using errcode = '22023';
  end if;
  with ev as (
    select 'Practice questions' feature, 'student' audience, student_id uid, created_at at from public.attempts
    union all select 'AI tutor explanations', 'student', student_id, created_at from public.tutor_answers
    union all select 'Barkada chat messages', 'student', sender_id, created_at from public.messages
    union all select 'Sagwan cheers', 'student', sender_id, created_at from public.sagwan_nudges
    union all select 'Friend requests', 'student', requester_id, created_at from public.friendships
    union all select 'Rewards claimed', 'student', student_id, created_at from public.reward_events
    union all select 'Extra-time requests', 'student', student_id, created_at from public.time_requests
    union all select 'Learning-break nudges', 'student', student_id, at from public.nudge_events
    union all select 'Guardian decisions', 'guardian', decided_by, decided_at from public.time_requests where decided_by is not null
    union all select 'Classes created', 'teacher', teacher_id, created_at from public.classes
    union all select 'Lesson files uploaded', 'teacher', teacher_id, created_at from public.module_sources
    union all select 'Quizzes published', 'teacher', teacher_id, assigned_at from public.class_modules where assigned_at is not null
    union all select 'Tutor reviews', 'teacher', reviewed_by, reviewed_at from public.tutor_answers where reviewed_by is not null
  ),
  f as (
    select feature, audience, uid, (at at time zone 'utc')::date d from ev
    where at >= p_from and at < p_to + 1 and uid is not null and ops.is_counted(uid)
  )
  select jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to),
    'generated_at', now(),
    'features', coalesce((select jsonb_agg(x order by x->>'audience', (x->>'actions')::int desc) from (
        select jsonb_build_object('feature', feature, 'audience', audience, 'actions', count(*), 'users', count(distinct uid),
          'daily', (select jsonb_agg(jsonb_build_object('day', d2, 'n', n) order by d2)
                    from (select d d2, count(*) n from f f2 where f2.feature = f.feature group by d) z)) x
        from f group by feature, audience) y), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- Requests by app over time from hourly log counts (attribution source of truth).
create or replace function public.admin_app_split(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  return jsonb_build_object(
    'generated_at', now(),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'app', app, 'n', n) order by d, app) from (
        select (hour at time zone 'utc')::date d, app, sum(n)::int n from ops.log_hourly
        where source = 'edge_logs' and hour >= p_from and hour < p_to + 1 and app not in ('server', 'script')
        group by 1, 2) z), '[]'::jsonb),
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'app', app, 'shell', shell, 'users', u) order by d) from (
        select (ts at time zone 'utc')::date d, app, shell, count(distinct user_id)::int u from ops.client_events
        where kind = 'session_start' and ts >= p_from and ts < p_to + 1 and (user_id is null or ops.is_counted(user_id))
        group by 1, 2, 3) z), '[]'::jsonb),
    'hourly_first', (select min(hour) from ops.log_hourly where source = 'edge_logs'),
    'sessions_first', (select min(ts) from ops.client_events where kind = 'session_start')
  );
end $$;

-- User directory. Names masked for operators until revealed; analysts have no access.
create or replace function public.admin_users(p_search text default null, p_role text default null,
  p_status text default null, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$ -- volatile: writes the search to the audit
declare
  me text := ops.require_staff(array['owner','operator']);
  q text := nullif(trim(coalesce(p_search, '')), '');
  r jsonb;
begin
  if p_limit > 100 then p_limit := 100; end if;
  with base as (
    select p.id, p.role, p.display_name, p.created_at, u.email, u.last_sign_in_at, u.banned_until, u.deleted_at,
      (select count(*) from public.account_requests a where a.student_id = p.id and a.kind = 'delete_account' and a.status in ('pending','approved')) > 0 as deletion_pending,
      ops.is_counted(p.id) counted,
      (select reason from ops.excluded_users e where e.user_id = p.id) excluded_reason
    from public.profiles p join auth.users u on u.id = p.id
    where (p_role is null or p.role = p_role)
      and (q is null
        or p.display_name ilike '%' || q || '%'
        or (me = 'owner' and u.email ilike '%' || q || '%')
        or p.id::text = q)
  ),
  st as (
    select b.*, case
      when b.deleted_at is not null then 'deleted'
      when b.banned_until is not null and b.banned_until > now() then 'suspended'
      when b.deletion_pending then 'deletion requested'
      when b.excluded_reason is not null then 'excluded (' || b.excluded_reason || ')'
      when lower(b.email) like '%@learnshift-test.com' then 'test account'
      else 'active' end status
    from base b
  )
  select jsonb_build_object(
    'total', (select count(*) from st where p_status is null or status = p_status),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'role', role,
        'name', case when me = 'owner' then display_name else ops.mask_name(display_name) end,
        'email', ops.mask_email(email),
        'status', status, 'counted', counted, 'created_at', created_at, 'last_sign_in_at', last_sign_in_at
      ) order by created_at desc) from (
        select * from st where p_status is null or status = p_status
        order by created_at desc limit p_limit offset p_offset) z), '[]'::jsonb)
  ) into r;
  if q is not null then
    perform ops.audit('users.search', 'directory', null, jsonb_build_object('query_length', char_length(q), 'role', p_role));
  end if;
  return r;
end $$;

-- Account detail. Only approved operational fields + counts; never content.
create or replace function public.admin_user_detail(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me text := ops.require_staff(array['owner','operator']);
  p public.profiles;
  u auth.users;
  r jsonb;
begin
  select * into p from public.profiles where id = p_id;
  if not found then raise exception 'Account not found' using errcode = 'P0002'; end if;
  select * into u from auth.users where id = p_id;
  perform ops.audit('user.view', 'user', p_id::text, '{}'::jsonb);
  r := jsonb_build_object(
    'id', p.id, 'role', p.role,
    'name', case when me = 'owner' then p.display_name else ops.mask_name(p.display_name) end,
    'email', ops.mask_email(u.email),
    'grade', case when p.role = 'student' then p.grade end,
    'lang', p.lang,
    'created_at', p.created_at,
    'last_sign_in_at', u.last_sign_in_at,
    'email_confirmed', u.email_confirmed_at is not null,
    'counted', ops.is_counted(p.id),
    'excluded_reason', (select reason from ops.excluded_users where user_id = p.id),
    'status', case
      when u.banned_until is not null and u.banned_until > now() then 'suspended'
      when exists (select 1 from public.account_requests a where a.student_id = p.id and a.kind = 'delete_account' and a.status in ('pending','approved')) then 'deletion requested'
      when lower(u.email) like '%@learnshift-test.com' then 'test account'
      else 'active' end,
    'links', jsonb_build_object(
      'guardians', (select count(*) from public.guardian_links where student_id = p.id),
      'students_linked', (select count(*) from public.guardian_links where guardian_id = p.id),
      'classes_joined', (select count(*) from public.class_members where student_id = p.id),
      'classes_taught', (select count(*) from public.classes where teacher_id = p.id)
    ),
    'usage_30d', jsonb_build_object(
      'practice_questions', (select count(*) from public.attempts where student_id = p.id and created_at > now() - interval '30 days'),
      'tutor_explanations', (select count(*) from public.tutor_answers where student_id = p.id and created_at > now() - interval '30 days'),
      'chat_messages_sent', (select count(*) from public.messages where sender_id = p.id and created_at > now() - interval '30 days'),
      'lesson_uploads', (select count(*) from public.module_sources where teacher_id = p.id and created_at > now() - interval '30 days'),
      'quizzes_published', (select count(*) from public.class_modules where teacher_id = p.id and assigned_at > now() - interval '30 days'),
      'tutor_reviews', (select count(*) from public.tutor_answers where reviewed_by = p.id and reviewed_at > now() - interval '30 days')
    ),
    'sign_ins', coalesce((select jsonb_agg(jsonb_build_object('ts', ts, 'action', action, 'outcome', outcome,
        'error_code', error_code, 'app', app, 'ip', case when me = 'owner' then ip_masked else null end) order by ts desc)
      from (select * from ops.auth_events where user_id = p.id order by ts desc limit 50) s), '[]'::jsonb),
    'sign_in_history_from', (select min(ts) from ops.auth_events),
    'client_errors_30d', (select count(*) from ops.client_events where user_id = p.id and kind = 'error' and ts > now() - interval '30 days'),
    'issues', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'severity', i.severity, 'status', i.status, 'last_seen', i.last_seen) order by i.last_seen desc)
      from ops.issue_users iu join ops.issues i on i.id = iu.issue_id where iu.user_id = p.id), '[]'::jsonb)
  );
  return r;
end $$;

-- Reveal the full email for one account (owner only, always audited).
create or replace function public.admin_reveal_email(p_id uuid, p_reason text) returns text
language plpgsql security definer set search_path = '' as $$
declare e text;
begin
  perform ops.require_staff(array['owner']);
  if char_length(coalesce(trim(p_reason), '')) < 4 then
    raise exception 'Give a short reason for revealing this email' using errcode = '22023';
  end if;
  select email into e from auth.users where id = p_id;
  perform ops.audit('user.reveal_email', 'user', p_id::text, jsonb_build_object('reason', left(trim(p_reason), 200)));
  return e;
end $$;

-- Reveal a masked display name (owner or operator, audited).
create or replace function public.admin_reveal_name(p_id uuid, p_reason text) returns text
language plpgsql security definer set search_path = '' as $$
declare n text;
begin
  perform ops.require_staff(array['owner','operator']);
  if char_length(coalesce(trim(p_reason), '')) < 4 then
    raise exception 'Give a short reason for revealing this name' using errcode = '22023';
  end if;
  select display_name into n from public.profiles where id = p_id;
  perform ops.audit('user.reveal_name', 'user', p_id::text, jsonb_build_object('reason', left(trim(p_reason), 200)));
  return n;
end $$;

-- Mark / unmark an account as excluded from metrics (owner/operator). Ops data only.
create or replace function public.admin_set_excluded(p_id uuid, p_reason text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner','operator']);
  if p_reason is null then
    delete from ops.excluded_users where user_id = p_id;
  else
    insert into ops.excluded_users (user_id, reason, note, created_by) values (p_id, p_reason, left(p_note, 200), (select auth.uid()))
    on conflict (user_id) do update set reason = excluded.reason, note = excluded.note;
  end if;
  perform ops.audit('user.set_excluded', 'user', p_id::text, jsonb_build_object('reason', p_reason));
end $$;

-- Stored logs search (sanitized). Live recent logs come from the admin-logs function.
create or replace function public.admin_logs(p_from timestamptz, p_to timestamptz, p_sources text[] default null,
  p_severities text[] default null, p_env text default null, p_search text default null, p_limit int default 100, p_before_id bigint default null,
  p_fingerprint text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q text := nullif(trim(coalesce(p_search, '')), '');
begin
  perform ops.require_staff(array['owner','operator']);
  if p_limit > 200 then p_limit := 200; end if;
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(z) order by z.ts desc, z.id desc) from (
      select id, ts, source, severity, env, app, status, method, path, message, fingerprint, request_id, attrs,
        (select i.id from ops.issues i where i.fingerprint = l.fingerprint) issue_id
      from ops.log_events l
      where ts >= p_from and ts < p_to
        and (p_sources is null or source = any (p_sources))
        and (p_severities is null or severity = any (p_severities))
        and (p_env is null or env = p_env)
        and (q is null or message ilike '%' || q || '%' or path ilike '%' || q || '%' or request_id = q)
        and (p_before_id is null or id < p_before_id)
        and (p_fingerprint is null or fingerprint = p_fingerprint)
      order by ts desc, id desc limit p_limit) z), '[]'::jsonb),
    'client', coalesce((select jsonb_agg(to_jsonb(z) order by z.ts desc) from (
      select id, ts, 'client:' || app source, severity, env, app, shell, platform, version, route, message, fingerprint,
        (select i.id from ops.issues i where i.fingerprint = c.fingerprint) issue_id
      from ops.client_events c
      where kind = 'error' and ts >= p_from and ts < p_to
        and (p_sources is null or 'client' = any (p_sources))
        and (p_severities is null or severity = any (p_severities))
        and (p_env is null or env = p_env)
        and (q is null or message ilike '%' || q || '%' or route ilike '%' || q || '%')
        and (p_fingerprint is null or fingerprint = p_fingerprint)
      order by ts desc limit p_limit) z), '[]'::jsonb),
    'coverage', (select jsonb_build_object(
      'stored_from', (select min(ts) from ops.log_events),
      'client_from', (select min(ts) from ops.client_events))));
end $$;

create or replace function public.admin_issues(p_status text[] default null, p_severity text[] default null,
  p_search text default null, p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q text := nullif(trim(coalesce(p_search, '')), '');
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  return coalesce((select jsonb_agg(to_jsonb(z)) from (
    select i.id, i.title, i.category, i.source, i.app, i.feature, i.severity, i.status, i.occurrences, i.users_affected,
      i.first_seen, i.last_seen, i.env, i.next_step, i.hypothesis, i.assignee,
      (select display_name from ops.staff s where s.user_id = i.assignee) assignee_name,
      (select count(*) from ops.log_events l where l.fingerprint = i.fingerprint and l.ts > now() - interval '24 hours')
        + (select count(*) from ops.client_events c where c.fingerprint = i.fingerprint and c.ts > now() - interval '24 hours') last_24h
    from ops.issues i
    where (p_status is null or i.status = any (p_status))
      and (p_severity is null or i.severity = any (p_severity))
      and (q is null or i.title ilike '%' || q || '%' or i.feature ilike '%' || q || '%')
    order by case i.status when 'open' then 0 when 'acknowledged' then 1 when 'muted' then 2 else 3 end,
      array_position(array['critical','high','medium','low'], i.severity), i.last_seen desc
    limit least(p_limit, 200)) z), '[]'::jsonb);
end $$;

create or replace function public.admin_issue_detail(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me text := ops.require_staff(array['owner','operator','analyst']);
  i ops.issues;
begin
  select * into i from ops.issues where id = p_id;
  if not found then raise exception 'Issue not found' using errcode = 'P0002'; end if;
  perform ops.audit('issue.view', 'issue', p_id::text, '{}'::jsonb);
  return to_jsonb(i) - 'evidence' || jsonb_build_object(
    'evidence', case when me = 'analyst' then '[]'::jsonb else i.evidence end,
    'assignee_name', (select display_name from ops.staff where user_id = i.assignee),
    'hourly', coalesce((select jsonb_agg(jsonb_build_object('hour', h, 'n', n) order by h) from (
        select date_trunc('hour', ts) h, count(*) n from (
          select ts from ops.log_events where fingerprint = i.fingerprint and ts > now() - interval '7 days'
          union all select ts from ops.client_events where fingerprint = i.fingerprint and ts > now() - interval '7 days') t
        group by 1) z), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'created_at', n.created_at,
        'author', (select display_name from ops.staff s where s.user_id = n.author)) order by n.created_at)
      from ops.issue_notes n where n.issue_id = i.id), '[]'::jsonb),
    'can_edit', me in ('owner', 'operator'));
end $$;

-- Issue workflow: ops data only (status, assignee, mute, note).
create or replace function public.admin_issue_update(p_id uuid, p_status text default null, p_assignee uuid default null,
  p_clear_assignee boolean default false, p_mute_hours int default null, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner','operator']);
  if p_status is not null and p_status not in ('open', 'acknowledged', 'resolved', 'muted') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  if p_assignee is not null and not exists (select 1 from ops.staff where user_id = p_assignee and status = 'active') then
    raise exception 'That person is not an active admin' using errcode = '22023';
  end if;
  update ops.issues set
    status = coalesce(p_status, status),
    resolved_at = case when p_status = 'resolved' then now() when p_status is not null then null else resolved_at end,
    muted_until = case when p_status = 'muted' then now() + make_interval(hours => coalesce(p_mute_hours, 24))
                       when p_status is not null then null else muted_until end,
    assignee = case when p_clear_assignee then null else coalesce(p_assignee, assignee) end,
    updated_at = now()
  where id = p_id;
  if not found then raise exception 'Issue not found' using errcode = 'P0002'; end if;
  if nullif(trim(coalesce(p_note, '')), '') is not null then
    insert into ops.issue_notes (issue_id, author, body) values (p_id, (select auth.uid()), left(trim(p_note), 2000));
  end if;
  perform ops.audit('issue.update', 'issue', p_id::text,
    jsonb_strip_nulls(jsonb_build_object('status', p_status, 'assignee', p_assignee, 'mute_hours', p_mute_hours, 'note', p_note is not null)));
end $$;

create or replace function public.admin_alerts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'reason', a.reason, 'created_at', a.created_at,
      'issue_id', i.id, 'title', i.title, 'severity', i.severity) order by a.created_at desc)
    from ops.alerts a join ops.issues i on i.id = a.issue_id
    where a.seen_at is null and a.created_at > now() - interval '14 days'), '[]'::jsonb);
end $$;

create or replace function public.admin_alerts_seen() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  update ops.alerts set seen_at = now() where seen_at is null;
end $$;

-- Team management (owner). Invites/creates go through the admin-invite function.
create or replace function public.admin_staff_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner','operator','analyst']);
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'email', s.email, 'display_name', s.display_name,
      'role', s.role, 'status', s.status, 'app_account', s.app_account, 'created_at', s.created_at,
      'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.status = 'verified'),
      'last_sign_in_at', (select last_sign_in_at from auth.users u where u.id = s.user_id)) order by s.created_at)
    from ops.staff s), '[]'::jsonb);
end $$;

create or replace function public.admin_staff_update(p_user uuid, p_role text default null, p_status text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare cur ops.staff;
begin
  perform ops.require_staff(array['owner']);
  select * into cur from ops.staff where user_id = p_user;
  if not found then raise exception 'Admin not found' using errcode = 'P0002'; end if;
  if p_role is not null and p_role not in ('owner', 'operator', 'analyst') then raise exception 'Unknown role' using errcode = '22023'; end if;
  if p_status is not null and p_status not in ('active', 'disabled') then raise exception 'Unknown status' using errcode = '22023'; end if;
  -- Never leave the console without an active owner.
  if cur.role = 'owner' and cur.status = 'active'
     and (coalesce(p_role, 'owner') <> 'owner' or coalesce(p_status, 'active') <> 'active')
     and (select count(*) from ops.staff where role = 'owner' and status = 'active') <= 1 then
    raise exception 'Keep at least one active owner' using errcode = '22023';
  end if;
  update ops.staff set role = coalesce(p_role, role), status = coalesce(p_status, status), updated_at = now() where user_id = p_user;
  perform ops.audit('staff.update', 'staff', p_user::text, jsonb_strip_nulls(jsonb_build_object('role', p_role, 'status', p_status)));
end $$;

create or replace function public.admin_audit(p_limit int default 100, p_before_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform ops.require_staff(array['owner']);
  return coalesce((select jsonb_agg(to_jsonb(z) order by z.id desc) from (
    select id, at, actor_email, action, target_type, target_id, detail from ops.access_audit
    where p_before_id is null or id < p_before_id
    order by id desc limit least(p_limit, 200)) z), '[]'::jsonb);
end $$;

-- Lock every admin function down to signed-in callers; the checks inside do the rest.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'admin\_%' loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

revoke execute on function ops.staff_role(), ops.require_staff(text[]), ops.audit(text, text, text, jsonb),
  ops.is_counted(uuid), ops.mask_name(text), ops.mask_email(text) from public;
-- authenticated/anon get no schema usage and no table grants: only the definer functions reach ops.
revoke all on all tables in schema ops from authenticated, anon;

-- ── Retention (pg_cron, already installed) ───────────────────────────────

create or replace function ops.purge() returns void
language sql security definer set search_path = '' as $$
  delete from ops.log_events where ts < now() - interval '90 days';
  delete from ops.log_hourly where hour < now() - interval '400 days';
  delete from ops.auth_events where ts < now() - interval '180 days';
  delete from ops.client_events where ts < now() - interval '90 days';
  delete from ops.client_rate where at < now() - interval '1 day';
  delete from ops.alerts where created_at < now() - interval '90 days';
  delete from ops.access_audit where at < now() - interval '400 days';
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('ops-purge', '17 3 * * *', 'select ops.purge()');
  end if;
end $$;

-- ── Service-only entry points (Edge Functions with the service role) ────
-- The ops schema stays off the Data API; these public wrappers are executable by
-- service_role only.

-- One ingestion batch: sanitized log events, sign-in events, hourly counts, cursor.
create or replace function public.ops_ingest_batch(p_env text, p_logs jsonb, p_auth jsonb, p_hourly jsonb, p_state jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  e jsonb;
  new_logs int := 0;
  new_auth int := 0;
  issues_touched int := 0;
  fails int;
begin
  for e in select * from jsonb_array_elements(coalesce(p_logs, '[]'::jsonb)) loop
    insert into ops.log_events (external_id, ts, source, severity, env, app, status, method, path, message,
                                fingerprint, user_id, request_id, attrs)
    values (e->>'external_id', (e->>'ts')::timestamptz, e->>'source', e->>'severity', coalesce(e->>'env', p_env),
            coalesce(e->>'app', 'unknown'), (e->>'status')::int, e->>'method', left(e->>'path', 300), left(e->>'message', 600),
            e->'issue'->>'fingerprint', nullif(e->>'user_id', '')::uuid, e->>'request_id', coalesce(e->'attrs', '{}'::jsonb))
    on conflict (source, external_id) do nothing;
    if found then
      new_logs := new_logs + 1;
      if jsonb_typeof(e->'issue') = 'object' then
        perform ops.record_issue(e->'issue'->>'fingerprint', e->'issue'->>'title', e->'issue'->>'category', e->>'source',
          coalesce(e->>'app', 'unknown'), e->'issue'->>'feature', e->'issue'->>'severity', (e->>'ts')::timestamptz,
          coalesce(e->>'env', p_env),
          jsonb_strip_nulls(jsonb_build_object('ts', e->>'ts', 'source', e->>'source', 'app', e->>'app', 'status', (e->>'status')::int,
            'method', e->>'method', 'path', e->>'path', 'message', e->>'message', 'request_id', e->>'request_id', 'attrs', e->'attrs')),
          e->'issue'->>'next_step', e->'issue'->>'hypothesis', nullif(e->>'user_id', '')::uuid);
        issues_touched := issues_touched + 1;
      end if;
    end if;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p_auth, '[]'::jsonb)) loop
    insert into ops.auth_events (external_id, ts, user_id, action, outcome, error_code, grant_type, app, ip_masked, env)
    values (e->>'external_id', (e->>'ts')::timestamptz, nullif(e->>'user_id', '')::uuid, e->>'action', e->>'outcome',
            e->>'error_code', e->>'grant_type', coalesce(e->>'app', 'unknown'), e->>'ip_masked', coalesce(e->>'env', p_env))
    on conflict (external_id) do nothing;
    if found then new_auth := new_auth + 1; end if;
  end loop;

  -- Failed sign-in spike: more than 20 failures in the last hour (at most one occurrence per hour).
  select count(*) into fails from ops.auth_events where outcome = 'failure' and ts > now() - interval '1 hour';
  if fails > 20 and not exists (select 1 from ops.issues where fingerprint = 'auth|failure-spike' and last_seen > now() - interval '1 hour') then
    perform ops.record_issue('auth|failure-spike', 'Spike in failed sign-ins', 'auth-failure-spike', 'auth_logs', 'unknown', 'Sign-in',
      'medium', now(), p_env, jsonb_build_object('failures_last_hour', fails),
      'Open Users → sign-ins and Logs (source Auth) for the last hour. Check whether failures come from one masked IP range (guessing) or many accounts after an app change (broken sign-in form).',
      'Hypothesis: password guessing against a few accounts, or a client bug sending wrong credentials.');
    issues_touched := issues_touched + 1;
  end if;

  for e in select * from jsonb_array_elements(coalesce(p_hourly, '[]'::jsonb)) loop
    insert into ops.log_hourly (hour, source, app, status_class, env, n)
    values ((e->>'hour')::timestamptz, e->>'source', e->>'app', e->>'status_class', coalesce(e->>'env', p_env), (e->>'n')::int)
    on conflict (hour, source, app, status_class, env) do update set n = excluded.n;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(p_state, '[]'::jsonb)) loop
    insert into ops.ingest_state (source, cursor_ts, last_run_at, last_ok_at, last_error, rows_last_run)
    values (e->>'source', (e->>'cursor_ts')::timestamptz, now(),
            case when e->>'error' is null then now() end, e->>'error', coalesce((e->>'rows')::int, 0))
    on conflict (source) do update set
      cursor_ts = coalesce(excluded.cursor_ts, ops.ingest_state.cursor_ts),
      last_run_at = now(),
      last_ok_at = coalesce(excluded.last_ok_at, ops.ingest_state.last_ok_at),
      last_error = excluded.last_error,
      rows_last_run = excluded.rows_last_run;
  end loop;

  return jsonb_build_object('new_logs', new_logs, 'new_auth', new_auth, 'issues_touched', issues_touched);
end $$;

create or replace function public.ops_ingest_cursor() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(source, cursor_ts), '{}'::jsonb) from ops.ingest_state
$$;

-- Client reports (errors, session starts). Test/staff accounts are stored as env 'test' with no issues.
create or replace function public.ops_client_batch(p_env text, p_user uuid, p_rate_key text, p_events jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  e jsonb;
  stored int := 0;
  dropped int := 0;
  env text := p_env;
begin
  if p_user is not null and not ops.is_counted(p_user) then env := 'test'; end if;
  for e in select * from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) loop
    if not ops.client_rate_take(p_rate_key, 60, 600) then dropped := dropped + 1; continue; end if;
    insert into ops.client_events (ts, kind, user_id, app, shell, platform, version, env, route, message, stack, fingerprint, severity)
    values ((e->>'ts')::timestamptz, e->>'kind', p_user, e->>'app', e->>'shell', e->>'platform', e->>'version', env,
            e->>'route', e->>'message', e->>'stack', e->>'fingerprint', e->>'severity');
    stored := stored + 1;
    if e->>'kind' = 'error' and env <> 'test' and jsonb_typeof(e->'issue') = 'object' then
      perform ops.record_issue(e->'issue'->>'fingerprint', e->'issue'->>'title', e->'issue'->>'category', 'client',
        e->>'app', e->'issue'->>'feature', e->'issue'->>'severity', (e->>'ts')::timestamptz, env,
        jsonb_strip_nulls(jsonb_build_object('ts', e->>'ts', 'source', 'client', 'app', e->>'app', 'shell', e->>'shell',
          'platform', e->>'platform', 'version', e->>'version', 'route', e->>'route', 'message', e->>'message', 'stack', e->>'stack')),
        e->'issue'->>'next_step', e->'issue'->>'hypothesis', p_user);
    end if;
  end loop;
  return jsonb_build_object('stored', stored, 'dropped', dropped, 'env', env);
end $$;

create or replace function public.ops_staff_reserve(p_email text) returns void
language sql security definer set search_path = '' as $$
  delete from ops.staff_reservations where expires_at < now();
  insert into ops.staff_reservations (email) values (lower(trim(p_email)))
  on conflict (email) do update set expires_at = now() + interval '10 minutes';
$$;

create or replace function public.ops_find_user(p_email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) and deleted_at is null limit 1
$$;

create or replace function public.ops_staff_info(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(s) from ops.staff s where s.user_id = p_user
$$;

create or replace function public.ops_staff_add(p_actor uuid, p_user uuid, p_email text, p_name text, p_role text, p_app_account boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_role not in ('owner', 'operator', 'analyst') then raise exception 'Unknown role' using errcode = '22023'; end if;
  insert into ops.staff (user_id, email, display_name, role, app_account, invited_by)
  values (p_user, lower(trim(p_email)), left(trim(p_name), 80), p_role, p_app_account, p_actor)
  on conflict (user_id) do update set role = excluded.role, status = 'active', display_name = excluded.display_name, updated_at = now();
  insert into ops.access_audit (actor, actor_email, action, target_type, target_id, detail)
  values (p_actor, (select email from ops.staff where user_id = p_actor), 'staff.invite', 'staff', p_user::text,
          jsonb_build_object('role', p_role, 'app_account', p_app_account));
end $$;

create or replace function public.ops_audit_service(p_actor uuid, p_action text, p_type text, p_id text, p_detail jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into ops.access_audit (actor, actor_email, action, target_type, target_id, detail)
  values (p_actor, (select email from ops.staff where user_id = p_actor), p_action, p_type, p_id, coalesce(p_detail, '{}'::jsonb))
$$;

create or replace function public.ops_rate_take(p_key text, p_max int, p_window_s int) returns boolean
language sql security definer set search_path = '' as $$ select ops.client_rate_take(p_key, p_max, p_window_s) $$;

create or replace function public.ops_pending_alerts() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'reason', a.reason, 'issue_id', i.id, 'title', i.title,
      'severity', i.severity, 'occurrences', i.occurrences, 'feature', i.feature, 'app', i.app) order by a.id), '[]'::jsonb)
  from ops.alerts a join ops.issues i on i.id = a.issue_id
  where a.sent_at is null and a.created_at > now() - interval '1 day'
$$;

create or replace function public.ops_alerts_sent(p_ids bigint[]) returns void
language sql security definer set search_path = '' as $$
  update ops.alerts set sent_at = now() where id = any (p_ids)
$$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'ops\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
