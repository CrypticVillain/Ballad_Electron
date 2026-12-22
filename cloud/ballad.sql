-- Ballad's cloud: the shared table, sealed. A draft (docs/shared-table.md, phase 1).
--
-- What's kept here is sealed on the GM's and the players' computers first (Ballad's src/shared/cloud/seal.ts) with
-- keys this database never has. It knows whose table a campaign's is, who's at it and as what, and when its records
-- changed; never a map, a token, a roll or a chat line. Libretto's cloud/libretto.sql is its pattern, and the suite's
-- account is the one every Monospace app signs in to.
--
--   accounts      one row a person: their account key sealed with their recovery key, the public key others seal
--                 to, and the one they sign with
--   spaces        a campaign's table: its GM (the owner), and which of its keys is in use (a new one each time
--                 somebody is taken out)
--   members       who's at a table: the GM, and players; a player who joined by an invite waits until the GM's
--                 computer lets them in (admit: their copy of the table's key)
--   space_keys    each member's own copy of a table's keys, sealed to them
--   invites       invite links (only a hash of the token is kept, and who the GM is, sealed with the link's secret)
--   records       what the GM's computer publishes, per audience: the table's view (every player reads it), or one
--                 player's own (whispers, their own hidden rolls, what was shown to them alone); each sealed, each
--                 with a version. GM-only records are never sent at all, so there's no audience for them
--
-- Live play goes on Realtime's private channel "ballad-table:<space>" (broadcast and presence), every message sealed
-- and signed on the computer that sent it: only the people a table has let in can hear it or speak on it (the rules
-- at the end).
--
-- Row Level Security is on for every table and nothing is granted for writing: rows change only through the
-- functions below, which check who's asking. Nobody signed out can call anything. The schema has to be one the API
-- serves (config.toml [api] schemas; in the project, Settings → API → Exposed schemas).
--
-- Drafted in Ballad's repository (cloud/), and moved to the suite's (supabase/migrations, next number) only when it
-- goes live, so a `supabase db push` for another app can't send it early. Its security tests:
-- cloud/ballad_security.test.sql.

create schema if not exists ballad;
grant usage on schema ballad to authenticated;

create type ballad.table_role as enum ('gm', 'player');

-- ── Limits ──────────────────────────────────────────────────────────────────

create function ballad.max_spaces() returns integer language sql immutable set search_path = '' as $$ select 200 $$;
-- At one table: the GM, the players, and the newcomers waiting to be let in.
create function ballad.max_members() returns integer language sql immutable set search_path = '' as $$ select 50 $$;
create function ballad.max_invites() returns integer language sql immutable set search_path = '' as $$ select 20 $$;
create function ballad.max_records() returns integer language sql immutable set search_path = '' as $$ select 50000 $$;
-- Sealed bytes in a table's records (maps and music are files, phase 4: not here).
create function ballad.max_bytes() returns bigint language sql immutable set search_path = '' as $$ select 268435456::bigint $$;
-- Records in one put_records() call.
create function ballad.max_batch() returns integer language sql immutable set search_path = '' as $$ select 500 $$;

-- ── Accounts ────────────────────────────────────────────────────────────────

create table ballad.accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  key_id uuid not null,
  wrapped_key bytea not null check (octet_length(wrapped_key) between 32 and 128),
  -- ECDH P-256: the public half as it is (65 bytes), the private half sealed with the account key.
  public_key bytea not null check (octet_length(public_key) = 65),
  sealed_private bytea not null check (octet_length(sealed_private) between 32 and 512),
  -- ECDSA P-256, to sign with, the same way.
  sign_public bytea not null check (octet_length(sign_public) = 65),
  sealed_sign bytea not null check (octet_length(sealed_sign) between 32 and 512),
  created_at timestamptz not null default now()
);
alter table ballad.accounts enable row level security;
create policy "Your own account" on ballad.accounts for select to authenticated using (user_id = (select auth.uid()));
grant select on ballad.accounts to authenticated;

-- ── Tables and who's at them ────────────────────────────────────────────────

create table ballad.spaces (
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- Which of its keys is in use (the first is 1).
  epoch integer not null default 1 check (epoch >= 1),
  bytes bigint not null default 0,
  created_at timestamptz not null default now()
);
alter table ballad.spaces enable row level security;
create index spaces_owner on ballad.spaces (owner_id);

create table ballad.members (
  space_id uuid not null references ballad.spaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role ballad.table_role not null,
  -- Let in by the GM's computer (the GM always is). Until then a newcomer reads and hears nothing of the table.
  admitted boolean not null default false,
  -- Their name and both public keys, signed by them and sealed with the table's key (or, for a newcomer, with what
  -- their invite opened): the others can tell the server didn't make it up.
  hello bytea check (octet_length(hello) between 32 and 4096),
  joined_at timestamptz not null default now(),
  primary key (space_id, user_id),
  check (role = 'player' or admitted)
);
alter table ballad.members enable row level security;
create index members_user on ballad.members (user_id);
create unique index members_one_gm on ballad.members (space_id) where role = 'gm';

-- Your role at a table, once you're let in (null: not at it, or still waiting). Security definer, so the rules below
-- can ask without looking through themselves.
create function ballad.role_in(p_space uuid) returns ballad.table_role
language sql stable security definer set search_path = '' as $$
  select role from ballad.members where space_id = p_space and user_id = auth.uid() and admitted
$$;
create function ballad.is_gm(p_space uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(ballad.role_in(p_space) = 'gm', false)
$$;
-- The tables you've been let in to.
create function ballad.my_spaces() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select space_id from ballad.members where user_id = auth.uid() and admitted
$$;
-- And those you're waiting at.
create function ballad.joined_spaces() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select space_id from ballad.members where user_id = auth.uid()
$$;

create policy "Tables you've joined" on ballad.spaces for select to authenticated using (id in (select ballad.joined_spaces()));
-- Who's at a table, for the people let in to it; a newcomer sees only themselves.
create policy "Who's at your tables" on ballad.members for select to authenticated
  using (space_id in (select ballad.my_spaces()) or user_id = (select auth.uid()));
grant select on ballad.spaces, ballad.members to authenticated;

create table ballad.space_keys (
  space_id uuid not null,
  user_id uuid not null,
  epoch integer not null,
  sealed bytea not null check (octet_length(sealed) between 32 and 512),
  primary key (space_id, user_id, epoch),
  foreign key (space_id, user_id) references ballad.members (space_id, user_id) on delete cascade
);
alter table ballad.space_keys enable row level security;
create policy "Your own copies of keys" on ballad.space_keys for select to authenticated using (user_id = (select auth.uid()));
grant select on ballad.space_keys to authenticated;

-- ── Invite links ────────────────────────────────────────────────────────────

create table ballad.invites (
  id uuid primary key,
  space_id uuid not null references ballad.spaces (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Who's inviting (the GM's name and keys, signed), sealed with the link's own secret, which is in the link and never
  -- here: whoever opens the link can check the GM is who the link says before joining. No key of the table's: a
  -- newcomer gets that only when the GM's computer lets them in.
  sealed_card bytea not null check (octet_length(sealed_card) between 32 and 4096),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  max_uses integer check (max_uses between 1 and 1000),
  uses integer not null default 0
);
alter table ballad.invites enable row level security;
create index invites_space on ballad.invites (space_id);
create policy "The GM sees a table's invites" on ballad.invites for select to authenticated using (ballad.is_gm(space_id));
grant select (id, space_id, created_at, expires_at, max_uses, uses) on ballad.invites to authenticated;

-- ── Records ─────────────────────────────────────────────────────────────────

create table ballad.records (
  space_id uuid not null references ballad.spaces (id) on delete cascade,
  -- Who it's for: 'table' (everyone let in), or one player's id (theirs alone).
  audience text not null check (audience = 'table' or audience ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  -- A keyed hash of the record's own id (32 hex characters), which says nothing.
  id text not null check (id ~ '^[0-9a-f]{32}$'),
  -- Always something sealed: a record that's gone has a sealed record saying so, so the server can't take anything
  -- off anybody's table.
  sealed bytea not null check (octet_length(sealed) between 29 and 2097152),
  -- Goes up by one each time it's written: a change made from an older one is refused.
  version bigint not null,
  epoch integer not null,
  written_at timestamptz not null default now(),
  -- The transaction that last wrote it: pull_records() reads changes in this order.
  transaction_id xid8 not null default pg_current_xact_id(),
  primary key (space_id, audience, id)
);
alter table ballad.records enable row level security;
create index records_changes on ballad.records (space_id, transaction_id, audience, id);
create policy "The table's view, and your own" on ballad.records for select to authenticated
  using (space_id in (select ballad.my_spaces()) and (audience = 'table' or audience = (select auth.uid())::text or ballad.is_gm(space_id)));
grant select on ballad.records to authenticated;

-- ── Account functions ───────────────────────────────────────────────────────

create function ballad.signed_in() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- The first computer's key. 'exists': another computer made it first (unlock with its recovery key instead).
create function ballad.create_account(p_key_id uuid, p_wrapped bytea, p_public bytea, p_sealed_private bytea, p_sign_public bytea, p_sealed_sign bytea) returns text
language plpgsql security definer set search_path = '' as $$
begin
  insert into ballad.accounts (user_id, key_id, wrapped_key, public_key, sealed_private, sign_public, sealed_sign)
  values (ballad.signed_in(), p_key_id, p_wrapped, p_public, p_sealed_private, p_sign_public, p_sealed_sign)
  on conflict (user_id) do nothing;
  return case when found then 'ok' else 'exists' end;
end $$;

-- A new recovery key for the same account key.
create function ballad.rewrap_account(p_key_id uuid, p_wrapped bytea) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update ballad.accounts set wrapped_key = p_wrapped where user_id = ballad.signed_in() and key_id = p_key_id;
  return found;
end $$;

-- Starts over: everything of yours in Ballad's cloud goes (what's on your computers stays): the tables you run, your
-- places at others', your key.
create function ballad.delete_everything() returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := ballad.signed_in();
begin
  perform ballad.tell(space_id, 'people') from ballad.members where user_id = me;
  delete from ballad.spaces where owner_id = me;
  delete from ballad.records r using ballad.members m where m.user_id = me and r.space_id = m.space_id and r.audience = me::text;
  delete from ballad.members where user_id = me;
  delete from ballad.accounts where user_id = me;
end $$;

-- ── Table functions ─────────────────────────────────────────────────────────

-- Tells everyone at a table that something happened (nothing about what), on its channel.
create function ballad.tell(p_space uuid, p_event text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, p_event, 'ballad-table:' || p_space, true);
end $$;

-- A campaign's table, run by you: your own copy of its first key (sealed with your account key), and your hello.
create function ballad.create_space(p_id uuid, p_key bytea, p_hello bytea default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := ballad.signed_in();
begin
  if not exists (select 1 from ballad.accounts where user_id = me) then
    raise exception 'Set up your key first' using errcode = '42501';
  end if;
  -- (One at a time for a person, so the count can't be raced past.)
  perform pg_advisory_xact_lock(hashtextextended('ballad:' || me, 0));
  if exists (select 1 from ballad.spaces where id = p_id) then
    return 'exists';
  end if;
  if (select count(*) from ballad.spaces where owner_id = me) >= ballad.max_spaces() then
    raise exception 'Too many tables' using errcode = '54000';
  end if;
  insert into ballad.spaces (id, owner_id) values (p_id, me);
  insert into ballad.members (space_id, user_id, role, admitted, hello) values (p_id, me, 'gm', true, p_hello);
  insert into ballad.space_keys (space_id, user_id, epoch, sealed) values (p_id, me, 1, p_key);
  return 'ok';
end $$;

-- The table goes, with everything at it, for everyone. Its GM's alone.
create function ballad.delete_space(p_space uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from ballad.spaces where id = p_space and owner_id = ballad.signed_in()) then
    return false;
  end if;
  perform ballad.tell(p_space, 'people');
  delete from ballad.spaces where id = p_space;
  return true;
end $$;

-- An invite link (made by the GM's computer: the token's hash, and who's inviting, sealed with the link's secret).
create function ballad.create_invite(p_id uuid, p_space uuid, p_token_hash text, p_card bytea, p_days integer default null, p_uses integer default null) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not ballad.is_gm(p_space) then
    raise exception 'Only the table''s GM can invite' using errcode = '42501';
  end if;
  perform 1 from ballad.spaces where id = p_space for update;
  delete from ballad.invites where space_id = p_space and (expires_at < now() or uses >= max_uses);
  if (select count(*) from ballad.invites where space_id = p_space) >= ballad.max_invites() then
    raise exception 'Too many invites' using errcode = '54000';
  end if;
  insert into ballad.invites (id, space_id, token_hash, sealed_card, expires_at, max_uses)
  values (p_id, p_space, p_token_hash, p_card, case when p_days is null then null else now() + make_interval(days => least(greatest(p_days, 1), 365)) end, p_uses);
  return 'ok';
end $$;

create function ballad.delete_invite(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  gone uuid;
begin
  delete from ballad.invites i where i.id = p_id and ballad.is_gm(i.space_id) returning i.space_id into gone;
  return gone is not null;
end $$;

-- What an invite is for, before joining: the table, who's inviting (sealed with the link's secret), and what you are
-- there already ('gm', 'player', 'waiting', or null). Null: no such invite, or it has stopped working.
create function ballad.peek_invite(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('space', i.space_id, 'invite', i.id, 'owner', s.owner_id,
    'card', replace(encode(i.sealed_card, 'base64'), E'\n', ''),
    'mine', (select case when m.admitted then m.role::text else 'waiting' end from ballad.members m where m.space_id = i.space_id and m.user_id = ballad.signed_in()))
  from ballad.invites i join ballad.spaces s on s.id = i.space_id
  where i.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    and (i.expires_at is null or i.expires_at > now()) and (i.max_uses is null or i.uses < i.max_uses)
$$;

-- Joins a table with an invite's token, as a player waiting to be let in (already at it: nothing changes).
create function ballad.accept_invite(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := ballad.signed_in();
  i ballad.invites;
begin
  if not exists (select 1 from ballad.accounts where user_id = me) then
    raise exception 'Set up your key first' using errcode = '42501';
  end if;
  select * into i from ballad.invites where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if i.id is null or i.expires_at < now() or i.uses >= i.max_uses then
    raise exception 'This invite has stopped working' using errcode = 'P0002';
  end if;
  -- (The table first, as every other function takes its locks; then the invite again, in case it was stopped meanwhile.)
  perform 1 from ballad.spaces where id = i.space_id for update;
  if not exists (select 1 from ballad.invites where id = i.id) then
    raise exception 'This invite has stopped working' using errcode = 'P0002';
  end if;
  if not exists (select 1 from ballad.members where space_id = i.space_id and user_id = me) then
    if (select count(*) from ballad.members where space_id = i.space_id) >= ballad.max_members() then
      raise exception 'Too many people at this table' using errcode = '54000';
    end if;
    insert into ballad.members (space_id, user_id, role) values (i.space_id, me, 'player');
    update ballad.invites set uses = uses + 1 where id = i.id;
    perform ballad.tell(i.space_id, 'people');
  end if;
  return jsonb_build_object('space', i.space_id, 'invite', i.id,
    'mine', (select case when m.admitted then m.role::text else 'waiting' end from ballad.members m where m.space_id = i.space_id and m.user_id = me));
end $$;

-- Your own hello at a table you've joined (let in or waiting).
create function ballad.say_hello(p_space uuid, p_hello bytea) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update ballad.members set hello = p_hello where space_id = p_space and user_id = ballad.signed_in();
  if not found then
    raise exception 'You''re not at this table' using errcode = '42501';
  end if;
  perform ballad.tell(p_space, 'people');
end $$;

-- The GM's computer lets a newcomer in: their copy of the key in use, sealed to them. 'key_changed': that isn't the
-- key in use.
create function ballad.admit(p_space uuid, p_user uuid, p_epoch integer, p_sealed bytea) returns text
language plpgsql security definer set search_path = '' as $$
declare
  now_epoch integer;
begin
  if not ballad.is_gm(p_space) then
    raise exception 'Only the table''s GM lets people in' using errcode = '42501';
  end if;
  select epoch into now_epoch from ballad.spaces where id = p_space for update;
  if now_epoch <> p_epoch then
    return 'key_changed';
  end if;
  update ballad.members set admitted = true where space_id = p_space and user_id = p_user and role = 'player';
  if not found then
    raise exception 'Nobody by that id is at this table' using errcode = 'P0002';
  end if;
  insert into ballad.space_keys (space_id, user_id, epoch, sealed) values (p_space, p_user, p_epoch, p_sealed)
  on conflict (space_id, user_id, epoch) do update set sealed = excluded.sealed;
  perform ballad.tell(p_space, 'people');
  return 'ok';
end $$;

-- Takes a player out (the GM), or leaves (a player). What was published for them alone goes with them; the GM's
-- computer then gives the table a new key (rotate_key). The GM can't leave their own table: it's deleted instead.
create function ballad.remove_member(p_space uuid, p_user uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := ballad.signed_in();
begin
  if not ballad.is_gm(p_space) and p_user is distinct from me then
    raise exception 'Only the table''s GM can take people out' using errcode = '42501';
  end if;
  perform 1 from ballad.spaces where id = p_space for update;
  delete from ballad.members where space_id = p_space and user_id = p_user and role = 'player';
  if not found then
    return false;
  end if;
  delete from ballad.records where space_id = p_space and audience = p_user::text;
  perform ballad.tell(p_space, 'people');
  return true;
end $$;

-- A new key for what's sent from now on, sealed to each person let in ([{user, sealed: base64}]): every one of them,
-- or it's refused ('people_changed'). 'key_changed': another computer of the GM's made one first.
create function ballad.rotate_key(p_space uuid, p_from integer, p_keys jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  now_epoch integer;
begin
  if not ballad.is_gm(p_space) then
    raise exception 'Only the table''s GM can do this' using errcode = '42501';
  end if;
  select epoch into now_epoch from ballad.spaces where id = p_space for update;
  if now_epoch <> p_from then
    return 'key_changed';
  end if;
  if (select array_agg(user_id order by user_id) from ballad.members where space_id = p_space and admitted)
     is distinct from (select array_agg((k ->> 'user')::uuid order by (k ->> 'user')::uuid) from jsonb_array_elements(p_keys) k) then
    return 'people_changed';
  end if;
  insert into ballad.space_keys (space_id, user_id, epoch, sealed)
  select p_space, (k ->> 'user')::uuid, p_from + 1, decode(k ->> 'sealed', 'base64') from jsonb_array_elements(p_keys) k;
  update ballad.spaces set epoch = p_from + 1 where id = p_space;
  perform ballad.tell(p_space, 'people');
  return 'ok';
end $$;

-- What the GM's computer publishes ([{audience, id, sealed: base64, base}]), each written only if `base` is the
-- version that's there (0: none). Answers {written: {"<audience>/<id>": version}, refused: ["<audience>/<id>"]}, or
-- {key_changed: epoch} when the table has a newer key than the batch was sealed with. Only the GM writes: a player's
-- moves are intents, sent live and checked by the GM's computer, never records.
create function ballad.put_records(p_space uuid, p_epoch integer, p_records jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s ballad.spaces;
  r jsonb;
  aud text;
  rid text;
  body bytea;
  base bigint;
  cur bigint;
  was integer;
  added bigint := 0;
  written jsonb := '{}'::jsonb;
  refused jsonb := '[]'::jsonb;
begin
  if not ballad.is_gm(p_space) then
    raise exception 'Only the table''s GM publishes its records' using errcode = '42501';
  end if;
  select * into s from ballad.spaces where id = p_space for update;
  if s.epoch <> p_epoch then
    return jsonb_build_object('key_changed', s.epoch);
  end if;
  if jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records) > ballad.max_batch() then
    raise exception 'Not a batch of records' using errcode = '22023';
  end if;
  for r in select value from jsonb_array_elements(p_records) loop
    aud := r ->> 'audience';
    rid := r ->> 'id';
    -- The table's view, or a player who's been let in. Never the GM's own: what's the GM's alone isn't sent at all.
    if aud is null or (aud <> 'table' and not exists (select 1 from ballad.members m where m.space_id = p_space and m.user_id::text = aud and m.role = 'player' and m.admitted)) then
      raise exception 'Not an audience at this table' using errcode = '22023';
    end if;
    if r ->> 'sealed' is null then
      raise exception 'A record is always sealed' using errcode = '22023';
    end if;
    body := decode(r ->> 'sealed', 'base64');
    base := coalesce((r ->> 'base')::bigint, -1);
    select version, octet_length(x.sealed) into cur, was from ballad.records x where x.space_id = p_space and x.audience = aud and x.id = rid for update;
    if coalesce(cur, 0) <> base then
      refused := refused || to_jsonb(aud || '/' || rid);
      continue;
    end if;
    if cur is null then
      if (select count(*) from ballad.records where space_id = p_space) >= ballad.max_records() then
        raise exception 'Too many records' using errcode = '54000';
      end if;
      insert into ballad.records (space_id, audience, id, sealed, version, epoch) values (p_space, aud, rid, body, 1, p_epoch);
      added := added + octet_length(body);
      written := written || jsonb_build_object(aud || '/' || rid, 1);
    else
      update ballad.records set sealed = body, version = cur + 1, epoch = p_epoch, written_at = now(), transaction_id = pg_current_xact_id()
      where space_id = p_space and audience = aud and id = rid;
      added := added + octet_length(body) - was;
      written := written || jsonb_build_object(aud || '/' || rid, cur + 1);
    end if;
  end loop;
  update ballad.spaces set bytes = bytes + added where id = p_space;
  if s.bytes + added > ballad.max_bytes() then
    raise exception 'This table is full' using errcode = '54000', hint = 'full';
  end if;
  if written <> '{}'::jsonb then
    perform ballad.tell(p_space, 'records');
  end if;
  return jsonb_build_object('written', written, 'refused', refused);
end $$;

-- What changed at a table since `p_cursor` ({t, a, id}: where the last answer ended; null: from the start), for
-- whoever asks: the table's view and their own (the GM: everything published). Changes of a transaction still open
-- wait for the next ask, so nothing is skipped.
create function ballad.pull_records(p_space uuid, p_cursor jsonb default null, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := ballad.signed_in();
  gm boolean;
  out_records jsonb;
  out_cursor jsonb;
begin
  if ballad.role_in(p_space) is null then
    raise exception 'You''re not at this table' using errcode = '42501';
  end if;
  gm := ballad.is_gm(p_space);
  with page as (
    select r.audience, r.id, r.sealed, r.version, r.epoch, r.written_at, r.transaction_id
    from ballad.records r
    where r.space_id = p_space
      and (gm or r.audience = 'table' or r.audience = me::text)
      and r.transaction_id < pg_snapshot_xmin(pg_current_snapshot())
      and (r.transaction_id, r.audience, r.id) > (coalesce(p_cursor ->> 't', '0')::xid8, coalesce(p_cursor ->> 'a', ''), coalesce(p_cursor ->> 'id', ''))
    order by r.transaction_id, r.audience, r.id
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
  )
  select coalesce(jsonb_agg(jsonb_build_object('audience', audience, 'id', id, 'sealed', replace(encode(sealed, 'base64'), E'\n', ''), 'version', version, 'epoch', epoch, 'at', written_at) order by transaction_id, audience, id), '[]'::jsonb),
    (array_agg(jsonb_build_object('t', transaction_id::text, 'a', audience, 'id', id) order by transaction_id desc, audience desc, id desc))[1]
  into out_records, out_cursor
  from page;
  return jsonb_build_object('records', out_records, 'cursor', coalesce(out_cursor, p_cursor));
end $$;

-- ── The live channel: "ballad-table:<space>" ────────────────────────────────
-- Sealed and signed messages, sent and heard by the people a table has let in: the GM's views out, the players'
-- intents in, who's there (presence). A newcomer still waiting, somebody taken out, and everybody else hear nothing.

create function ballad.space_of(p_name text, p_prefix text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_name ~ ('^' || p_prefix || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    then substr(p_name, char_length(p_prefix) + 1, 36)::uuid end
$$;

create policy "Ballad: the table hears its channel" on realtime.messages for select to authenticated
  using (extension in ('broadcast', 'presence') and ballad.role_in(ballad.space_of((select realtime.topic()), 'ballad-table:')) is not null);
create policy "Ballad: the table speaks on its channel" on realtime.messages for insert to authenticated
  with check (extension in ('broadcast', 'presence') and ballad.role_in(ballad.space_of((select realtime.topic()), 'ballad-table:')) is not null);

-- ── Who can call what ───────────────────────────────────────────────────────

revoke execute on all functions in schema ballad from public, anon, authenticated;
grant execute on function
  ballad.role_in(uuid), ballad.is_gm(uuid), ballad.my_spaces(), ballad.joined_spaces(), ballad.space_of(text, text),
  ballad.create_account(uuid, bytea, bytea, bytea, bytea, bytea), ballad.rewrap_account(uuid, bytea), ballad.delete_everything(),
  ballad.create_space(uuid, bytea, bytea), ballad.delete_space(uuid),
  ballad.create_invite(uuid, uuid, text, bytea, integer, integer), ballad.delete_invite(uuid), ballad.peek_invite(text), ballad.accept_invite(text),
  ballad.say_hello(uuid, bytea), ballad.admit(uuid, uuid, integer, bytea), ballad.remove_member(uuid, uuid), ballad.rotate_key(uuid, integer, jsonb),
  ballad.put_records(uuid, integer, jsonb), ballad.pull_records(uuid, jsonb, integer)
  to authenticated;
