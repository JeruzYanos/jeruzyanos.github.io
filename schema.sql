-- Attendance Desk: database setup for Supabase.
-- Paste this whole file into Supabase > SQL Editor > New query, then press Run.

create table if not exists students (
  id      text primary key,            -- student ID, e.g. 2026-00002
  name    text not null,
  section text not null default '',
  pin     text                          -- optional. If set, the student must enter it to log in.
);

create table if not exists activities (
  id            bigint generated always as identity primary key,
  name          text not null,
  event_date    date not null default current_date,
  start_time    time not null default '08:00',
  grace_minutes int  not null default 15,
  is_current    boolean not null default false,
  created_at    timestamptz not null default now()
);
-- only one activity can be "current" at a time
create unique index if not exists one_current_activity on activities (is_current) where is_current;

create table if not exists checkins (
  id          bigint generated always as identity primary key,
  activity_id bigint not null references activities(id) on delete cascade,
  student_id  text   not null references students(id)   on delete cascade,
  time_in     timestamptz not null default now(),
  time_out    timestamptz,
  status      text not null check (status in ('present', 'late')),
  unique (activity_id, student_id)
);

-- Row level security: the public (anonymous) key can read NOTHING directly.
alter table students   enable row level security;
alter table activities enable row level security;
alter table checkins   enable row level security;

-- Only a logged-in admin (a user you create in Supabase > Authentication) can use the tables.
drop policy if exists admin_all on students;
drop policy if exists admin_all on activities;
drop policy if exists admin_all on checkins;
create policy admin_all on students   for all to authenticated using (true) with check (true);
create policy admin_all on activities for all to authenticated using (true) with check (true);
create policy admin_all on checkins   for all to authenticated using (true) with check (true);

-- Students are not database users. They only get these three limited functions.

create or replace function student_login(p_id text, p_pin text default null)
returns table (id text, name text, section text)
language sql security definer set search_path = public as $$
  select s.id, s.name, s.section
  from students s
  where lower(s.id) = lower(trim(p_id))
    and (s.pin is null or s.pin = '' or s.pin = coalesce(p_pin, ''));
$$;

create or replace function student_history(p_id text, p_pin text default null)
returns table (event text, event_date date, time_in timestamptz, time_out timestamptz, status text)
language sql security definer set search_path = public as $$
  select a.name, a.event_date, c.time_in, c.time_out, c.status
  from checkins c
  join activities a on a.id = c.activity_id
  join students   s on s.id = c.student_id
  where lower(s.id) = lower(trim(p_id))
    and (s.pin is null or s.pin = '' or s.pin = coalesce(p_pin, ''))
  order by c.time_in desc;
$$;

create or replace function current_activity()
returns table (name text, event_date date, start_time time, grace_minutes int)
language sql security definer set search_path = public as $$
  select a.name, a.event_date, a.start_time, a.grace_minutes
  from activities a where a.is_current limit 1;
$$;

revoke all on function student_login(text, text)   from public;
revoke all on function student_history(text, text) from public;
revoke all on function current_activity()          from public;
grant execute on function student_login(text, text)   to anon, authenticated;
grant execute on function student_history(text, text) to anon, authenticated;
grant execute on function current_activity()          to anon, authenticated;

-- A first activity so the page has something to show.
insert into activities (name, is_current)
select 'My first activity', true
where not exists (select 1 from activities);
