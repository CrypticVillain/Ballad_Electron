-- Ballad's cloud: who can read, write and hear what (cloud/ballad.sql). Like Libretto's cloud/libretto_security.test.sql.
-- Runs against a local database with ballad.sql in it (`supabase test db` once the migration is in the suite's
-- supabase/migrations; before that, both files through psql in one transaction: docs/shared-table.md, Testing).
-- Everything is rolled back afterwards.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ── What nobody gets ────────────────────────────────────────────────────────

select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'ballad' and c.relkind in ('r', 'p') and not c.relrowsecurity $$,
  'every table has Row Level Security on');
select is_empty(
  $$ select c.relname || ' ' || p.privilege_type from pg_class c join pg_namespace n on n.oid = c.relnamespace
     cross join lateral aclexplode(c.relacl) p join pg_roles r on r.oid = p.grantee
     where n.nspname = 'ballad' and c.relkind = 'r' and r.rolname in ('anon', 'authenticated') and (p.privilege_type <> 'SELECT' or r.rolname = 'anon') $$,
  'nobody is let write to a table directly, and nobody signed out can read one');
select is_empty(
  $$ select c.relname || '.' || a.attname from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
     where n.nspname = 'ballad' and c.relname = 'invites' and a.attname in ('token_hash', 'sealed_card') and has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT') $$,
  'an invite’s token hash and sealed card are never read back, even by the GM');
select is(has_schema_privilege('anon', 'ballad', 'usage'), false, 'people not signed in can’t reach the schema');
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ballad' and has_function_privilege('anon', p.oid, 'execute') $$,
  'nor call any of its functions');
select is_empty(
  $$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ballad' and p.proname in ('tell', 'signed_in') and has_function_privilege('authenticated', p.oid, 'execute') $$,
  'nobody calls the inner functions');

-- Gwen runs a table; Pip and Quinn are invited to it; Sly never is.
insert into auth.users (id, email, raw_user_meta_data, aud, role) values
  ('11111111-1111-1111-1111-111111111111', 'gwen@example.com', '{}', 'authenticated', 'authenticated'),
  ('22222222-2222-2222-2222-222222222222', 'pip@example.com', '{}', 'authenticated', 'authenticated'),
  ('33333333-3333-3333-3333-333333333333', 'quinn@example.com', '{}', 'authenticated', 'authenticated'),
  ('44444444-4444-4444-4444-444444444444', 'sly@example.com', '{}', 'authenticated', 'authenticated');

-- Shorthands.
create schema t;
create function t.k(n integer) returns bytea language sql as $$ select decode(repeat('ab', n), 'hex') $$;
create function t.hash(t text) returns text language sql as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
create function t.rec(aud text, i text, body text, base integer) returns jsonb language sql as
  $$ select jsonb_build_array(jsonb_build_object('audience', aud, 'id', repeat(i, 32), 'sealed', encode(convert_to(rpad(body, 40, '.'), 'UTF8'), 'base64'), 'base', base)) $$;
create function t.as_user(id text) returns void language sql as
  $$ select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true) $$;
-- What the live channel shows whoever's asking, on a table's topic (Realtime sets the topic as somebody joins).
create function t.hears(space text) returns integer language plpgsql as
  $$ begin perform set_config('realtime.topic', 'ballad-table:' || space, true); return (select count(*)::int from realtime.messages); end $$;
create function t.speaks(space text) returns boolean language plpgsql as $$
begin
  perform set_config('realtime.topic', 'ballad-table:' || space, true);
  insert into realtime.messages (topic, extension, event, payload, private) values ('ballad-table:' || space, 'broadcast', 'sealed', '{}', true);
  return true;
exception when insufficient_privilege then
  return false;
end $$;
grant usage on schema t to authenticated;

-- ── Gwen sets up her key and her table ──────────────────────────────────────

set local role authenticated;
select t.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select ballad.create_space('a0000000-0000-0000-0000-000000000001', t.k(90)) $$, '42501', null, 'no table before there’s a key');
select throws_ok($$ select ballad.create_account('a1000000-0000-0000-0000-000000000001', t.k(61), t.k(65), t.k(150), null, t.k(150)) $$, '23502', null, 'an account has a signing key');
select is(ballad.create_account('a1000000-0000-0000-0000-000000000001', t.k(61), t.k(65), t.k(150), t.k(65), t.k(150)), 'ok', 'a key is made');
select is(ballad.create_account('a1000000-0000-0000-0000-000000000002', t.k(61), t.k(65), t.k(150), t.k(65), t.k(150)), 'exists', 'once');
select is(ballad.rewrap_account('a1000000-0000-0000-0000-000000000001', t.k(62)), true, 'a new recovery key seals the same account key');
select is(ballad.rewrap_account('a1000000-0000-0000-0000-000000000009', t.k(62)), false, 'not for a key that isn’t hers');
select is(ballad.create_space('a0000000-0000-0000-0000-000000000001', t.k(90), t.k(90)), 'ok', 'a campaign’s table');
select is(ballad.create_space('a0000000-0000-0000-0000-000000000001', t.k(90)), 'exists', 'made once');
select is((select role::text || ' ' || admitted from ballad.members), 'gm true', 'she’s its GM');
select throws_ok($$ insert into ballad.members (space_id, user_id, role, admitted) values ('a0000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'player', true) $$, '42501', null, 'members can’t be written directly');
select throws_ok($$ update ballad.spaces set epoch = 9 $$, '42501', null, 'nor tables');
select throws_ok($$ insert into ballad.space_keys values ('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 2, t.k(90)) $$, '42501', null, 'nor keys');
select throws_ok($$ update ballad.accounts set sign_public = t.k(65) $$, '42501', null, 'nor an account');
select throws_ok($$ insert into ballad.records (space_id, audience, id, sealed, version, epoch) values ('a0000000-0000-0000-0000-000000000001', 'table', repeat('a', 32), t.k(40), 1, 1) $$, '42501', null, 'nor records');
select throws_ok($$ select token_hash from ballad.invites $$, '42501', null, 'an invite’s hash can’t be read');

-- Records, per audience, with versions.
select is(ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('table', 'a', 'scene', 0)) -> 'written' ->> ('table/' || repeat('a', 32)), '1', 'the table’s view: a new record is version 1');
select is(ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('table', 'a', 'scene two', 1)) -> 'written' ->> ('table/' || repeat('a', 32)), '2', 'a change to it is 2');
select is(ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('table', 'a', 'stale', 1)) -> 'refused', jsonb_build_array('table/' || repeat('a', 32)), 'a change made from an older one is refused');
select is((select convert_from(sealed, 'UTF8') from ballad.records where id = repeat('a', 32)), rpad('scene two', 40, '.'), 'and what’s there stays');
select is((select bytes from ballad.spaces), 40::bigint, 'the bytes are counted');
select is(ballad.put_records('a0000000-0000-0000-0000-000000000001', 2, t.rec('table', 'b', 'x', 0)), '{"key_changed": 1}', 'sealed with another key: told which is in use');
select throws_ok($$ select ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('22222222-2222-2222-2222-222222222222', 'b', 'whisper', 0)) $$, '22023', null, 'nothing for somebody who isn’t at the table');
select throws_ok($$ select ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('11111111-1111-1111-1111-111111111111', 'b', 'my notes', 0)) $$, '22023', null, 'nor for the GM alone: what’s hers alone isn’t sent');
select throws_ok($$ select ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('everyone', 'b', 'x', 0)) $$, '22023', null, 'nor any other audience');
select throws_ok($$ select ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, jsonb_set(t.rec('table', 'b', 'x', 0), '{0,id}', '"the-dragon-is-a-mimic"')) $$, '23514', null, 'an id that isn’t a hash is refused');
select throws_ok($$ select ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, jsonb_set(t.rec('table', 'b', 'x', 0), '{0,sealed}', 'null')) $$, '22023', null, 'so is a record with nothing sealed in it');
select is(ballad.create_invite('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', t.hash('come and play'), t.k(90), 7, 2), 'ok', 'an invite link, for two');
select is((select count(*)::int from ballad.invites), 1, 'which the GM sees');
select ok(t.hears('a0000000-0000-0000-0000-000000000001') > 0, 'the GM hears her table’s channel');
select ok(t.speaks('a0000000-0000-0000-0000-000000000001'), 'and speaks on it');

-- ── Sly, signed in, with no invite ──────────────────────────────────────────

select t.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from ballad.spaces) + (select count(*)::int from ballad.members) + (select count(*)::int from ballad.records) + (select count(*)::int from ballad.space_keys) + (select count(id)::int from ballad.invites) + (select count(*)::int from ballad.accounts), 0, 'a stranger sees nothing at all');
select is(t.hears('a0000000-0000-0000-0000-000000000001'), 0, 'hears nothing on the table’s channel');
select is(t.speaks('a0000000-0000-0000-0000-000000000001'), false, 'and can’t speak on it');
select throws_ok($$ select ballad.pull_records('a0000000-0000-0000-0000-000000000001') $$, '42501', null, 'can’t pull');
select throws_ok($$ select ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('table', 'b', 'x', 0)) $$, '42501', null, 'can’t publish');
select throws_ok($$ select ballad.accept_invite('come and play') $$, '42501', null, 'joins nothing before having a key');
select throws_ok($$ select ballad.create_invite('c0000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', t.hash('mine'), t.k(90)) $$, '42501', null, 'can’t invite to another’s table');
select throws_ok($$ select ballad.admit('a0000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 1, t.k(90)) $$, '42501', null, 'nor let himself in');
select throws_ok($$ select ballad.remove_member('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111') $$, '42501', null, 'nor take anyone out');
select throws_ok($$ select ballad.rotate_key('a0000000-0000-0000-0000-000000000001', 1, '[]') $$, '42501', null, 'nor change the key');
select is(ballad.delete_invite('c0000000-0000-0000-0000-000000000001'), false, 'nor stop the invite');
select is(ballad.delete_space('a0000000-0000-0000-0000-000000000001'), false, 'nor delete the table');
select is(ballad.peek_invite('come and play') ->> 'owner', '11111111-1111-1111-1111-111111111111', 'an invite’s link says whose table it is (to anyone holding it)');

-- ── Pip joins, and waits to be let in ───────────────────────────────────────

select t.as_user('22222222-2222-2222-2222-222222222222');
select is(ballad.create_account('b1000000-0000-0000-0000-000000000001', t.k(61), t.k(65), t.k(150), t.k(65), t.k(150)), 'ok', 'Pip makes a key');
select is(ballad.peek_invite('come and play') - 'card' - 'invite', '{"space": "a0000000-0000-0000-0000-000000000001", "owner": "11111111-1111-1111-1111-111111111111", "mine": null}'::jsonb, 'sees whose table it is before joining');
select ok(ballad.peek_invite('come and play') ? 'card', 'and who’s inviting, sealed with the link’s secret');
select is(ballad.peek_invite('made up'), null, 'a made-up invite is nothing');
select is((select count(*)::int from ballad.members), 0, 'peeking joins nothing');
select is(ballad.accept_invite('come and play') ->> 'mine', 'waiting', 'joins, waiting to be let in');
select is(ballad.accept_invite('come and play') ->> 'mine', 'waiting', 'joining again changes nothing');
select is((select count(*)::int from ballad.spaces), 1, 'a newcomer sees the table');
select is((select array_agg(user_id::text) from ballad.members), array['22222222-2222-2222-2222-222222222222'], 'and only themselves at it');
select is((select count(*)::int from ballad.records), 0, 'reads nothing of it');
select is((select count(*)::int from ballad.space_keys), 0, 'has no key of it');
select is(t.hears('a0000000-0000-0000-0000-000000000001'), 0, 'hears nothing on its channel');
select is(t.speaks('a0000000-0000-0000-0000-000000000001'), false, 'and can’t speak on it');
select throws_ok($$ select ballad.pull_records('a0000000-0000-0000-0000-000000000001') $$, '42501', null, 'can’t pull');
select throws_ok($$ select ballad.admit('a0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 1, t.k(90)) $$, '42501', null, 'can’t let himself in');
select lives_ok($$ select ballad.say_hello('a0000000-0000-0000-0000-000000000001', t.k(80)) $$, 'says hello, for the GM’s computer to check');

-- ── Gwen lets Pip in ────────────────────────────────────────────────────────

select t.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*)::int from ballad.members where not admitted and octet_length(hello) = 80), 1, 'the GM sees the newcomer waiting, with their hello');
select is((select uses from ballad.invites), 1, 'the invite was used once');
select is(ballad.admit('a0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 2, t.k(90)), 'key_changed', 'only with the key in use');
select throws_ok($$ select ballad.admit('a0000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 1, t.k(90)) $$, 'P0002', null, 'and only somebody who joined');
select is(ballad.admit('a0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 1, t.k(91)), 'ok', 'Pip is let in, with his copy of the key');
select is(ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('22222222-2222-2222-2222-222222222222', 'c', 'for pip', 0)) -> 'refused', '[]', 'a record for Pip alone');

select t.as_user('22222222-2222-2222-2222-222222222222');
select is((select array_agg(audience order by audience) from ballad.records), array['22222222-2222-2222-2222-222222222222', 'table'], 'Pip reads the table’s view and his own');
select is((select count(*)::int from ballad.members), 2, 'sees who’s at the table');
select is((select octet_length(sealed) from ballad.space_keys), 91, 'has his own copy of the key, and nobody else’s');
select is((select count(id)::int from ballad.invites), 0, 'never sees the invites');
select ok(t.hears('a0000000-0000-0000-0000-000000000001') > 0, 'hears the table’s channel');
select ok(t.speaks('a0000000-0000-0000-0000-000000000001'), 'and speaks on it (his intents, sealed)');
select is(t.hears('a0000000-0000-0000-0000-000000000009'), 0, 'but no other table’s');
select is(jsonb_array_length(ballad.pull_records('a0000000-0000-0000-0000-000000000001') -> 'records'), 0, 'pulls (changes of a transaction still open wait)');
select throws_ok($$ select ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('table', 'd', 'x', 0)) $$, '42501', null, 'a player publishes nothing: his moves are intents, checked by the GM’s computer');
select throws_ok($$ select ballad.create_invite('c0000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-000000000001', t.hash('pip asks'), t.k(90)) $$, '42501', null, 'invites nobody');
select throws_ok($$ select ballad.rotate_key('a0000000-0000-0000-0000-000000000001', 1, '[]') $$, '42501', null, 'changes no key');
select throws_ok($$ select ballad.remove_member('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111') $$, '42501', null, 'takes nobody out');
select is(ballad.delete_space('a0000000-0000-0000-0000-000000000001'), false, 'and can’t delete the table');

-- ── Quinn joins too; each player reads only their own ───────────────────────

select t.as_user('33333333-3333-3333-3333-333333333333');
select is(ballad.create_account('b1000000-0000-0000-0000-000000000002', t.k(61), t.k(65), t.k(150), t.k(65), t.k(150)), 'ok', 'Quinn makes a key');
select is(ballad.accept_invite('come and play') ->> 'mine', 'waiting', 'and joins');
select t.as_user('11111111-1111-1111-1111-111111111111');
select is(ballad.admit('a0000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 1, t.k(92)), 'ok', 'Quinn is let in');
select is(ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('33333333-3333-3333-3333-333333333333', 'c', 'for quinn', 0)) -> 'refused', '[]', 'a whisper to Quinn (the same record id as Pip’s is another record)');
select is((select count(*)::int from ballad.records), 3, 'the GM reads everything published');
select t.as_user('33333333-3333-3333-3333-333333333333');
select is((select array_agg(convert_from(sealed, 'UTF8') order by audience) from ballad.records), array[rpad('for quinn', 40, '.'), rpad('scene two', 40, '.')], 'Quinn reads the table’s view and his own');
select t.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from ballad.records where audience = '33333333-3333-3333-3333-333333333333'), 0, 'and Pip never reads Quinn’s');

-- An invite stops working after its uses.
select t.as_user('44444444-4444-4444-4444-444444444444');
select is(ballad.create_account('b1000000-0000-0000-0000-000000000003', t.k(61), t.k(65), t.k(150), t.k(65), t.k(150)), 'ok', 'Sly makes a key');
select is(ballad.peek_invite('come and play'), null, 'an invite used up says nothing');
select throws_ok($$ select ballad.accept_invite('come and play') $$, 'P0002', null, 'and lets nobody else join');

-- ── Taken out, a new key, leaving ───────────────────────────────────────────

select t.as_user('11111111-1111-1111-1111-111111111111');
select is(ballad.remove_member('a0000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333'), true, 'the GM takes Quinn out');
select is((select count(*)::int from ballad.records where audience = '33333333-3333-3333-3333-333333333333'), 0, 'what was published for him alone goes');
select is(ballad.rotate_key('a0000000-0000-0000-0000-000000000001', 1, jsonb_build_array(jsonb_build_object('user', '11111111-1111-1111-1111-111111111111', 'sealed', encode(t.k(90), 'base64')))), 'people_changed', 'a new key goes to everyone still at the table, or to nobody');
select is(ballad.rotate_key('a0000000-0000-0000-0000-000000000001', 1, jsonb_build_array(
  jsonb_build_object('user', '11111111-1111-1111-1111-111111111111', 'sealed', encode(t.k(90), 'base64')),
  jsonb_build_object('user', '22222222-2222-2222-2222-222222222222', 'sealed', encode(t.k(93), 'base64')))), 'ok', 'a new key for the GM and Pip');
select is(ballad.rotate_key('a0000000-0000-0000-0000-000000000001', 1, '[]'), 'key_changed', 'once');
select is(ballad.put_records('a0000000-0000-0000-0000-000000000001', 1, t.rec('table', 'a', 'old key', 2)), '{"key_changed": 2}', 'nothing is published with the old key');
select is(ballad.remove_member('a0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111'), false, 'the GM can’t leave her own table');

select t.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*)::int from ballad.spaces) + (select count(*)::int from ballad.records) + (select count(*)::int from ballad.space_keys), 0, 'Quinn, taken out, reads nothing');
select is(t.hears('a0000000-0000-0000-0000-000000000001'), 0, 'hears nothing');
select is(t.speaks('a0000000-0000-0000-0000-000000000001'), false, 'and can’t speak on the channel');

select t.as_user('22222222-2222-2222-2222-222222222222');
select is((select array_agg(epoch order by epoch) from ballad.space_keys), array[1, 2], 'Pip has the new key too');
select is(ballad.remove_member('a0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222'), true, 'and leaves by himself');
select is((select count(*)::int from ballad.records), 0, 'then reads nothing');

-- ── Starting over, and a deleted account ────────────────────────────────────

select t.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$ select ballad.delete_everything() $$, 'Gwen starts over');
select is((select count(*)::int from ballad.spaces) + (select count(*)::int from ballad.accounts), 0, 'her table and her key are gone');
reset role;
select is((select count(*)::int from ballad.records where space_id = 'a0000000-0000-0000-0000-000000000001'), 0, 'and everything at the table with it');
delete from auth.users where id = '44444444-4444-4444-4444-444444444444';
select is((select count(*)::int from ballad.accounts where user_id = '44444444-4444-4444-4444-444444444444'), 0, 'a deleted Monospace account takes its Ballad key with it');

select * from finish();
rollback;
