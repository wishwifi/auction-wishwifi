-- =========================================================================
--  auction.wishwifi.com · Supabase 스키마
--  Supabase 대시보드 > SQL Editor 에 통째로 붙여 넣고 실행하세요.
--  (여러 번 실행해도 안전하도록 if not exists / or replace 사용)
--
--  설계 요약
--   · subject = 'u:<uuid>' (카카오 로그인) 또는 'd:<기기ID>' (비로그인)
--   · 비로그인 3건 / 로그인 기본 6건 + 체류 60·180·300초마다 3건
--   · 하드 상한 15건 — gate_config.max_daily_views 는 15를 넘을 수 없고,
--     모든 RPC 가 least(max_daily_views, base+bonus) 로 막는다.
--   · 관리자(profiles.role = 'admin')는 열람 한도·기록 차감 없이 무제한 열람.
--     관리자 판정은 오직 서버(profiles.role)에서만 한다. 클라이언트 값은 신뢰하지 않는다.
-- =========================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- 설정
create table if not exists public.gate_config (
  id                   int primary key default 1 check (id = 1),
  guest_daily_views    int not null default 3,
  member_daily_views   int not null default 6,
  max_daily_views      int not null default 15 check (max_daily_views between 0 and 15),
  reward_per_milestone int not null default 3 check (reward_per_milestone between 0 and 10),
  milestones           int[] not null default '{60,180,300}',
  updated_at           timestamptz not null default now()
);

insert into public.gate_config (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------- 프로필
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  nickname   text,
  avatar_url text,
  provider   text default 'kakao',
  role       text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 이미 만든 프로젝트에도 role 컬럼과 제약을 더한다(재실행 안전).
alter table public.profiles add column if not exists role text not null default 'user';
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'profiles_role_check'
                    and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles
      add constraint profiles_role_check check (role in ('user', 'admin'));
  end if;
end $$;

alter table public.profiles enable row level security;

drop policy if exists "profiles self read" on public.profiles;
create policy "profiles self read" on public.profiles
  for select to authenticated using (auth.uid() = id);

drop policy if exists "profiles self insert" on public.profiles;
create policy "profiles self insert" on public.profiles
  for insert to authenticated with check (auth.uid() = id);

drop policy if exists "profiles self update" on public.profiles;
create policy "profiles self update" on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- 중요: RLS 자기 행 정책만으로는 "내 행의 role 을 admin 으로 바꾸기"가 열립니다.
-- 컬럼 권한으로 role 은 클라이언트가 건드릴 수 없게 막습니다(관리자 지정은 SQL Editor 에서만).
revoke insert, update on public.profiles from anon, authenticated;
grant insert (id, nickname, avatar_url, provider, created_at, updated_at)
  on public.profiles to authenticated;
grant update (nickname, avatar_url, provider, updated_at)
  on public.profiles to authenticated;

-- 로그인 시 profiles 자동 생성
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, nickname, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'nickname',
             new.raw_user_meta_data ->> 'name',
             new.raw_user_meta_data ->> 'preferred_username',
             split_part(coalesce(new.email, 'user'), '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- 관리자 판정
-- profiles.role = 'admin' 인 로그인 사용자만 true. 서버 전용(클라이언트가 위조할 수 없음).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid() and role = 'admin'
  );
$$;

-- ---------------------------------------------------------------- 열람 기록
create table if not exists public.view_logs (
  id         bigserial primary key,
  subject    text not null,
  day        date not null default ((now() at time zone 'Asia/Seoul')::date),
  item_id    text not null,
  created_at timestamptz not null default now(),
  unique (subject, day, item_id)
);
create index if not exists view_logs_subject_day_idx on public.view_logs (subject, day);

alter table public.view_logs enable row level security;

drop policy if exists "view_logs self read" on public.view_logs;
create policy "view_logs self read" on public.view_logs
  for select to authenticated
  using (subject = 'u:' || auth.uid()::text);

-- anon/authenticated 의 직접 insert/update/delete 는 정책이 없으므로 모두 차단된다.
-- 모든 쓰기는 아래 security definer RPC 로만 이뤄진다.

-- ---------------------------------------------------------------- 체류 보상
create table if not exists public.stay_rewards (
  id         bigserial primary key,
  subject    text not null,
  day        date not null default ((now() at time zone 'Asia/Seoul')::date),
  milestone  int not null check (milestone > 0 and milestone <= 3600),
  points     int not null default 3 check (points between 0 and 10),
  created_at timestamptz not null default now(),
  unique (subject, day, milestone)
);
create index if not exists stay_rewards_subject_day_idx on public.stay_rewards (subject, day);

alter table public.stay_rewards enable row level security;

drop policy if exists "stay_rewards self read" on public.stay_rewards;
create policy "stay_rewards self read" on public.stay_rewards
  for select to authenticated
  using (subject = 'u:' || auth.uid()::text);

-- ---------------------------------------------------------------- 세션(체류시간 측정)
create table if not exists public.gate_sessions (
  subject    text primary key,
  day        date not null default ((now() at time zone 'Asia/Seoul')::date),
  started_at timestamptz not null default now(),
  last_seen  timestamptz not null default now()
);

alter table public.gate_sessions enable row level security;
-- 정책 없음 = 직접 접근 차단, RPC 만 사용

-- ---------------------------------------------------------------- 공용 함수
create or replace function public.kst_today()
returns date
language sql
stable
as $$ select (now() at time zone 'Asia/Seoul')::date $$;

create or replace function public.subject_for(p_device text)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is not null then
    return 'u:' || uid::text;
  end if;
  if p_device is null or length(p_device) < 8 or length(p_device) > 64 then
    raise exception 'invalid_device';
  end if;
  -- 기기 ID 는 영숫자/하이픈만 허용
  if p_device !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception 'invalid_device';
  end if;
  return 'd:' || p_device;
end;
$$;

-- ---------------------------------------------------------------- gate_status
create or replace function public.gate_status(p_device text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  cfg    public.gate_config;
  subj   text;
  d      date;
  member boolean;
  adm    boolean;
  used   int;
  bonus  int;
  lim    int;
  base   int;
begin
  select * into cfg from public.gate_config where id = 1;
  subj   := public.subject_for(p_device);
  d      := public.kst_today();
  member := (auth.uid() is not null);
  adm    := public.is_admin();

  select count(*) into used
    from public.view_logs
   where subject = subj and day = d;

  if member then
    select coalesce(sum(points), 0) into bonus
      from public.stay_rewards
     where subject = subj and day = d;
    base := cfg.member_daily_views;
  else
    bonus := 0;
    base  := cfg.guest_daily_views;
  end if;

  -- 관리자: 한도 없음. limit/remaining/cap 을 null 로 돌려주고 unlimited=true 로 알린다.
  if adm then
    return jsonb_build_object(
      'member',    true,
      'is_admin',  true,
      'unlimited', true,
      'base',      base,
      'bonus',     0,
      'limit',     null,
      'cap',       null,
      'used',      used,
      'remaining', null,
      'milestones', to_jsonb(cfg.milestones),
      'reward',    cfg.reward_per_milestone
    );
  end if;

  -- 절대 상한: max_daily_views (<=15)
  lim := least(cfg.max_daily_views, base + bonus);

  return jsonb_build_object(
    'member',    member,
    'is_admin',  false,
    'unlimited', false,
    'base',      base,
    'bonus',     greatest(0, lim - base),
    'limit',     lim,
    'cap',       cfg.max_daily_views,
    'used',      used,
    'remaining', greatest(0, lim - used),
    'milestones', to_jsonb(cfg.milestones),
    'reward',    cfg.reward_per_milestone
  );
end;
$$;

-- ---------------------------------------------------------------- gate_view
create or replace function public.gate_view(p_device text, p_item text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  st      jsonb;
  subj    text;
  d       date;
  lim     int;
  used    int;
  counted boolean := false;
begin
  if p_item is null or length(p_item) = 0 or length(p_item) > 120 then
    raise exception 'invalid_item';
  end if;

  subj := public.subject_for(p_device);
  d    := public.kst_today();

  -- 관리자: 모든 물건을 제한 없이 열람. 열람 기록도 남기지 않고 횟수도 차감하지 않는다.
  if public.is_admin() then
    return jsonb_build_object('allowed', true, 'counted', false, 'unlimited', true,
                              'status', public.gate_status(p_device));
  end if;

  st   := public.gate_status(p_device);
  lim  := (st ->> 'limit')::int;
  used := (st ->> 'used')::int;

  -- 이미 오늘 본 물건이면 차감하지 않는다.
  if exists (select 1 from public.view_logs
              where subject = subj and day = d and item_id = p_item) then
    return jsonb_build_object('allowed', true, 'counted', false, 'status', st);
  end if;

  if used >= lim then
    return jsonb_build_object('allowed', false, 'counted', false, 'status', st);
  end if;

  begin
    insert into public.view_logs (subject, day, item_id) values (subj, d, p_item);
    counted := true;
  exception when unique_violation then
    counted := false;
  end;

  st := public.gate_status(p_device);
  return jsonb_build_object('allowed', true, 'counted', counted, 'status', st);
end;
$$;

-- ---------------------------------------------------------------- gate_start
create or replace function public.gate_start()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  subj text;
  d    date;
  sess public.gate_sessions;
begin
  -- 비로그인은 세션을 만들지 않는다(체류 보상 대상 아님). 오류로 만들지 말고 조용히 끝낸다.
  if auth.uid() is null then
    return jsonb_build_object('started_at', null, 'day', public.kst_today(), 'member', false);
  end if;

  subj := public.subject_for(null);
  d    := public.kst_today();

  select * into sess from public.gate_sessions where subject = subj;

  if sess.subject is null then
    insert into public.gate_sessions (subject, day, started_at, last_seen)
    values (subj, d, now(), now());
  elsif sess.day <> d then
    update public.gate_sessions
       set day = d, started_at = now(), last_seen = now()
     where subject = subj;
  else
    update public.gate_sessions set last_seen = now() where subject = subj;
  end if;

  select * into sess from public.gate_sessions where subject = subj;
  return jsonb_build_object('started_at', sess.started_at, 'day', sess.day);
end;
$$;

-- ---------------------------------------------------------------- gate_claim
-- 체류 시간은 서버가 잰다(클라이언트가 보낸 초는 무시). 위조 방지.
create or replace function public.gate_claim(p_seconds int default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  cfg      public.gate_config;
  subj     text;
  d        date;
  sess     public.gate_sessions;
  elapsed  int;
  bonus    int;
  lim      int;
  m        int;
  granted  int := 0;
  granted_m int[] := '{}';
begin
  if auth.uid() is null then
    -- 체류 보상은 로그인 사용자만
    return jsonb_build_object('granted', false, 'reason', 'login_required', 'status', public.gate_status(null));
  end if;

  -- 관리자는 한도가 없으므로 체류 보상을 지급하지 않는다.
  if public.is_admin() then
    return jsonb_build_object('granted', false, 'reason', 'unlimited', 'status', public.gate_status(null));
  end if;

  select * into cfg from public.gate_config where id = 1;
  subj := public.subject_for(null);
  d    := public.kst_today();

  -- 세션 준비
  select * into sess from public.gate_sessions where subject = subj;
  if sess.subject is null or sess.day <> d then
    insert into public.gate_sessions (subject, day, started_at, last_seen)
    values (subj, d, now(), now())
    on conflict (subject) do update
      set day = excluded.day, started_at = excluded.started_at, last_seen = now();
    select * into sess from public.gate_sessions where subject = subj;
  else
    update public.gate_sessions set last_seen = now() where subject = subj;
  end if;

  elapsed := greatest(0, floor(extract(epoch from (now() - sess.started_at)))::int);

  -- 현재 한도
  select coalesce(sum(points), 0) into bonus
    from public.stay_rewards where subject = subj and day = d;
  lim := least(cfg.max_daily_views, cfg.member_daily_views + bonus);

  if lim >= cfg.max_daily_views then
    return jsonb_build_object('granted', false, 'reason', 'cap_reached',
                              'status', public.gate_status(null));
  end if;

  foreach m in array cfg.milestones loop
    exit when lim >= cfg.max_daily_views;   -- 15건에 도달하면 더 지급하지 않는다
    if elapsed >= m
       and not exists (select 1 from public.stay_rewards
                        where subject = subj and day = d and milestone = m) then
      insert into public.stay_rewards (subject, day, milestone, points)
      values (subj, d, m, cfg.reward_per_milestone)
      on conflict (subject, day, milestone) do nothing;
      granted := granted + 1;
      granted_m := granted_m || m;
      lim := least(cfg.max_daily_views, lim + cfg.reward_per_milestone);
    end if;
  end loop;

  return jsonb_build_object(
    'granted', granted > 0,
    'granted_count', granted,
    'milestones', to_jsonb(granted_m),
    'elapsed', elapsed,
    'status', public.gate_status(null)
  );
end;
$$;

-- ---------------------------------------------------------------- 권한
revoke all on function public.is_admin()          from public;
revoke all on function public.gate_status(text)   from public;
revoke all on function public.gate_view(text, text) from public;
revoke all on function public.gate_start()        from public;
revoke all on function public.gate_claim(int)     from public;

grant execute on function public.gate_status(text)      to anon, authenticated;
grant execute on function public.gate_view(text, text)  to anon, authenticated;
grant execute on function public.gate_start()           to anon, authenticated;
grant execute on function public.gate_claim(int)        to anon, authenticated;

grant select on public.gate_config to anon, authenticated;

-- ---------------------------------------------------------------- 통계 뷰(관리용)
create or replace view public.v_daily_gate_stats as
select day,
       count(distinct subject) filter (where subject like 'u:%') as members,
       count(distinct subject) filter (where subject like 'd:%') as guests,
       count(*)                                                  as views
  from public.view_logs
 group by day;

-- ---------------------------------------------------------------- 관리자 지정
-- 1) 사이트에서 본인 카카오 계정으로 한 번 로그인한다(profiles 행이 자동 생성됨).
-- 2) Supabase > SQL Editor 에서 아래 한 줄을 실행한다.
--
--    update public.profiles set role = 'admin'
--     where id = (select id from auth.users where email = 'official.needpress@gmail.com');
--
--    (카카오는 이메일 동의항목이 꺼져 있으면 email 이 비어 있을 수 있습니다.
--     그때는 닉네임으로 지정하세요.)
--    update public.profiles set role = 'admin' where nickname = '<카카오 닉네임>';
--
-- 3) 사이트를 새로고침하면 하단 바와 물건 상세에 '관리자 · 무제한 열람' 배지가 뜹니다.
--    해제: update public.profiles set role = 'user' where id = '<uuid>';

-- ---------------------------------------------------------------- 확인 쿼리
--   select public.gate_status('test-device-0001');
--   select id, nickname, role from public.profiles;   -- role 확인
--   select * from public.gate_config;
--   select subject, day, count(*) from public.view_logs group by 1,2 order by 2 desc limit 20;
