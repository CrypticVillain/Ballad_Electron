/**
 * A campaign online (docs/shared-table.md, phase 2), on a cloud in memory
 * (fakeServer.ts): invites, letting people in, the GM's signed roster,
 * what's sealed, catching up, the GM away, taking somebody out, and that
 * nothing a player may not see is ever sent to their computer, sealed or not.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyPrint, makeAccount, openHello, sealHello } from '../../../shared/cloud/seal';
import { changeHolds, viewHolds } from '../../../shared/table/check';
import { inviteLink, inviteParts } from '../../../shared/table/online';
import { tableMessage } from '../../../shared/table/protocol';
import { onlineView, renamed, TABLE_AUDIENCE } from '../referee';
import type { VaultFile } from '../transport';
import { cloudTable } from './fakeTable';
import { FakeTableCloud } from './fakeServer';
import { httpTableServer, serveFakeCloud } from './wire';
import { AWAY_AFTER, peekInvite, TableGuest } from './guest';
import { TableHost } from './host';
import { openRoster, replaces, sealRoster } from './roster';
import { linkKeys, openFile, openKeys, openLiveFrame, openPlayerKey, openSigned, sealCard, type LiveFrame } from './sealing';
import { memoryStore } from './fakeTable';
import { fromBase64 } from '../../../shared/cloud/seal';
import type { Manifest } from '../../../shared/table/media';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const ALI_USER = '33333333-3333-4333-8333-333333333333';

/** The GM's campaign: Sam (online) at it, Ali too; a hidden goblin, a hidden handout, a GM-only roll, whispers to each, the GM's notes. */
const vault = (): VaultFile => ({
  version: 12,
  worlds: {
    w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }, { accountId: ALI_USER }], invites: [{ email: 'secret-friend@example.com', sentAt: '' }], live: { sceneId: 's1' } } as never },
    w2: { id: 'w2', name: 'Another Campaign', section: 'tabletop' },
  },
  boards: { b1: { id: 'b1', worldId: 'w1', title: 'The twist: the abbot is the drowned god' } },
  randomTables: { rt1: { id: 'rt1', worldId: 'w1', name: 'Secret Plot Twists' } },
  entries: { abbot: { id: 'abbot', worldId: 'w1', name: 'The Drowned Abbot', notes: 'Secretly a lich', image: 'abbot.png' } },
  monsters: { gob: { id: 'gob', worldId: 'w1', name: 'Goblin Boss', hp: 21, ac: 17, image: 'gob.png' }, wolf: { id: 'wolf', worldId: 'w1', name: 'Dire Wolf', hp: 37, ac: 14, image: 'wolf.png', actions: [{ name: 'Bite', text: 'Hit: 2d6+3' }] } },
  tableLog: {
    hello: { id: 'hello', worldId: 'w1', accountId: GM.id, text: 'Welcome' },
    toSam: { id: 'toSam', worldId: 'w1', accountId: GM.id, text: 'Sam alone hears this', to: [SAM_USER] },
    toAli: { id: 'toAli', worldId: 'w1', accountId: GM.id, text: 'Psst, Ali: the floor is false', to: [ALI_USER] },
    gmRoll: { id: 'gmRoll', worldId: 'w1', accountId: GM.id, text: 'Secret roll d20: 3', to: [] },
  },
  macros: { m1: { id: 'm1', worldId: 'w1', accountId: GM.id, label: 'GM Smite' }, m2: { id: 'm2', worldId: 'w1', accountId: SAM_USER, label: 'Sam Attack' } },
  tokens: {
    abbotT: { id: 'abbotT', worldId: 'w1', sceneId: 's1', kind: 'npc', refId: 'abbot', x: 50, y: 50, name: 'Hooded Figure' },
    wolfT: { id: 'wolfT', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'wolf', x: 100, y: 100, name: 'Wolf' },
    goblin: { id: 'goblin', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'gob', x: 200, y: 200, hidden: true, name: 'Ambusher' },
    elsewhere: { id: 'elsewhere', worldId: 'w1', sceneId: 's2', kind: 'monster', x: 1, y: 1, name: 'Lurker Below' },
  },
  handouts: { h1: { id: 'h1', worldId: 'w1', sceneId: 's1', name: 'Map', hidden: false, text: 'A map' }, h2: { id: 'h2', worldId: 'w1', sceneId: 's1', name: 'Hidden Letter', hidden: true, text: 'The traitor is Quill' } },
  playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Chapel', pins: [{ id: 'p1', label: 'Trapdoor', gmOnly: true }, { id: 'p2', label: 'Door' }] }, s2: { id: 's2', worldId: 'w1', name: 'The Crypt (secret)' } },
});

const SECRETS = ['Psst, Ali', 'Secret roll', 'Ambusher', 'traitor is Quill', 'Lurker Below', 'Crypt (secret)', 'Trapdoor', 'Secretly a lich', 'Goblin Boss', 'secret-friend@example.com', 'drowned god', 'Secret Plot Twists', 'GM Smite'];

const online = (o: Partial<Parameters<typeof cloudTable>[0]> = {}) => cloudTable({ gm: GM, player: SAM, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER, ...o });

test('the online view: only the shown scene, its tokens and handouts that aren\'t hidden, the chat a player may read; nothing of the GM\'s', () => {
  const table = onlineView(vault(), 'w1', TABLE_AUDIENCE)!;
  assert.deepEqual(Object.keys(table.playScenes!), ['s1']);
  assert.deepEqual((table.playScenes!.s1!.pins as { id: string }[]).map((p) => p.id), ['p2']);
  assert.deepEqual(Object.keys(table.tokens!).sort(), ['abbotT', 'wolfT']);
  assert.deepEqual(Object.keys(table.handouts!), ['h1']);
  assert.deepEqual(Object.keys(table.tableLog!), ['hello']);
  assert.deepEqual(Object.keys(table.macros!), []);
  assert.deepEqual(table.entries, { abbot: { id: 'abbot', worldId: 'w1', name: '', image: 'abbot.png', createdAt: '', updatedAt: '', deletedAt: null } });
  // A creature on the board: its picture alone, not its name, hit points, armor class or actions (players see hit or miss, never the number).
  assert.deepEqual(table.monsters, { wolf: { id: 'wolf', worldId: 'w1', name: '', image: 'wolf.png', createdAt: '', updatedAt: '', deletedAt: null } });
  assert.equal(table.boards, undefined);
  assert.equal(table.randomTables, undefined);
  assert.equal((table.worlds!.w1!.tabletop as { invites?: unknown }).invites, undefined);
  for (const s of SECRETS) assert.ok(!JSON.stringify(table).includes(s), `${s} isn't in the table's view`);
  const sam = onlineView(vault(), 'w1', SAM_USER)!;
  assert.deepEqual(Object.keys(sam.tableLog!).sort(), ['hello', 'toSam']);
  assert.deepEqual(Object.keys(sam.macros!), ['m2']);
  // Nothing hidden yet nothing: no scene shown.
  const v = vault();
  (v.worlds!.w1!.tabletop as { live: unknown }).live = null;
  assert.deepEqual(onlineView(v, 'w1', TABLE_AUDIENCE)!.tokens, {});
  assert.equal(onlineView(v, 'nowhere', TABLE_AUDIENCE), null);
});

test('ids: the GM\'s local account goes by their Monospace one online, and back to a player\'s own', () => {
  assert.deepEqual(renamed({ accountId: 'a', to: ['a', 'b'], n: { a: 1 } }, 'a', 'z'), { accountId: 'z', to: ['z', 'b'], n: { z: 1 } });
});

test('invite links: the secret and the GM\'s key\'s fingerprint, pasted any way', () => {
  const link = inviteLink('A'.repeat(32), 'B'.repeat(25));
  assert.deepEqual(inviteParts(link), { secret: 'A'.repeat(32), print: 'B'.repeat(25) });
  assert.deepEqual(inviteParts(`ballad://join#${'A'.repeat(32)}${'B'.repeat(25)}`), { secret: 'A'.repeat(32), print: 'B'.repeat(25) });
  assert.equal(inviteParts('https://example.com/#nope'), null);
  assert.equal(inviteParts(`https://monospacelabs.dev/ballad/join#${'A'.repeat(32)}`), null, 'without the fingerprint it isn\'t one');
});

test('invites: who\'s inviting comes from the GM\'s signed card, checked against the link; a forged one isn\'t an invite', async () => {
  const t = await online({ admit: false });
  try {
    const link = await t.host.invite('The Sunken Lantern');
    const someone = (await makeAccount('44444444-4444-4444-8444-444444444444')).account;
    const peek = await peekInvite(t.cloud.as(someone.userId), link);
    assert.deepEqual(peek.offer, { gm: 'Gwen', campaign: 'The Sunken Lantern', mine: null });
    // The same link with another key's fingerprint: not the GM's.
    const parts = inviteParts(link)!;
    await assert.rejects(peekInvite(t.cloud.as(someone.userId), inviteLink(parts.secret, (await keyPrint(someone.signPublic)))), /stopped working/);
    // A card the server swapped (made by someone else, with the same secret): refused.
    const forged = await sealCard(someone, parts.secret, peek.space, peek.invite, { ...peek.card, gm: { ...peek.card.gm, name: 'Not Gwen' } });
    t.cloud.invites.get(peek.invite)!.card = forged;
    await assert.rejects(peekInvite(t.cloud.as(someone.userId), link), /stopped working/);
  } finally {
    t.close();
  }
});

test('admitting: a newcomer waits and reads nothing until the GM\'s computer lets them in; then they\'re a player in the campaign', async () => {
  const t = await online({ admit: false });
  try {
    assert.equal(t.guest.state.state, 'waiting');
    await assert.rejects(t.cloud.as(SAM_USER).pullRecords(t.host.space, null), /not at this table/);
    assert.deepEqual(t.host.status().people, []);
    await t.host.upkeep();
    assert.deepEqual(t.host.status().people, [{ user: SAM_USER, name: 'Sam', state: 'in', here: false, watching: false }]);
    // Into the campaign's players on the GM's computer, by name.
    const members = (t.gm.vault.worlds!.w1!.tabletop!.members ?? []) as { accountId: string; name?: string; online?: boolean }[];
    assert.deepEqual(members.find((m) => m.accountId === SAM_USER), { accountId: SAM_USER, name: 'Sam', online: true });
    await t.guest.check();
    await t.settle();
    assert.equal(t.guest.state.state, 'in');
    assert.equal(t.guest.summary().name, 'The Sunken Lantern');
  } finally {
    t.close();
  }
});

test('admitting: a hello that doesn\'t show one of the GM\'s invites isn\'t let in', async () => {
  const t = await online({ admit: false });
  try {
    const link = await t.host.invite('x');
    const eve = (await makeAccount('55555555-5555-4555-8555-555555555555')).account;
    const parts = inviteParts(link)!;
    const peek = await peekInvite(t.cloud.as(eve.userId), link);
    await t.cloud.as(eve.userId).acceptInvite(peek.token);
    // Sealed with the link's key, but without showing the link (its proof): not let in.
    await t.cloud.as(eve.userId).sayHello(peek.space, await sealHello(eve, 'Eve', await linkKeys(parts.secret), peek.space));
    await t.host.upkeep();
    assert.deepEqual(t.host.status().people.map((p) => p.user), [SAM_USER]);
    assert.equal((await t.cloud.as(eve.userId).spaces())[0]!.admitted, false);
    assert.ok(await openHello((await t.cloud.as(GM_USER).members(peek.space)).find((m) => m.user === eve.userId)!.hello!, await linkKeys(parts.secret), peek.space, eve.userId));
  } finally {
    t.close();
  }
});

test('the roster: who\'s at the table, signed by the GM; one signed by anybody else, or older, isn\'t taken', async () => {
  const t = await online();
  try {
    const roster = t.guest.state.roster!;
    assert.deepEqual(roster.members.map((m) => [m.user, m.role, m.name]).sort(), [[GM_USER, 'gm', 'Gwen'], [SAM_USER, 'player', 'Sam']].sort());
    const keys = new Map([[1, new Uint8Array(32)]]);
    const forged = await sealRoster(t.playerAccount, t.host.space, keys, { ...roster, n: 9 });
    assert.equal(await openRoster(forged, keys, t.host.space, t.gmAccount.signPublic), null);
    assert.equal(replaces({ ...roster, n: roster.n - 1 }, roster), false);
    assert.equal(replaces({ ...roster, n: roster.n + 1, members: roster.members.filter((m) => m.role === 'gm') }, roster), false);
  } finally {
    t.close();
  }
});

test('sealing: the server holds only sealed bytes, and a record the GM didn\'t sign doesn\'t open', async () => {
  const t = await online();
  try {
    const rows = [...t.cloud.records.values()].flatMap((m) => [...m.values()]);
    assert.ok(rows.length > 5);
    const all = rows.map((r) => Buffer.from(r.sealed).toString('latin1')).join('') + JSON.stringify(t.cloud.wire);
    // The name as it would be written in a record, with its quotes: three letters alone turn up by chance in sealed bytes.
    for (const s of ['Welcome', 'The Chapel', 'Sunken Lantern', '"Sam"', ...SECRETS]) assert.ok(!all.includes(s), `${s} isn't readable on the server`);
    // Opened with the table's key and checked against another's signing key: refused.
    const table = rows.find((r) => r.audience === 'table')!;
    const keys = await openKeys(t.playerAccount, t.host.space, await t.cloud.as(SAM_USER).keys(t.host.space), t.gmAccount.publicKey);
    assert.equal(await openSigned(table.sealed, keys, { space: t.host.space, id: table.id, epoch: table.epoch }, 'table', t.playerAccount.signPublic), undefined);
  } finally {
    t.close();
  }
});

/** The GM's files (phase 4): the shown scene's map, and pictures of what's hidden (a scene, a token, a handout) and of a whisper to Ali. */
const PICTURES = { shown: '0a0a0a0a-0000-4000-8000-000000000001.png', hiddenScene: '0a0a0a0a-0000-4000-8000-000000000002.png', hiddenToken: '0a0a0a0a-0000-4000-8000-000000000003.png', hiddenHandout: '0a0a0a0a-0000-4000-8000-000000000004.png', toAli: '0a0a0a0a-0000-4000-8000-000000000005.png' };
const picture = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new TextEncoder().encode(`picture ${n} `.repeat(50))]);

test('nothing hidden is ever sent to a player: not a hidden token, a GM-only roll, a whisper to someone else, a creature\'s armor class, or a hidden thing\'s picture, sealed or not', async () => {
  const v = vault();
  const set = (collection: string, id: string, image: string) => ((v[collection] as Record<string, Record<string, unknown>>)[id]!.image = image);
  set('playScenes', 's1', PICTURES.shown);
  set('playScenes', 's2', PICTURES.hiddenScene);
  set('tokens', 'goblin', PICTURES.hiddenToken);
  set('handouts', 'h2', PICTURES.hiddenHandout);
  set('tableLog', 'toAli', PICTURES.toAli);
  const gmFiles = new Map(Object.values(PICTURES).map((n, i) => [n, picture(i)]));
  const t = await online({ gmVault: v, media: { gm: gmFiles, player: new Map() } });
  try {
    // Ali joins too: what's theirs alone is published for them, sealed with their own key.
    const ali = (await makeAccount(ALI_USER)).account;
    const link = await t.host.invite('x');
    const aliGuest = await TableGuest.join({ server: t.cloud.as(ALI_USER), account: ali, name: 'Ali', local: 'ali-local', keep: () => {}, show: () => {}, store: memoryStore(new Map()) }, link);
    await t.host.upkeep();
    await aliGuest.check();
    // The GM plays on: a whisper to Ali, a GM-only roll, the hidden goblin moves.
    t.gm.side.send(GM.id, [
      { collection: 'tableLog', id: 'toAli2', record: { id: 'toAli2', worldId: 'w1', accountId: GM.id, text: 'Psst, Ali: again', to: [ALI_USER] } },
      { collection: 'tableLog', id: 'gmRoll2', record: { id: 'gmRoll2', worldId: 'w1', accountId: GM.id, text: 'Secret roll d100: 99', to: [] } },
      { collection: 'tokens', id: 'goblin', record: { ...(t.gm.vault.tokens as Record<string, object>).goblin, x: 400 } },
    ]);
    // Sam attacks the wolf (AC 14) and the hidden goblin (AC 17), whose id their computer can't know but might guess: the GM's computer works out the hits.
    t.player.side.send(GM_USER, [{ collection: 'tableLog', id: 'swing', record: { id: 'swing', worldId: 'w1', accountId: SAM.id, kind: 'card', text: '', card: { kind: 'attack', title: 'Longsword', rolls: [{ label: 'To Hit', total: 15, natural: 10 }], targets: [{ tokenId: 'wolfT', name: 'Wolf', ac: null }, { tokenId: 'goblin', name: '?', ac: null }] } } }]);
    // The GM's own attack on Sam's... the wolf's bite, with the AC the GM's window knows.
    t.gm.side.send(GM.id, [{ collection: 'tableLog', id: 'bite', record: { id: 'bite', worldId: 'w1', accountId: GM.id, kind: 'card', text: '', card: { kind: 'attack', title: 'Bite', rolls: [{ label: 'To Hit', total: 12, natural: 5 }], targets: [{ tokenId: 'abbotT', name: 'Hooded Figure', ac: 17 }] } } }]);
    await t.settle();
    const gmSwing = (t.gm.vault.tableLog as Record<string, { card: { targets: { ac: number; hits: string[] }[] } }>).swing!.card.targets;
    // (Against what Sam can see: the hidden goblin tells them nothing, not even by a miss.)
    assert.deepEqual(gmSwing.map((x) => [x.ac, x.hits]), [[14, ['hit']], [null, [null]]], 'worked out on the GM\'s computer');
    await aliGuest.pull();
    await aliGuest.settle();
    assert.ok(JSON.stringify(aliGuest.vault()).includes('Psst, Ali: again'), 'Ali has their whisper');
    // Everything Sam's computer could ever be sent: every record Sam may pull, every live message on the channel.
    const reach = t.cloud.reachable(SAM_USER);
    const keys = await openKeys(t.playerAccount, t.host.space, await t.cloud.as(SAM_USER).keys(t.host.space), t.gmAccount.publicKey);
    const own = new Map([[1, Buffer.from(t.guest.state.own!, 'base64') as unknown as Uint8Array<ArrayBuffer>]]);
    const opened: unknown[] = [];
    for (const r of reach.records) {
      const said = (await openSigned(r.sealed, keys, { space: t.host.space, id: r.id, epoch: r.epoch }, r.audience, t.gmAccount.signPublic)) ?? (await openSigned(r.sealed, own, { space: t.host.space, id: r.id, epoch: 1 }, r.audience, t.gmAccount.signPublic));
      if (said !== undefined) opened.push(said);
    }
    for (const frame of reach.live) for (const k of [keys, own]) opened.push(await openLiveFrame(frame as LiveFrame, k, t.host.space, 'view', t.gmAccount.signPublic));
    // And what's for Ali alone is out of Sam's reach on the server, and wouldn't open with anything Sam has.
    assert.ok(reach.records.every((r) => r.audience === 'table' || r.audience === SAM_USER));
    const aliRows = [...t.cloud.records.values()].flatMap((m) => [...m.values()]).filter((r) => r.audience === ALI_USER);
    assert.ok(aliRows.length > 0);
    for (const r of aliRows) {
      assert.equal(await openSigned(r.sealed, own, { space: t.host.space, id: r.id, epoch: 1 }, r.audience, t.gmAccount.signPublic), undefined);
      // (Ali's own key comes sealed with the table's, and inside, sealed from the GM to Ali: Sam can't open that.)
      const outer = (await openSigned(r.sealed, keys, { space: t.host.space, id: r.id, epoch: r.epoch }, r.audience, t.gmAccount.signPublic)) as { type?: string; sealed?: string } | undefined;
      if (outer) {
        assert.equal(outer.type, 'player-key');
        assert.equal(await openPlayerKey(t.playerAccount, t.gmAccount.publicKey, Buffer.from(outer.sealed!, 'base64'), t.host.space), null);
      }
    }
    const text = JSON.stringify(opened) + JSON.stringify(t.guest.vault()) + JSON.stringify(t.kept.guest);
    assert.ok(text.includes('Sam alone hears this'), 'Sam has their own whisper');
    assert.ok(text.includes('Hooded Figure'), 'and the table');
    for (const s of [...SECRETS, 'Psst, Ali: again', 'd100: 99']) assert.ok(!text.includes(s), `${s} never reaches Sam`);
    // No armor class: not the wolf's, the goblin's, or the one on the GM's card; hit or miss instead.
    assert.ok(text.includes('"hits":["hit"]'), 'Sam sees hit or miss');
    for (const ac of ['"ac":14', '"ac":17']) assert.ok(!text.includes(ac), `${ac} never reaches Sam`);
    // Files: what's hidden is never uploaded at all; Ali's whisper's picture is, for Ali alone. Sam can't read it at
    // the table, and with every key Sam has, nothing of Sam's reach opens to a hidden thing's picture or Ali's.
    await t.settle();
    assert.equal(t.cloud.files.size, 2, 'the shown map, and Ali’s picture: nothing hidden');
    assert.ok([...t.cloud.files.keys()].some((k) => k.includes(`/${ALI_USER}/`)));
    const fileKeys = (opened as { changes?: { collection: string; record: Manifest | null }[] }[]).flatMap((m) => m?.changes ?? []).filter((c) => c.collection === 'media' && c.record?.k).map((c) => fromBase64(c.record!.k!)!);
    assert.ok(fileKeys.length >= 1, 'Sam has the shown map’s key');
    const secretBytes = [PICTURES.hiddenScene, PICTURES.hiddenToken, PICTURES.hiddenHandout, PICTURES.toAli].map((n) => Buffer.from(gmFiles.get(n)!).toString('hex'));
    for (const f of reach.files) {
      assert.notEqual(f.audience, ALI_USER, 'Ali’s file is out of Sam’s reach');
      for (const k of fileKeys) {
        const plain = await openFile(k, f.sealed, f.space, f.name);
        if (plain) assert.ok(!secretBytes.includes(Buffer.from(plain).toString('hex')));
      }
    }
    const alisFile = [...t.cloud.files.keys()].find((k) => k.includes(`/${ALI_USER}/`))!.split('/')[2]!;
    await assert.rejects(t.cloud.as(SAM_USER).getFile(t.host.space, { audience: ALI_USER, name: alisFile }), /Not yours/);
    for (const hidden of [PICTURES.hiddenScene, PICTURES.hiddenToken, PICTURES.hiddenHandout, PICTURES.toAli]) assert.ok(!text.includes(hidden), `nothing is said to Sam of ${hidden}`);
    aliGuest.close();
  } finally {
    t.close();
  }
});

test('catching up: a player who was away gets what changed from where they were; live, only what\'s new is taken', async () => {
  const t = await online();
  try {
    t.guest.close();
    t.gm.side.send(GM.id, [{ collection: 'tableLog', id: 'late', record: { id: 'late', worldId: 'w1', accountId: GM.id, text: 'You missed this' } }]);
    await t.host.settle();
    // Back, from what this computer kept.
    const shown: unknown[] = [];
    const back = new TableGuest({ server: t.cloud.as(SAM_USER), account: t.playerAccount, name: 'Sam', local: SAM.id, keep: () => {}, show: (c) => shown.push(...c) }, JSON.parse(JSON.stringify(t.kept.guest)));
    await back.check();
    await back.settle();
    assert.deepEqual(shown.map((c) => (c as { id: string }).id), ['late'], 'only what changed while away');
    assert.equal(((back.vault().tableLog as Record<string, { text: string }>).late)!.text, 'You missed this');
    // A live message heard twice (handed back by the server) is taken once.
    const frame = t.cloud.wire.filter((w) => w.event === 'view').at(-1)!;
    shown.length = 0;
    for (const l of t.cloud.listening.get(t.host.space) ?? []) if (l.user === SAM_USER) l.heard({ event: 'view', payload: frame.payload as Record<string, unknown> });
    await back.settle();
    assert.equal(shown.length, 0);
    back.close();
  } finally {
    t.close();
  }
});

test('the GM away: a player sees the last published state, and that the GM isn\'t here; back, it\'s said', async () => {
  let clock = Date.now();
  // (The table is being played: its computer says it's here every 10 s, and is away after 25 s without.)
  const t = await online({ playing: true });
  try {
    const shown: unknown[] = [];
    const g = new TableGuest({ server: t.cloud.as(SAM_USER), account: t.playerAccount, name: 'Sam', local: SAM.id, keep: () => {}, show: (c) => shown.push(...c), now: () => clock }, JSON.parse(JSON.stringify(t.kept.guest)));
    await g.check();
    t.host.beat();
    await new Promise((r) => setTimeout(r, 30));
    await g.settle();
    assert.equal(g.gmHere(), true);
    // The GM's Ballad closes: nothing more is said.
    t.host.close();
    clock += AWAY_AFTER + 1000;
    assert.equal(g.gmHere(), false);
    assert.equal(g.summary().gmHere, false);
    assert.ok((g.vault().tableLog as Record<string, unknown>).hello, 'the table as the GM left it');
    // Back: what changed meanwhile is published, and the GM is here again.
    // (The table's view and the players' own: the referee's own records, the campaign as the table keeps it, change with it.)
    const versions = () => new Map([...t.cloud.records.get(t.host.space)!].filter(([k]) => !k.startsWith('referee/')).map(([k, r]) => [k, r.version]));
    const before = versions();
    const again = await TableHost.resume({ server: t.cloud.as(GM_USER), account: t.gmAccount, name: 'Gwen', local: GM.id, vault: () => ({ ...t.gm.vault, tableLog: { ...(t.gm.vault.tableLog as object), back: { id: 'back', worldId: 'w1', accountId: GM.id, text: 'Back again' } } }), mine: () => {}, keep: () => {}, now: () => clock }, t.kept.host!);
    await again.settle();
    await g.pull();
    await new Promise((r) => setTimeout(r, 30));
    await g.settle();
    assert.equal(g.gmHere(), true);
    assert.ok((g.vault().tableLog as Record<string, unknown>).back);
    // Only what changed was written: nothing else written again (what was there read back first).
    const after = versions();
    assert.deepEqual([...after].filter(([k, v]) => before.has(k) && before.get(k) !== v), []);
    assert.equal(after.size, before.size + 1);
    again.close();
    g.close();
  } finally {
    t.close();
  }
});

test('taken out: off the table, the table gets a new key, and nothing after opens for them', async () => {
  const t = await online();
  try {
    const world = t.gm.vault.worlds!.w1!;
    t.gm.saved([{ collection: 'worlds', id: 'w1', record: { ...world, tabletop: { ...world.tabletop, members: (world.tabletop!.members ?? []).filter((m) => m.accountId !== SAM_USER) } } }]);
    await t.host.upkeep();
    await t.settle();
    assert.equal(t.cloud.spaces.get(t.host.space)!.epoch, 2);
    assert.deepEqual(t.host.status().people, []);
    await t.guest.check();
    assert.equal(t.guest.state.state, 'out');
    await assert.rejects(t.cloud.as(SAM_USER).pullRecords(t.host.space, null), /not at this table/);
  } finally {
    t.close();
  }
});

test('what comes in is checked: shapes, ids, files, the audience', () => {
  assert.equal(changeHolds({ collection: 'tokens', id: 't', record: { id: 't', worldId: 'w1', sceneId: 's', x: 1, y: 2 } }, 'w1'), true);
  assert.equal(changeHolds({ collection: 'tokens', id: 't', record: { id: 't', worldId: 'w2', sceneId: 's', x: 1, y: 2 } }, 'w1'), false, 'another campaign');
  assert.equal(changeHolds({ collection: 'tokens', id: 't', record: { id: 't', worldId: 'w1', sceneId: 's', x: 1, y: 2, image: '../../vault.json' } }, 'w1'), false, 'a path');
  assert.equal(changeHolds({ collection: 'boards', id: 'b', record: { id: 'b' } }, 'w1'), false, 'not shown online');
  assert.equal(changeHolds({ collection: 'tableLog', id: '../x', record: null }, 'w1'), false);
  assert.equal(changeHolds(JSON.parse('{"collection":"pcs","id":"p","record":{"id":"p","worldId":"w1","__proto__":{"x":1}}}'), 'w1'), false);
  assert.equal(viewHolds(tableMessage({ type: 'records', to: 'table', changes: [] }), 'someone', 'w1'), false, 'for someone else');
});

test('over HTTP (wire.ts, as the end-to-end tests run two copies of Ballad): joined, let in, and what the GM says arrives live', async () => {
  const cloud = new FakeTableCloud();
  const served = await serveFakeCloud(cloud);
  const [gm, sam] = await Promise.all([makeAccount(GM_USER), makeAccount(SAM_USER)]);
  let records: VaultFile = vault();
  const host = await TableHost.start({ server: httpTableServer(served.url, GM_USER), account: gm.account, name: 'Gwen', local: GM.id, vault: () => records, mine: () => {}, keep: () => {} }, 'w1');
  const shown: { id: string }[] = [];
  const guest = await TableGuest.join({ server: httpTableServer(served.url, SAM_USER), account: sam.account, name: 'Sam', local: SAM.id, keep: () => {}, show: (c) => shown.push(...c) }, await host.invite('The Sunken Lantern'));
  try {
    await host.upkeep();
    await guest.check();
    await guest.settle();
    assert.equal(guest.state.state, 'in');
    assert.ok((guest.vault().tableLog as Record<string, unknown>).hello);
    shown.length = 0;
    records = { ...records, tableLog: { ...(records.tableLog as object), live: { id: 'live', worldId: 'w1', accountId: GM.id, text: 'Heard live' } } };
    host.changed([{ collection: 'tableLog', id: 'live', record: (records.tableLog as Record<string, unknown>).live }]);
    await host.settle();
    for (let i = 0; i < 50 && !shown.some((c) => c.id === 'live'); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(shown.some((c) => c.id === 'live'), 'live, over the wire');
  } finally {
    host.close();
    guest.close();
    await served.close();
  }
});
