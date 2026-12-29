/**
 * A Co-GM runs the table (docs/shared-table.md, "A Co-GM runs the table"), on a cloud in memory (fakeServer.ts), some
 * of it on its slow, lossy network:
 *
 *   - a Co-GM's computer lets a player in while the GM's is away (their key and the list by the GM's grant), and the
 *     GM's, back, looks at who was let in, signs the list itself and carries on; somebody whose hello doesn't show the
 *     keys the Co-GM's computer wrote down is taken off
 *   - a Co-GM named no longer: the list and the key they'd sign afterwards are refused by the players
 *   - what a Co-GM can't do (make a Co-GM, remove the GM, change who the GM is, take a player off unless the GM's
 *     Table Settings say so): refused by the server, and by the players
 *   - a Co-GM's files: put at the table from their computer when it runs it (in the GM's room, within its limits), and
 *     through the computer that runs it otherwise
 *   - a Co-GM's changes as intents, judged with the GM's rights at the table, except what's the GM's alone
 *   - the GM's own change kept aside when their computer loses the table, taken once by the one that runs it now
 *   - a big record kept in parts: whole after a take-over, and as it was when a write of it never finished
 *
 * Phase 9 (the Co-GM's remaining gaps):
 *
 *   - what a Co-GM deletes (what a session puts on the table, and what a Co-GM made there; with the GM's Undo) and
 *     what they never do (the GM's prep, a player's character), on the GM's computer and their own
 *   - the GM's files no player's view shows: put at the table for the Co-GMs (never where a player reads), fetched by
 *     a Co-GM's computer, revealed while it runs the table, the players then seeing them; a Co-GM named no longer
 *     reads nothing put there after
 *   - a kept-aside change too big to go live: as a sealed file, to the GM's other computer or a Co-GM's; one that
 *     can't go at all, said once
 *   - a newcomer whose invite names the GM's newest list refuses an older one, whatever the server shows; a grant
 *     that's run out counts for nobody until the GM's computer signs again
 */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fromBase64, latestEpoch, makeAccount, type Account } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { ASIDE_BIG_NOTE, REFUSED_NOTE } from '../../../shared/table/online';
import { TABLE_FILES_MOST, UNUSED_FOR } from '../../../shared/table/media';
import { tableMessage } from '../../../shared/table/protocol';
import { applyChanges, type VaultFile } from '../transport';
import { cloudTable, memoryStore } from './fakeTable';
import { seeded } from './fakeServer';
import { peekInvite, TableGuest, type GuestDeps } from './guest';
import { TableHost, type HostDeps, type HostState } from './host';
import { playState, readLedger } from './ledger';
import { GRANT_FOR, openRoster, sealRoster, type Roster } from './roster';
import { openFile, openKeys, openRefereeRow, refereeKeyCopy, sealKeyFromCoGm } from './sealing';
import { CloudError, type TableServer } from './server';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const KIT_USER = '33333333-3333-4333-8333-333333333333';
const LEE_USER = '44444444-4444-4444-8444-444444444444';
const MAE_USER = '55555555-5555-4555-8555-555555555555';
const NIA_USER = '66666666-6666-4666-8666-666666666666';
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const change = (collection: string, id: string, record: unknown): TableChange => ({ collection, id, record });
const png = (n = 2000) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomBytes(n)]);

const vault = (): VaultFile => ({
  version: 12,
  worlds: { w1: { id: 'w1', name: 'The Sunken Lantern', section: 'tabletop', tabletop: { members: [{ accountId: SAM_USER }], live: { sceneId: 's1' } } as never } },
  pcs: { brin: { id: 'brin', worldId: 'w1', ownerAccountId: SAM_USER, name: 'Brin', hp: { current: 30, max: 30, temp: 0 }, updatedAt: '2026-12-20T00:00:00.000Z' } },
  tokens: {
    brinT: { id: 'brinT', worldId: 'w1', sceneId: 's1', kind: 'pc', refId: 'brin', x: 25, y: 25, size: 'medium' },
    ghoul: { id: 'ghoul', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'g', x: 500, y: 500, size: 'medium', hidden: true },
  },
  playScenes: { s1: { id: 's1', worldId: 'w1', name: 'The Chapel', grid: { size: 50, distance: 5, unit: 'ft' } } },
  tableLog: {},
});
const online = (o: Partial<Parameters<typeof cloudTable>[0]> = {}) => cloudTable({ gm: GM, player: SAM, gmVault: vault(), playerVault: { version: 12 }, worldId: 'w1', gmUser: GM_USER, playerUser: SAM_USER, ...o });
type Table = Awaited<ReturnType<typeof online>>;
const ghoulX = (v: VaultFile) => (v.tokens as Record<string, { x: number }>).ghoul!.x;
const world = (v: VaultFile) => v.worlds!.w1 as unknown as { name: string; tabletop: { members: { accountId: string }[]; table?: Record<string, unknown>; live?: unknown }; updatedAt?: string };
const members = (v: VaultFile) => world(v).tabletop.members.map((m) => m.accountId).sort();
const tableKeys = async (t: Table, user: string, account: Account) => openKeys(account, t.host.space, await t.cloud.as(user).keys(t.host.space), user === GM_USER ? null : fromBase64(t.guest.gm.key), async () => true);
/** The list of who's at the table as the server has it (the table's record that opens as one), for whoever holds `keys`. */
async function rosterRow(t: Table, keys: Map<number, Uint8Array<ArrayBuffer>>) {
  for (const row of t.cloud.records.get(t.host.space)!.values()) {
    if (row.audience !== 'table') continue;
    const roster = await openRoster(row.sealed, keys, t.host.space, fromBase64(t.guest.gm.sign)!);
    if (roster) return { row, roster };
  }
  throw new Error('no roster');
}

/** A server one computer reaches, which the test can hold up (its writes wait), or have fail a write part-way (`failAfter`: that many more calls go through). */
function held(server: TableServer) {
  let gate: Promise<void> | null = null;
  let open = () => {};
  const ctl = {
    failAfter: null as number | null,
    hold() {
      gate = new Promise<void>((r) => (open = r));
    },
    release() {
      gate = null;
      open();
    },
  };
  const wrapped = new Proxy(server, {
    get(target, name: keyof TableServer) {
      const v = target[name];
      if (typeof v !== 'function' || name === 'channel') return v;
      return async (...args: unknown[]) => {
        if (name === 'putRecords' && gate) await gate;
        if (name === 'putRecords' && ctl.failAfter !== null && ctl.failAfter-- <= 0) throw new CloudError('offline', 'cut off');
        return (v as (...a: unknown[]) => Promise<unknown>).apply(target, args);
      };
    },
  });
  return { server: wrapped, ctl };
}

/** Another of the GM's computers (the laptop beside the desktop that started the table), with a vault of its own. */
async function second(t: Table, o: { server?: TableServer } = {}) {
  const box = { vault: copy(t.gm.vault), kept: null as HostState | null, notes: [] as string[] };
  const deps: HostDeps = {
    ...t.hostDeps(() => box.vault, (s) => (box.kept = s && copy(s)), (c) => void applyChanges(box.vault, copy(c))),
    takeOverQuiet: () => false,
    note: (text) => box.notes.push(text),
    ...(o.server ? { server: o.server } : {}),
  };
  const ledger = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
  const s = ledger.state as HostState;
  const host = await TableHost.resume(deps, { space: t.host.space, worldId: 'w1', invites: s.invites, people: s.people });
  return { host, box };
}

/** Another player at the table, let in with the GM's link by the GM's computer (`files`: where their computer keeps the table's). */
async function joins(t: Table, user: string, name: string, o: { link?: string; files?: Map<string, Uint8Array>; letIn?: boolean; now?: () => number; /** Their own pictures, beside their vault. */ own?: Map<string, Uint8Array> } = {}) {
  const { account } = await makeAccount(user);
  const shown: TableChange[] = [];
  const g = await TableGuest.join({ server: t.cloud.as(user), account, name, local: `${name.toLowerCase()}-local`, keep: () => {}, show: (c) => shown.push(...copy(c)), ...(o.files ? { store: memoryStore(o.files) } : {}), ...(o.own ? { ownMedia: { read: async (_kind: string, n: string) => o.own!.get(n) ?? null } } : {}), ...(o.now ? { now: o.now } : {}) }, o.link ?? (await t.host.invite('The Sunken Lantern')));
  if (o.letIn !== false) {
    await t.host.upkeep();
    await g.check();
    await t.settle();
    await g.pull();
  }
  return { g, shown, account };
}

/**
 * Sam named Co-GM, and Sam's computer as a Co-GM's: a TableHost beside the guest, waiting, with the campaign as the
 * table has it; what each sends the other is handed over on the computer (the channel never echoes), as
 * main/table/online.ts does. `own`: Sam's own pictures; the table's files kept on Sam's computer are `kept`.
 */
async function coGm(t: Table, o: { own?: Map<string, Uint8Array>; kept?: Map<string, Uint8Array>; now?: () => number } = {}) {
  await t.host.setCoGm(SAM_USER, true);
  await t.settle();
  assert.equal(t.guest.cogm, true, 'the GM\'s list says so');
  const box = { vault: { version: 1 } as VaultFile, shown: [] as TableChange[], notes: [] as string[] };
  const gm = t.guest.gm;
  const files = o.kept ?? new Map<string, Uint8Array>();
  const host = await TableHost.resume(
    {
      server: t.cloud.as(SAM_USER),
      account: t.playerAccount,
      name: gm.name,
      local: gm.user,
      gm,
      vault: () => copy(box.vault),
      mine: (c) => void applyChanges(box.vault, copy(c)),
      show: (c) => box.shown.push(...copy(c)),
      keep: () => {},
      takeOverQuiet: () => false,
      loop: { toGuest: (event, audience, session, data) => t.guest.fromHere(event, audience, session, data) },
      ...(o.now ? { now: o.now } : {}),
      ...(o.own
        ? {
            media: {
              read: async (kind: string, name: string) => o.own!.get(name) ?? files.get(`${kind}/${name}`) ?? null,
              library: async () => new Map<string, string>(),
              has: async (kind: string, name: string) => o.own!.has(name) || files.has(`${kind}/${name}`),
              write: async (kind: string, name: string, bytes: Uint8Array) => void files.set(`${kind}/${name}`, new Uint8Array(bytes)),
            },
          }
        : {}),
    },
    { space: t.host.space, worldId: 'w1', invites: {}, people: {} },
  );
  // (Sam's player's side, beside it: its intents handed to the host when it runs the table; what it's told, kept.)
  const deps = (t.guest as unknown as { deps: GuestDeps }).deps;
  deps.loop = {
    toHost: (body) => {
      if (!host.referee) return false;
      host.fromHere(SAM_USER, body);
      return true;
    },
    runs: () => host.referee,
  };
  deps.note = (text) => box.notes.push(text);
  return { host, box };
}
/** Sam, with the GM's tools: what their Play window would change, sent as theirs (judged by whichever computer runs the table). */
const samDoes = async (t: Table, changes: TableChange[]) => {
  t.guest.intend(tableMessage({ type: 'changes', from: SAM.id, ownerId: GM_USER, changes }));
  await t.guest.settle();
  await sleep(30);
};

// -- 1. A Co-GM lets a player in while the GM is away; the GM comes back ---------------------------------

test('a Co-GM\'s computer lets a player in while the GM is away (on a slow, lossy network); the GM, back, checks them and signs the list again', async () => {
  const t = await online();
  const co = await coGm(t);
  let kit: Awaited<ReturnType<typeof joins>> | null = null;
  try {
    const link = await t.host.invite('The Sunken Lantern');
    await t.settle();
    // The GM's computer closes; Sam's takes the table. The network is slow, and loses a message in four.
    t.gmAway();
    t.cloud.net = { latency: 3, jitter: 6, drop: 0.25, reorder: 0.2, random: seeded(11) };
    await co.host.takeOver();
    assert.equal(co.host.referee, true);
    // Kit comes with the GM's link: the Co-GM's computer lets them in.
    kit = await joins(t, KIT_USER, 'Kit', { link, letIn: false });
    await co.host.upkeep();
    await co.host.settle();
    await kit.g.check();
    await kit.g.pull();
    await kit.g.settle();
    assert.equal(kit.g.state.state, 'in');
    assert.equal(t.cloud.spaces.get(t.host.space)!.members.get(KIT_USER)!.admitted, true);
    // Kit takes the key and the list by the chain from the GM's signature: the list is Sam's, with the GM's grant.
    assert.equal(kit.g.state.roster?.by, SAM_USER);
    assert.deepEqual(kit.g.state.roster?.members.map((m) => m.user).sort(), [GM_USER, SAM_USER, KIT_USER].sort());
    assert.ok(kit.g.state.own, 'and their own key, from the Co-GM');
    assert.ok((kit.g.vault().playScenes as Record<string, unknown>).s1, 'Kit sees the table');
    assert.equal((kit.g.vault().tokens as Record<string, unknown>).ghoul, undefined, 'as a player does');
    // Sam's own player's side takes the Co-GM's list too, and Kit is in the campaign's players.
    await t.guest.pull();
    assert.equal(t.guest.state.roster?.by, SAM_USER);
    assert.deepEqual(members(co.box.vault), [SAM_USER, KIT_USER].sort());
    // Kit plays: the Co-GM's computer takes it.
    kit.g.intend(tableMessage({ type: 'changes', from: 'kit-local', ownerId: GM_USER, changes: [change('tableLog', 'k1', { id: 'k1', worldId: 'w1', accountId: 'kit-local', who: 'Kit', kind: 'chat', text: 'Made it.' })] }));
    for (let i = 0; i < 40 && kit.g.owed().length; i++) {
      await kit.g.flush(true);
      await sleep(40);
      await co.host.settle();
      await t.cloud.delivered();
      await kit.g.settle();
    }
    assert.deepEqual(kit.g.owed(), []);
    // The GM's computer is back and takes the table: it has Kit, looked at (their hello shows the GM's own invite),
    // in the campaign, and signs the list itself again.
    t.cloud.net = null;
    await t.gmBack();
    await t.host.takeOver();
    await t.settle();
    assert.equal(t.host.referee, true);
    const k = t.host.state.people[KIT_USER];
    assert.ok(k && !k.by, 'looked at by the GM\'s own computer');
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER].sort());
    assert.ok((t.gm.vault.tableLog as Record<string, unknown>).k1, 'what Kit said, through the table');
    await kit.g.pull();
    assert.equal(kit.g.state.roster?.by, undefined, 'the list is the GM\'s own again');
    assert.equal(kit.g.state.state, 'in');
    assert.equal(t.cloud.spaces.get(t.host.space)!.epoch, 1, 'and nobody was taken off: the key\'s the same');
  } finally {
    kit?.g.close();
    co.host.close();
    t.close();
  }
});

test('somebody a Co-GM\'s computer let in whose hello doesn\'t show the keys it wrote down: the GM\'s computer, back, takes them off and gives the table a new key', async () => {
  const t = await online();
  const co = await coGm(t);
  let kit: Awaited<ReturnType<typeof joins>> | null = null;
  try {
    const link = await t.host.invite('The Sunken Lantern');
    await t.settle();
    t.gmAway();
    await co.host.takeOver();
    kit = await joins(t, KIT_USER, 'Kit', { link, letIn: false });
    await co.host.upkeep();
    await co.host.settle();
    // (A Co-GM's computer that wrote down other keys for Kit than Kit's hello gives: nothing the GM would sign for.)
    const other = (await makeAccount(LEE_USER)).account;
    const people = co.host.state.people;
    co.host.state = { ...co.host.state, people: { ...people, [KIT_USER]: { ...people[KIT_USER]!, key: Buffer.from(other.publicKey).toString('base64'), sign: Buffer.from(other.signPublic).toString('base64') } } };
    (co.host as unknown as { stateDirty: boolean }).stateDirty = true;
    await co.host.publish();
    await t.gmBack();
    await t.host.takeOver();
    await t.settle();
    assert.equal(t.host.state.people[KIT_USER], undefined);
    assert.equal(t.cloud.spaces.get(t.host.space)!.members.has(KIT_USER), false, 'off the table');
    assert.equal(t.cloud.spaces.get(t.host.space)!.epoch, 2, 'and the table has a new key');
    await kit.g.check();
    assert.equal(kit.g.state.state, 'out');
    // Sam is still at it, with the new key and the GM's list for it.
    await t.guest.check();
    await t.guest.pull();
    assert.equal(t.guest.state.roster?.epoch, 2);
    assert.equal(t.guest.state.roster?.by, undefined);
  } finally {
    kit?.g.close();
    co.host.close();
    t.close();
  }
});

// -- 2. A Co-GM named no longer ---------------------------------------------------------------------

test('a Co-GM named no longer: the list they sign afterwards, and a key they hand on, are refused by the players', async () => {
  const t = await online();
  const kit = await joins(t, KIT_USER, 'Kit');
  const co = await coGm(t);
  try {
    await kit.g.pull();
    const grants = copy(kit.g.state.roster!.grants!);
    assert.ok(grants[SAM_USER], 'the GM\'s list carries its grant for Sam');
    const keys = await tableKeys(t, SAM_USER, t.playerAccount);
    // The GM names Sam Co-GM no longer; Kit's computer sees the GM's next list.
    await t.host.setCoGm(SAM_USER, false);
    await t.settle();
    await kit.g.pull();
    const have = copy(kit.g.state.roster!);
    assert.equal(have.members.find((m) => m.user === SAM_USER)?.cogm, undefined);
    // Sam's computer signs a list all the same, with the grant it had (naming itself Co-GM, and a stranger at the table).
    const stranger = (await makeAccount(LEE_USER)).account;
    const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
    const forged: Roster = { epoch: have.epoch, n: have.n + 5, members: [...have.members.map((m) => (m.user === SAM_USER ? { ...m, cogm: true } : m)), { user: LEE_USER, key: b64(stranger.publicKey), sign: b64(stranger.signPublic), role: 'player', name: 'Lee' }] };
    const sealed = await sealRoster(t.playerAccount, t.host.space, keys, forged, { grants });
    // (It opens as a Co-GM's list for somebody who's never seen the GM's newer one: the grant is the GM's own.)
    assert.equal((await openRoster(sealed, keys, t.host.space, fromBase64(t.guest.gm.sign)!))?.by, SAM_USER);
    // Put where the list is (as a server in league with Sam might): Kit's computer doesn't take it.
    const { row } = await rosterRow(t, keys);
    const rows = t.cloud.records.get(t.host.space)!;
    rows.set(`table/${row.id}`, { ...row, sealed, version: row.version + 1, tx: 1e9 } as never);
    await kit.g.pull();
    assert.deepEqual(kit.g.state.roster, have, 'the list stays the GM\'s');
    assert.equal(kit.g.state.roster!.members.some((m) => m.user === LEE_USER), false);
    // And a new key of the table's handed on by Sam, with that grant: not taken either.
    const space = t.cloud.spaces.get(t.host.space)!;
    const next = new Uint8Array(randomBytes(32));
    space.keys.set(`${KIT_USER} 2`, await sealKeyFromCoGm(t.playerAccount, grants[SAM_USER]!, next, kit.account.publicKey, t.host.space, 2, KIT_USER));
    const taken = await openKeys(kit.account, t.host.space, await t.cloud.as(KIT_USER).keys(t.host.space), fromBase64(t.guest.gm.key));
    assert.equal(taken.has(2), false, 'without the check, no Co-GM\'s key counts');
    await (kit.g as unknown as { loadKeys(): Promise<void> }).loadKeys();
    assert.equal(latestEpoch((kit.g as unknown as { keys: Map<number, Uint8Array<ArrayBuffer>> }).keys), 1, 'Kit\'s computer holds only the key the GM gave');
  } finally {
    kit.g.close();
    co.host.close();
    t.close();
  }
});

// -- 3. What a Co-GM can't do ---------------------------------------------------------------------

test('a Co-GM can\'t make a Co-GM, remove the GM or change who the GM is: refused by the server, and by the players', async () => {
  const t = await online();
  const kit = await joins(t, KIT_USER, 'Kit');
  const co = await coGm(t);
  try {
    const sam = t.cloud.as(SAM_USER);
    const space = t.host.space;
    // The server: no Co-GM made, the GM never removed; nobody let in or taken off, no new key, from a computer that doesn't run the table.
    await assert.rejects(sam.setCoGm(space, KIT_USER, true), CloudError);
    assert.equal(await sam.removeMember(space, GM_USER).catch(() => 'refused'), 'refused');
    await assert.rejects(sam.admit(space, KIT_USER, 1, new Uint8Array(64), 1), CloudError);
    await assert.rejects(sam.rotateKey(space, 1, [], 1), CloudError);
    await assert.rejects(sam.removeMember(space, KIT_USER), CloudError);
    await assert.rejects(sam.setCoGmRemoves(space, true), CloudError);
    // Running the table: still no Co-GM made, the GM not removed, and no player taken off unless the GM's Table Settings say so.
    t.gmAway();
    await co.host.takeOver();
    await assert.rejects(sam.setCoGm(space, KIT_USER, true), CloudError);
    assert.equal(await sam.removeMember(space, GM_USER).catch(() => 'refused'), 'refused');
    await assert.rejects(sam.removeMember(space, KIT_USER), CloudError);
    assert.equal(t.cloud.spaces.get(space)!.members.get(GM_USER)!.role, 'gm');
    // The players: a list of Sam's that calls Kit a Co-GM (no grant of the GM's), or has another GM, isn't a list at all.
    const keys = await tableKeys(t, SAM_USER, t.playerAccount);
    const { roster } = await rosterRow(t, keys);
    const gmSign = fromBase64(t.guest.gm.sign)!;
    const grants = roster.grants!;
    const more = await sealRoster(t.playerAccount, space, keys, { ...roster, n: roster.n + 1, members: roster.members.map((m) => (m.user === KIT_USER ? { ...m, cogm: true } : m)) }, { grants });
    assert.equal(await openRoster(more, keys, space, gmSign), null, 'a Co-GM names no Co-GM');
    const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
    const coup = await sealRoster(t.playerAccount, space, keys, { ...roster, n: roster.n + 1, members: roster.members.map((m) => (m.role === 'gm' ? { ...m, key: b64(t.playerAccount.publicKey), sign: b64(t.playerAccount.signPublic) } : m)) }, { grants });
    assert.equal(await openRoster(coup, keys, space, gmSign), null, 'nor another GM');
    const none = await sealRoster(t.playerAccount, space, keys, { ...roster, n: roster.n + 1, members: roster.members.filter((m) => m.role !== 'gm') }, { grants });
    assert.equal(await openRoster(none, keys, space, gmSign), null, 'nor no GM');
    // (The same list, changing none of that, is one: the check isn't refusing everything.)
    const fine = await sealRoster(t.playerAccount, space, keys, { ...roster, n: roster.n + 1 }, { grants });
    assert.equal((await openRoster(fine, keys, space, gmSign))?.by, SAM_USER);
    // Somebody who isn't a Co-GM signing as one: no grant, no list.
    const kitKeys = await tableKeys(t, KIT_USER, kit.account);
    const kits = await sealRoster(kit.account, space, kitKeys, { ...roster, n: roster.n + 1 }, { grants });
    assert.equal(await openRoster(kits, keys, space, gmSign), null);
  } finally {
    kit.g.close();
    co.host.close();
    t.close();
  }
});

test('Co-GMs Can Remove Players, off: a Co-GM takes nobody off; on: a player, never a Co-GM, and the table gets a new key the others take', async () => {
  const t = await online();
  const kit = await joins(t, KIT_USER, 'Kit');
  const lee = await joins(t, LEE_USER, 'Lee');
  const co = await coGm(t);
  try {
    await kit.g.pull();
    const without = (v: VaultFile, user: string) => change('worlds', 'w1', { ...world(v), tabletop: { ...world(v).tabletop, members: world(v).tabletop.members.filter((m) => m.accountId !== user) }, updatedAt: new Date().toISOString() });
    // Off (as it starts): Sam takes Lee out in their Play window; the GM's computer doesn't take it, and says so, once.
    await samDoes(t, [without(co.box.vault, LEE_USER)]);
    await t.settle();
    await t.host.upkeep();
    await t.settle();
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER, LEE_USER].sort());
    assert.deepEqual(co.box.notes, [REFUSED_NOTE]);
    assert.equal(t.cloud.spaces.get(t.host.space)!.members.has(LEE_USER), true);
    // The GM turns it on in Table Settings: the server is told.
    const on = change('worlds', 'w1', { ...world(t.gm.vault), tabletop: { ...world(t.gm.vault).tabletop, table: { cogmRemoves: true } }, updatedAt: new Date().toISOString() });
    applyChanges(t.gm.vault, [copy(on)]);
    t.host.changed([on]);
    await t.host.upkeep();
    await t.settle();
    assert.equal(t.cloud.spaces.get(t.host.space)!.cogmRemoves, true);
    // The GM's computer closes; Sam's runs the table, and Sam takes Lee out: off the table, a new key, a list of Sam's.
    await sleep(1100);
    await co.host.settle();
    t.gmAway();
    await co.host.takeOver();
    await samDoes(t, [without(co.box.vault, LEE_USER)]);
    await co.host.settle();
    await co.host.upkeep();
    await co.host.settle();
    assert.equal(t.cloud.spaces.get(t.host.space)!.members.has(LEE_USER), false);
    assert.equal(t.cloud.spaces.get(t.host.space)!.epoch, 2);
    await lee.g.check();
    assert.equal(lee.g.state.state, 'out');
    // Kit takes the new key (from Sam, by the GM's grant) and Sam's list for it, and still sees the table.
    await kit.g.check();
    await kit.g.pull();
    assert.equal(kit.g.state.roster?.epoch, 2);
    assert.equal(kit.g.state.roster?.by, SAM_USER);
    assert.deepEqual(kit.g.state.roster?.members.map((m) => m.user).sort(), [GM_USER, SAM_USER, KIT_USER].sort());
    await samDoes(t, [change('playScenes', 's1', { ...(co.box.vault.playScenes as Record<string, object>).s1, name: 'The Crypt' })]);
    await co.host.settle();
    await kit.g.pull();
    assert.equal((kit.g.vault().playScenes as Record<string, { name: string }>).s1!.name, 'The Crypt', 'sealed with the new key, opened by Kit');
    // The GM's computer, back: it opens the key Sam's made (its own grant on it), and carries on from it.
    await t.gmBack();
    await t.host.takeOver();
    await t.settle();
    assert.equal(t.host.referee, true);
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER].sort());
    assert.equal(t.cloud.spaces.get(t.host.space)!.epoch, 2, 'the same key: nobody else had to go');
    await kit.g.pull();
    assert.equal(kit.g.state.roster?.by, undefined);
    assert.equal(kit.g.state.roster?.epoch, 2);
  } finally {
    kit.g.close();
    lee.g.close();
    co.host.close();
    t.close();
  }
});

// -- 4. A Co-GM's files -----------------------------------------------------------------------------

test('a Co-GM\'s files: put at the table from their computer when it runs it, in the GM\'s room and within its limits; through the GM\'s computer otherwise', async () => {
  const [cellar, attic, tower] = [`${randomUUID()}.png`, `${randomUUID()}.png`, `${randomUUID()}.png`];
  const own = new Map<string, Uint8Array>([[cellar, png()], [attic, png(5000)], [tower, png()]]);
  const media = { gm: new Map<string, Uint8Array>(), player: new Map<string, Uint8Array>(), own };
  const t = await online({ media });
  const kitFiles = new Map<string, Uint8Array>();
  const kit = await joins(t, KIT_USER, 'Kit', { files: kitFiles });
  const co = await coGm(t, { own, kept: media.player });
  const scene = (v: VaultFile, image: string) => change('playScenes', 's1', { ...(v.playScenes as Record<string, object>).s1, image });
  const tableFiles = () => [...t.cloud.files.keys()].filter((k) => k.startsWith(`${t.host.space}/table/`));
  try {
    // Sam's computer runs the table; Sam puts a map of their own on the scene: it goes to the table from there.
    t.gmAway();
    await co.host.takeOver();
    await samDoes(t, [scene(co.box.vault, cellar)]);
    await co.host.settle();
    assert.equal(tableFiles().length, 1, 'uploaded once, sealed');
    assert.ok(t.cloud.storageUsed(GM_USER) > 2000, 'it counts toward the GM\'s storage');
    await kit.g.pull();
    await kit.g.files!.settle();
    assert.deepEqual(kitFiles.get(`maps/${cellar}`), own.get(cellar), 'Kit\'s computer fetches it, and it\'s the map');
    // No room left at the table: the next one isn't sent, and the players are told it's missing.
    t.cloud.limits = { ...t.cloud.limits, table: t.cloud.fileBytes(t.host.space) + 100 };
    await samDoes(t, [scene(co.box.vault, attic)]);
    await co.host.settle();
    assert.equal(tableFiles().length, 1, 'nothing more at the table');
    await kit.g.pull();
    assert.equal((await kit.g.file(attic, 0)).where, 'none');
    t.cloud.limits = { ...t.cloud.limits, table: TABLE_FILES_MOST };
    // The GM's computer runs the table again: it takes in the map Sam's put there, so the GM sees it too.
    await samDoes(t, [scene(co.box.vault, cellar)]);
    await co.host.settle();
    await t.gmBack();
    await t.host.takeOver();
    await sleep(100);
    await t.settle();
    assert.deepEqual(media.gm.get(cellar), own.get(cellar), 'beside the GM\'s vault now');
    // Sam, whose computer waits now, puts another of their own on the scene: it goes with the change to the GM's
    // computer, which takes it in and puts it at the table.
    await sleep(1100);
    await co.host.settle();
    await samDoes(t, [scene(co.box.vault, tower)]);
    await t.settle();
    await sleep(50);
    await t.settle();
    assert.deepEqual(media.gm.get(tower), own.get(tower));
    assert.equal((t.gm.vault.playScenes as Record<string, { image: string }>).s1!.image, tower);
    await kit.g.pull();
    await kit.g.files!.settle();
    assert.deepEqual(kitFiles.get(`maps/${tower}`), own.get(tower));
  } finally {
    kit.g.close();
    co.host.close();
    t.close();
  }
});

// -- 5. A Co-GM's changes, with the GM's rights at the table --------------------------------------

test('a Co-GM\'s changes are judged with the GM\'s rights at the table, on the GM\'s computer or their own; what\'s the GM\'s alone is refused, and said once', async () => {
  const t = await online();
  const kit = await joins(t, KIT_USER, 'Kit');
  const co = await coGm(t);
  try {
    // A player can't move the hidden ghoul (they can't even see it).
    kit.g.intend(tableMessage({ type: 'changes', from: 'kit-local', ownerId: GM_USER, changes: [change('tokens', 'ghoul', { ...(t.gm.vault.tokens as Record<string, object>).ghoul, x: 100 })] }));
    await kit.g.settle();
    await sleep(30);
    await t.settle();
    assert.equal(ghoulX(t.gm.vault), 500);
    // Sam, a Co-GM, does: the GM's computer runs the table, and takes it as a Co-GM's.
    assert.ok((co.box.vault.tokens as Record<string, unknown>).ghoul, 'Sam sees what the GM sees');
    await samDoes(t, [change('tokens', 'ghoul', { ...(co.box.vault.tokens as Record<string, object>).ghoul, x: 300 })]);
    await t.settle();
    assert.equal(ghoulX(t.gm.vault), 300);
    assert.deepEqual(t.guest.owed(), []);
    assert.deepEqual(co.box.notes, []);
    // A new scene, a hidden token on it, the scene shown: all a GM's to do at the table.
    const w = world(co.box.vault);
    await samDoes(t, [change('playScenes', 's2', { id: 's2', worldId: 'w1', name: 'The Vault' }), change('tokens', 'wight', { id: 'wight', worldId: 'w1', sceneId: 's2', kind: 'monster', refId: 'w', x: 1, y: 1, size: 'medium', hidden: true }), change('worlds', 'w1', { ...w, tabletop: { ...w.tabletop, live: { sceneId: 's2' }, table: { wallsStopTokens: true } }, updatedAt: '2026-12-24T10:00:00.000Z' })]);
    await t.settle();
    assert.ok((t.gm.vault.playScenes as Record<string, unknown>).s2);
    assert.ok((t.gm.vault.tokens as Record<string, unknown>).wight);
    assert.deepEqual(world(t.gm.vault).tabletop.live, { sceneId: 's2' });
    assert.equal(world(t.gm.vault).tabletop.table?.wallsStopTokens, true, 'a Table Setting a session needs');
    assert.deepEqual(co.box.notes, [], 'nothing refused so far');
    // What's the GM's alone: the campaign's name, deleting it, who's in it, the settings about the GM's own computers and Co-GMs, another campaign's records.
    const now = world(t.gm.vault);
    await samDoes(t, [change('worlds', 'w1', { ...now, name: 'Sam\'s Now', deletedAt: '2026-12-24T10:00:00.000Z', tabletop: { ...now.tabletop, members: [], table: { ...now.tabletop.table, takeOverQuiet: false, cogmRemoves: true } } }), change('tokens', 'other', { id: 'other', worldId: 'w2', sceneId: 'x', x: 1, y: 1 }), change('boards', 'b1', { id: 'b1', worldId: 'w1', name: 'Plans' })]);
    await t.settle();
    await t.guest.settle();
    const after = world(t.gm.vault) as ReturnType<typeof world> & { deletedAt?: string };
    assert.equal(after.name, 'The Sunken Lantern');
    assert.equal(after.deletedAt, undefined);
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER].sort());
    assert.equal(after.tabletop.table?.takeOverQuiet, undefined);
    assert.equal(after.tabletop.table?.cogmRemoves, undefined);
    assert.equal((t.gm.vault.tokens as Record<string, unknown>).other, undefined);
    assert.equal((t.gm.vault.boards as Record<string, unknown> | undefined)?.b1, undefined);
    assert.deepEqual(co.box.notes, [REFUSED_NOTE], 'said once');
    // Sam's own computer runs the table: the same rights, judged there.
    await sleep(1100);
    await co.host.settle();
    t.gmAway();
    await co.host.takeOver();
    await samDoes(t, [change('tokens', 'ghoul', { ...(co.box.vault.tokens as Record<string, object>).ghoul, x: 700 })]);
    await co.host.settle();
    await t.guest.settle();
    assert.equal(ghoulX(co.box.vault), 700);
    assert.deepEqual(t.guest.owed(), []);
    await samDoes(t, [change('worlds', 'w1', { ...world(co.box.vault), name: 'Sam\'s Now' })]);
    await co.host.settle();
    await t.guest.settle();
    assert.equal(world(co.box.vault).name, 'The Sunken Lantern');
    assert.equal(co.box.notes.length, 2);
    // Kit never sees the hidden ghoul, whoever moves it.
    await kit.g.pull();
    assert.equal((kit.g.vault().tokens as Record<string, unknown> | undefined)?.ghoul, undefined);
  } finally {
    kit.g.close();
    co.host.close();
    t.close();
  }
});

// -- 6. The GM's own change, kept aside when their computer loses the table ------------------------------

test('the GM\'s own change applied but not written when their computer loses the table is kept aside and taken once by the one that runs it now (on a slow, lossy network)', async () => {
  const t = await online();
  const { server, ctl } = held(t.cloud.as(GM_USER));
  const lap = await second(t, { server });
  try {
    t.gm.playing = { ownerId: GM.id, worldId: 'w1' };
    await lap.host.takeOver();
    await t.host.settle();
    assert.equal(lap.host.referee, true);
    // The GM moves the ghoul on the laptop; what it writes is held up on the way.
    ctl.hold();
    const moved = change('tokens', 'ghoul', { ...(lap.box.vault.tokens as Record<string, object>).ghoul, x: 900 });
    applyChanges(lap.box.vault, [copy(moved)]);
    lap.host.changed([moved]);
    await sleep(200);
    // The desktop takes the table: it starts where the last write left off, without the move.
    await t.host.takeOver();
    assert.equal(ghoulX(t.gm.vault), 500);
    const was = t.gm.window.length;
    // The network is slow now, and loses messages. The laptop's write is refused: it keeps the move aside, shows the
    // table as it is, and sends the move to the desktop until it answers.
    t.cloud.net = { latency: 3, jitter: 6, drop: 0.3, reorder: 0.2, random: seeded(5) };
    ctl.release();
    await lap.host.settle();
    await sleep(60);
    assert.equal(lap.host.referee, false);
    assert.equal(ghoulX(lap.box.vault), 500, 'the table\'s, until the move is taken');
    for (let i = 0; i < 60 && lap.host.aside(); i++) {
      await lap.host.asideNow();
      await sleep(40);
      await t.host.settle();
      await t.cloud.delivered();
      await sleep(20);
    }
    assert.equal(lap.host.aside(), 0, 'answered');
    assert.equal(ghoulX(t.gm.vault), 900, 'the desktop took it');
    assert.equal(t.gm.window.slice(was).flat().filter((c) => (c as TableChange).id === 'ghoul').length, 1, 'once');
    assert.deepEqual(lap.box.notes, [], 'taken as made: nothing to say');
    // The laptop follows the table, and has the move again.
    t.cloud.net = null;
    await sleep(1300);
    await lap.host.settle();
    assert.equal(ghoulX(lap.box.vault), 900);
  } finally {
    lap.host.close();
    t.close();
  }
});

test('kept aside and the computer runs the table again before anybody answered: the change is the GM\'s own again, there', async () => {
  const t = await online();
  const { server, ctl } = held(t.cloud.as(GM_USER));
  const lap = await second(t, { server });
  try {
    await lap.host.takeOver();
    await t.host.settle();
    ctl.hold();
    const moved = change('tokens', 'ghoul', { ...(lap.box.vault.tokens as Record<string, object>).ghoul, x: 900 });
    applyChanges(lap.box.vault, [copy(moved)]);
    lap.host.changed([moved]);
    await sleep(200);
    await t.host.takeOver();
    // (The desktop closes at once: nobody takes what the laptop kept aside.)
    t.gmAway();
    ctl.release();
    await lap.host.settle();
    await sleep(60);
    assert.equal(lap.host.aside(), 1);
    assert.equal(ghoulX(lap.box.vault), 500);
    await lap.host.takeOver();
    await lap.host.settle();
    assert.equal(lap.host.aside(), 0);
    assert.equal(ghoulX(lap.box.vault), 900);
    const l = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.equal((playState(l).records.get('tokens/ghoul') as { x: number }).x, 900, 'written with the table');
  } finally {
    lap.host.close();
    t.close();
  }
});

// -- 7. Big records -------------------------------------------------------------------------------

test('a big record is kept with the table in parts, each within a record\'s size: whole after a take-over, and as it was when a write of it never finished', async () => {
  const t = await online();
  const { server, ctl } = held(t.cloud.as(GM_USER));
  const lap = await second(t, { server });
  const board = (text: string) => change('boards', 'big', { id: 'big', worldId: 'w1', name: 'The Whole Plan', text });
  const text = (v: VaultFile) => (v.boards as Record<string, { text: string }> | undefined)?.big?.text;
  try {
    await lap.host.takeOver();
    await t.host.settle();
    // 2.5 MB of the GM's planning (never a player's to see; nothing that packs down): more than one record holds.
    const noise = (n: number) => randomBytes(Math.ceil((n * 3) / 4)).toString('base64').slice(0, n);
    const a = noise(2_500_000);
    applyChanges(lap.box.vault, [board(a)]);
    lap.host.changed([board(a)]);
    await lap.host.settle();
    const l = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.equal(l.parts.size, 3, 'in three parts');
    assert.equal((playState(l).records.get('boards/big') as { text: string }).text, a, 'read back whole');
    assert.ok([...t.cloud.records.get(t.host.space)!.values()].every((r) => r.sealed.length <= 2 * 1024 * 1024), 'every row within a record\'s size');
    // It grows to 13 MB: the write goes in two calls, and the connection drops between them.
    const b = noise(13_000_000);
    ctl.failAfter = 1;
    applyChanges(lap.box.vault, [board(b)]);
    lap.host.changed([board(b)]);
    await lap.host.settle();
    await sleep(50);
    // The desktop takes over: the record is as the last whole write left it, all of it, not a mix.
    await t.host.takeOver();
    assert.equal(text(t.gm.vault), a);
    // And it writes the bigger one itself: whole.
    applyChanges(t.gm.vault, [board(b)]);
    t.host.changed([board(b)]);
    await t.host.settle();
    const l2 = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.equal((playState(l2).records.get('boards/big') as { text: string }).text, b);
    // Small again: its row holds it, and the parts nothing names are emptied by the writes that follow.
    applyChanges(t.gm.vault, [board('short')]);
    t.host.changed([board('short')]);
    await t.host.settle();
    t.host.changed([change('tableLog', 'g1', { id: 'g1', worldId: 'w1', accountId: GM.id, who: 'Gwen', kind: 'chat', text: 'On we go.' })]);
    await t.host.settle();
    const l3 = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.equal((playState(l3).records.get('boards/big') as { text: string }).text, 'short');
    assert.ok([...l3.parts.values()].every((p) => !p.d), 'no part left holding anything');
    // No player ever had any of it.
    assert.equal(t.cloud.reachable(SAM_USER).records.some((r) => r.audience === 'referee'), false);
  } finally {
    lap.host.close();
    t.close();
  }
});

// -- Phase 9. 1: what a Co-GM deletes ------------------------------------------------------------------

const rec = (v: VaultFile, collection: string, id: string) => (v[collection] as Record<string, Record<string, unknown>> | undefined)?.[id];

test('a Co-GM deletes what a session puts on the table and what a Co-GM made there, with the GM\'s Undo; never the GM\'s prep or a player\'s character', async () => {
  const t = await online();
  const kit = await joins(t, KIT_USER, 'Kit');
  // The GM's prep (a handout, a creature), and a line of Kit's in the chat.
  const prep = [change('handouts', 'h1', { id: 'h1', worldId: 'w1', sceneId: 's1', name: 'The Letter' }), change('monsters', 'g', { id: 'g', worldId: 'w1', name: 'Ghoul' }), change('tableLog', 'k1', { id: 'k1', worldId: 'w1', accountId: KIT_USER, who: 'Kit', kind: 'chat', text: 'Rude words.' })];
  applyChanges(t.gm.vault, copy(prep));
  t.host.changed(prep);
  await t.settle();
  const co = await coGm(t);
  const at = '2026-12-24T12:00:00.000Z';
  try {
    const ghoul = copy(rec(co.box.vault, 'tokens', 'ghoul')!);
    // A token to the Trash, and Undo (out of the Trash again), as the GM's window does it.
    await samDoes(t, [change('tokens', 'ghoul', { ...ghoul, deletedAt: at })]);
    await t.settle();
    assert.equal(rec(t.gm.vault, 'tokens', 'ghoul')!.deletedAt, at);
    await samDoes(t, [change('tokens', 'ghoul', { ...ghoul, deletedAt: null })]);
    await t.settle();
    assert.equal(rec(t.gm.vault, 'tokens', 'ghoul')!.deletedAt, null);
    // For good, and Undo (the record sent again).
    await samDoes(t, [change('tokens', 'ghoul', null)]);
    await t.settle();
    assert.equal(rec(t.gm.vault, 'tokens', 'ghoul'), undefined);
    await samDoes(t, [change('tokens', 'ghoul', ghoul)]);
    await t.settle();
    assert.equal(rec(t.gm.vault, 'tokens', 'ghoul')!.x, 500);
    // A line of the chat, moderated: gone for everyone.
    await kit.g.pull();
    assert.ok(rec(kit.g.vault(), 'tableLog', 'k1'));
    await samDoes(t, [change('tableLog', 'k1', null)]);
    await t.settle();
    await kit.g.pull();
    assert.equal(rec(t.gm.vault, 'tableLog', 'k1'), undefined);
    assert.equal(rec(kit.g.vault(), 'tableLog', 'k1'), undefined);
    // A creature Sam adds during the session, with its token and a mark: Sam's to delete again.
    const wolf = { id: 'wolf', worldId: 'w1', name: 'Wolf' };
    await samDoes(t, [change('monsters', 'wolf', wolf), change('tokens', 'wolfT', { id: 'wolfT', worldId: 'w1', sceneId: 's1', kind: 'monster', refId: 'wolf', x: 1, y: 1, size: 'medium' }), change('marks', 'm1', { id: 'm1', worldId: 'w1', sceneId: 's1', onId: 's1', accountId: SAM_USER })]);
    await t.settle();
    assert.ok(rec(t.gm.vault, 'monsters', 'wolf'));
    await samDoes(t, [change('monsters', 'wolf', { ...wolf, deletedAt: at }), change('marks', 'm1', null)]);
    await t.settle();
    assert.equal(rec(t.gm.vault, 'monsters', 'wolf')!.deletedAt, at);
    assert.equal(rec(t.gm.vault, 'marks', 'm1'), undefined);
    assert.deepEqual(co.box.notes, [], 'nothing refused so far');
    // The GM's prep, a scene, a player's character: never, to the Trash or for good.
    await samDoes(t, [change('handouts', 'h1', { ...rec(co.box.vault, 'handouts', 'h1'), deletedAt: at }), change('monsters', 'g', null), change('playScenes', 's1', { ...rec(co.box.vault, 'playScenes', 's1'), deletedAt: at }), change('pcs', 'brin', { ...rec(co.box.vault, 'pcs', 'brin'), deletedAt: at })]);
    await t.settle();
    await t.guest.settle();
    assert.equal(rec(t.gm.vault, 'handouts', 'h1')!.deletedAt, undefined);
    assert.ok(rec(t.gm.vault, 'monsters', 'g'));
    assert.equal(rec(t.gm.vault, 'playScenes', 's1')!.deletedAt, undefined);
    assert.equal(rec(t.gm.vault, 'pcs', 'brin')!.deletedAt, undefined);
    assert.deepEqual(co.box.notes, [REFUSED_NOTE], 'said once');
    // (Changing the prep is still a GM's tool at the table: only deleting it isn't.)
    await samDoes(t, [change('handouts', 'h1', { ...rec(co.box.vault, 'handouts', 'h1'), name: 'The Sealed Letter' })]);
    await t.settle();
    assert.equal(rec(t.gm.vault, 'handouts', 'h1')!.name, 'The Sealed Letter');
    // Sam's own computer runs the table: the same line, and it knows what a Co-GM made (it came with the table's state).
    await sleep(1100);
    await co.host.settle();
    t.gmAway();
    await co.host.takeOver();
    await samDoes(t, [change('monsters', 'wolf', null), change('tokens', 'wolfT', null)]);
    await co.host.settle();
    assert.equal(rec(co.box.vault, 'monsters', 'wolf'), undefined);
    assert.equal(rec(co.box.vault, 'tokens', 'wolfT'), undefined);
    await samDoes(t, [change('handouts', 'h1', null)]);
    await co.host.settle();
    await t.guest.settle();
    assert.ok(rec(co.box.vault, 'handouts', 'h1'));
    assert.equal(co.box.notes.length, 2);
    // The GM's computer, back: the table as the Co-GM left it.
    await t.gmBack();
    await t.host.takeOver();
    await t.settle();
    assert.equal(rec(t.gm.vault, 'monsters', 'wolf'), undefined);
    assert.ok(rec(t.gm.vault, 'handouts', 'h1'));
  } finally {
    kit.g.close();
    co.host.close();
    t.close();
  }
});

// -- Phase 9. 2: the GM's files no player's view shows -------------------------------------------------

/** A campaign with a shown scene on a map, another scene nobody's been shown on its own map and with a track of its own, and a hidden token with a picture. */
function withMaps() {
  const [chapel, crypt, face, dirge] = [`${randomUUID()}.png`, `${randomUUID()}.png`, `${randomUUID()}.png`, `${randomUUID()}.mp3`];
  const gm = new Map<string, Uint8Array>([[chapel, png()], [crypt, png(3000)], [face, png(500)], [dirge, new Uint8Array([0x49, 0x44, 0x33, ...randomBytes(900)])]]);
  const media = { gm, player: new Map<string, Uint8Array>(), own: new Map<string, Uint8Array>() };
  const v = vault();
  const scenes = v.playScenes as Record<string, Record<string, unknown>>;
  scenes.s1!.image = chapel;
  scenes.s2 = { id: 's2', worldId: 'w1', name: 'The Crypt', image: crypt, music: { tracks: [{ trackId: 'tr1', start: 'manual' }] } };
  (v.tokens as Record<string, Record<string, unknown>>).ghoul!.image = face;
  // (A track is the GM's music, no one campaign's: it goes with the table because a scene of the campaign plays it.)
  (v as Record<string, unknown>).music = { tr1: { id: 'tr1', name: 'Dirge', file: dirge, duration: 0 }, tr2: { id: 'tr2', name: 'Another Campaign’s', file: `${randomUUID()}.mp3`, duration: 0 } };
  return { chapel, crypt, face, dirge, media, gmVault: v };
}
const folder = (t: Table, audience: string) => [...t.cloud.files.keys()].filter((k) => k.startsWith(`${t.host.space}/${audience}/`)).map((k) => k.split('/')[2]!);

test('a Co-GM\'s computer fetches a map no player was ever shown, and reveals it while it runs the table: the players then see it', async () => {
  const { chapel, crypt, face, dirge, media, gmVault } = withMaps();
  const t = await online({ media, gmVault });
  const kitFiles = new Map<string, Uint8Array>();
  const kit = await joins(t, KIT_USER, 'Kit', { files: kitFiles });
  try {
    // Nobody a Co-GM: only what the table's view shows is at the table.
    assert.equal(folder(t, 'table').length, 1);
    assert.equal(folder(t, SAM_USER).length, 0);
    const co = await coGm(t, { own: media.own, kept: media.player });
    try {
      await t.settle();
      // Sam named Co-GM: the unrevealed map, its track and the hidden token's picture are put at the table for the
      // Co-GMs, in Sam's own folder (never where a player reads); the shown map isn't put there twice.
      assert.equal(folder(t, 'table').length, 1);
      assert.equal(folder(t, SAM_USER).length, 3);
      for (const name of folder(t, SAM_USER)) await assert.rejects(t.cloud.as(KIT_USER).getFile(t.host.space, { audience: SAM_USER, name }), CloudError);
      assert.equal(t.cloud.reachable(KIT_USER).files.some((f) => f.audience === SAM_USER), false, 'nothing of it reaches a player, sealed or not');
      assert.equal(t.cloud.reachable(KIT_USER).records.some((r) => r.audience === 'referee'), false);
      // Sam's computer, waiting: the GM's view shows the crypt's map, fetched from the table and checked.
      await sleep(1100);
      await co.host.settle();
      assert.deepEqual(await co.host.refereeFile(crypt), { where: 'table', kind: 'maps' });
      assert.deepEqual(media.player.get(`maps/${crypt}`), media.gm.get(crypt));
      assert.deepEqual(await co.host.refereeFile(face), { where: 'table', kind: 'maps' });
      assert.equal(await co.host.refereeFile(chapel), null, 'the shown map comes as a player\'s does');
      // The track the crypt plays, which nobody has heard: Sam's computer has it to play (and no track of another campaign's).
      assert.equal(rec(co.box.vault, 'music', 'tr1')?.name, 'Dirge');
      assert.equal(rec(co.box.vault, 'music', 'tr2'), undefined);
      assert.deepEqual(await co.host.refereeFile(dirge), { where: 'table', kind: 'music' });
      // The GM's computer closes; Sam's runs the table, and Sam shows the crypt: their computer puts its map at the
      // table for the players, as the GM's would have.
      t.gmAway();
      await co.host.takeOver();
      const w = world(co.box.vault);
      await samDoes(t, [change('worlds', 'w1', { ...w, tabletop: { ...w.tabletop, live: { sceneId: 's2' } }, updatedAt: new Date().toISOString() })]);
      await co.host.settle();
      assert.equal(folder(t, 'table').length, 3);
      await kit.g.pull();
      await kit.g.files!.settle();
      assert.ok(rec(kit.g.vault(), 'playScenes', 's2'), 'Kit sees the crypt');
      assert.deepEqual(kitFiles.get(`maps/${crypt}`), media.gm.get(crypt), 'and its map, fetched and checked');
      assert.equal(rec(kit.g.vault(), 'music', 'tr1')?.name, 'Dirge');
      assert.deepEqual(kitFiles.get(`music/${dirge}`), media.gm.get(dirge), 'and its track');
      assert.equal(kitFiles.has(`maps/${face}`), false, 'never the hidden token\'s picture');
      // The GM's computer, back: nothing is put at the table again.
      await t.gmBack();
      await t.host.takeOver();
      await t.settle();
      assert.equal(folder(t, 'table').length, 3);
    } finally {
      co.host.close();
    }
  } finally {
    kit.g.close();
    t.close();
  }
});

test('a Co-GM named no longer reads nothing put at the table for the Co-GMs afterwards: not the files, not where they are, not their keys', async () => {
  const { crypt, media, gmVault } = withMaps();
  const t = await online({ media, gmVault });
  const kit = await joins(t, KIT_USER, 'Kit');
  const co = await coGm(t, { own: media.own, kept: media.player });
  const space = t.host.space;
  const gmKey = fromBase64(t.guest.gm.key)!;
  try {
    await t.host.setCoGm(KIT_USER, true);
    await t.settle();
    // (One copy for both Co-GMs, in the folder of one of them: the Co-GMs read every folder.)
    assert.equal(folder(t, SAM_USER).length, 3);
    assert.equal(folder(t, KIT_USER).length, 0);
    const was = (await readLedger(t.cloud.as(SAM_USER), t.playerAccount, space, gmKey))!;
    assert.ok((playState(was).records.get(`media/${crypt}`) as { k?: string }).k, 'Sam, a Co-GM, is told where the crypt\'s map is, and its key');
    co.host.close();
    // Sam is named Co-GM no longer: what was in Sam's folder goes at once, and it's put in Kit's with other keys.
    await t.host.setCoGm(SAM_USER, false);
    await t.settle();
    assert.equal(folder(t, SAM_USER).length, 0);
    assert.equal(folder(t, KIT_USER).length, 3);
    // The GM adds a scene on a new map: it goes to the table for the Co-GM left.
    const vaults = `${randomUUID()}.png`;
    media.gm.set(vaults, png(4000));
    const added = change('playScenes', 's3', { id: 's3', worldId: 'w1', name: 'The Vaults', image: vaults });
    applyChanges(t.gm.vault, [copy(added)]);
    t.host.changed([added]);
    await t.settle();
    assert.equal(folder(t, KIT_USER).length, 4);
    // Sam: the server refuses the files and the referee's records; and the records' bytes, had Sam got them some
    // other way, don't open with the referee key Sam had.
    const sam = t.cloud.as(SAM_USER);
    for (const name of folder(t, KIT_USER)) await assert.rejects(sam.getFile(space, { audience: KIT_USER, name }), CloudError);
    await assert.rejects(sam.referee(space), CloudError);
    assert.equal(t.cloud.reachable(SAM_USER).records.some((r) => r.audience === 'referee'), false);
    assert.equal(t.cloud.reachable(SAM_USER).files.some((f) => f.audience === KIT_USER), false);
    let rows = 0;
    for (const row of t.cloud.records.get(space)!.values()) {
      if (row.audience !== 'referee' || refereeKeyCopy(row.sealed)) continue;
      rows++;
      assert.equal(await openRefereeRow(was.keys, space, row.id, row.sealed), undefined);
    }
    assert.ok(rows > 3);
    // Kit, still a Co-GM, is told where the new map is, and reads it.
    const now = (await readLedger(t.cloud.as(KIT_USER), kit.account, space, gmKey))!;
    const m = playState(now).records.get(`media/${vaults}`) as { a: string; o: string; k: string };
    assert.equal(m.a, KIT_USER);
    const sealed = (await t.cloud.as(KIT_USER).getFile(space, { audience: m.a, name: m.o }))!;
    assert.deepEqual(new Uint8Array((await openFile(fromBase64(m.k)!, sealed, space, m.o))!), media.gm.get(vaults));
    // Nobody a Co-GM any more: nothing of it stays at the table.
    await t.host.setCoGm(KIT_USER, false);
    await t.settle();
    assert.equal(folder(t, KIT_USER).length, 0);
    assert.equal(folder(t, 'table').length, 1);
  } finally {
    kit.g.close();
    co.host.close();
    t.close();
  }
});

// -- Phase 9. 3: a kept-aside change too big to go live -------------------------------------------------

test('a kept-aside change too big to go live goes as a sealed file to the computer that runs the table (the GM\'s other, or a Co-GM\'s); one that can\'t go at all is said once, and stays kept', async () => {
  const t = await online();
  const { server, ctl } = held(t.cloud.as(GM_USER));
  const lap = await second(t, { server });
  const noise = (n: number) => randomBytes(Math.ceil((n * 3) / 4)).toString('base64').slice(0, n);
  const board = (id: string, text: string) => change('boards', id, { id, worldId: 'w1', name: 'The Whole Plan', text });
  const text = (v: VaultFile, id: string) => rec(v, 'boards', id)?.text;
  /** The GM changes something on the laptop (which runs the table), its write held up; `other` takes the table. */
  const loses = async (c: TableChange, other: TableHost) => {
    await lap.host.takeOver();
    await sleep(50);
    ctl.hold();
    applyChanges(lap.box.vault, [copy(c)]);
    lap.host.changed([c]);
    await sleep(200);
    await other.takeOver();
    ctl.release();
    await lap.host.settle();
    await sleep(60);
    assert.equal(lap.host.referee, false);
  };
  const answered = async (other: TableHost) => {
    for (let i = 0; i < 40 && lap.host.aside(); i++) {
      await lap.host.asideNow();
      await sleep(40);
      await other.settle();
      await sleep(20);
    }
  };
  let co: Awaited<ReturnType<typeof coGm>> | null = null;
  try {
    // 1.5 MB of the GM's planning, changed on the laptop as it loses the table to the desktop: more than goes live.
    const a = noise(1_500_000);
    await loses(board('a', a), t.host);
    assert.equal(lap.host.aside(), 1);
    await answered(t.host);
    assert.equal(lap.host.aside(), 0, 'answered');
    assert.equal(text(t.gm.vault, 'a'), a, 'the desktop took it, whole');
    assert.ok(t.cloud.calls.includes(`${GM_USER} putOwnFile`), 'as a sealed file among the GM\'s own (no one else reads them)');
    await sleep(50);
    assert.equal(t.cloud.ownFiles.get(GM_USER)?.size ?? 0, 0, 'deleted once it was answered');
    assert.equal(t.cloud.files.size, 0, 'and never at the table');
    assert.deepEqual(lap.box.notes, []);
    // To a Co-GM's computer: in that Co-GM's own folder at the table, which no player reads.
    co = await coGm(t);
    await sleep(1100);
    await co.host.settle();
    const b = noise(1_500_000);
    await loses(board('b', b), co.host);
    await answered(co.host);
    assert.equal(lap.host.aside(), 0);
    assert.equal(text(co.box.vault, 'b'), b, 'Sam\'s computer took it');
    assert.ok(t.cloud.calls.includes(`${GM_USER} putFile`));
    await sleep(50);
    assert.equal(t.cloud.files.size, 0, 'deleted once it was answered');
    // Bigger than any sealed file an intent may be: it can't go. Said once, kept, and the GM's own again when the
    // laptop runs the table.
    const c = noise(17_000_000);
    await loses(board('c', c), co.host);
    await lap.host.asideNow();
    await lap.host.asideNow();
    assert.equal(lap.host.aside(), 1, 'still kept');
    assert.deepEqual(lap.box.notes, [ASIDE_BIG_NOTE], 'said once, plainly');
    assert.equal(text(co.box.vault, 'c'), undefined);
    await lap.host.takeOver();
    await lap.host.settle();
    assert.equal(lap.host.aside(), 0);
    assert.equal(text(lap.box.vault, 'c'), c, 'the GM\'s own again, here');
    const l = (await readLedger(t.cloud.as(GM_USER), t.gmAccount, t.host.space, null))!;
    assert.equal((playState(l).records.get('boards/c') as { text: string }).text, c, 'and written with the table');
  } finally {
    co?.host.close();
    lap.host.close();
    t.close();
  }
});

// -- Phase 9. 4: a newcomer, an old list, and grants that run out ---------------------------------------

test('a newcomer whose invite was made after a Co-GM was named no longer refuses the older list a lying server shows, and that Co-GM\'s own; a grant that\'s run out counts for nobody', async () => {
  const t = await online();
  const co = await coGm(t);
  const space = t.host.space;
  const gmSign = fromBase64(t.guest.gm.sign)!;
  const guests: Awaited<ReturnType<typeof joins>>[] = [];
  try {
    const before = await t.host.invite('The Sunken Lantern');
    const keys = await tableKeys(t, SAM_USER, t.playerAccount);
    // The GM's list that names Sam Co-GM, as the server has it now (and could show again later), and Sam's grant from it.
    const old = await rosterRow(t, keys);
    const grants = copy(old.roster.grants!);
    assert.ok(typeof old.roster.t === 'number' && typeof grants[SAM_USER]!.t === 'number', 'the list and the grant say when they were signed');
    // Sam is named Co-GM no longer; the GM makes a new invite link: it names the GM's newest list.
    await t.host.setCoGm(SAM_USER, false);
    await t.settle();
    co.host.close();
    const after = await t.host.invite('The Sunken Lantern');
    // Three newcomers: Lee with the new link; Mae and Nia with the one from before (Mae's computer a month on).
    const month = GRANT_FOR + 24 * 3_600_000;
    guests.push(await joins(t, LEE_USER, 'Lee', { link: after, letIn: false }), await joins(t, MAE_USER, 'Mae', { link: before, letIn: false, now: () => Date.now() + month }), await joins(t, NIA_USER, 'Nia', { link: before, letIn: false }));
    const [lee, mae, nia] = guests as [(typeof guests)[0], (typeof guests)[0], (typeof guests)[0]];
    await t.host.upkeep();
    await t.settle();
    assert.equal((lee.g.state.card.floor?.n ?? 0) > (nia.g.state.card.floor?.n ?? 0), true, 'the new link names a later list');
    // A server in league with Sam shows, in place of the GM's list, the old one; then one Sam signs with the old grant,
    // with a stranger in it.
    const truth = await rosterRow(t, keys);
    const rows = t.cloud.records.get(space)!;
    let tx = 1e9;
    const shows = (sealed: Uint8Array) => void rows.set(`table/${truth.row.id}`, { ...truth.row, sealed, version: truth.row.version + (tx - 1e9) + 1, tx: tx++ } as never);
    const stranger = (await makeAccount(randomUUID())).account;
    const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
    const forged = await sealRoster(t.playerAccount, space, keys, { epoch: 1, n: 99, members: [...truth.roster.members.map((m) => (m.user === SAM_USER ? { ...m, cogm: true } : m)), { user: stranger.userId, key: b64(stranger.publicKey), sign: b64(stranger.signPublic), role: 'player', name: 'Stranger' }] }, { grants });
    assert.equal((await openRoster(forged, keys, space, gmSign))?.by, SAM_USER, 'a list of Sam\'s that opens, for whoever knows no better');
    for (const sealed of [old.row.sealed, forged]) {
      shows(sealed);
      for (const x of guests) {
        await x.g.check();
        await x.g.pull();
      }
      // Lee's invite named the list after Sam's removal: neither is taken.
      assert.equal(lee.g.state.roster, null);
      assert.equal(lee.g.cogm, false);
    }
    // Mae's link is from before, but the grant has run out by her clock: Sam's list isn't taken, and Sam signs nothing that counts.
    assert.equal(mae.g.state.roster?.by, undefined);
    assert.equal(mae.g.state.roster?.members.some((m) => m.user === stranger.userId) ?? false, false);
    assert.equal((mae.g as unknown as { signers(): unknown[] }).signers().length, 1, 'only the GM signs for Mae');
    // Nia's link is from before and the grant is young: this is what remains possible, for a month at most.
    assert.equal(nia.g.state.roster?.by, SAM_USER);
    assert.equal((nia.g as unknown as { signers(): unknown[] }).signers().length, 2);
    // The server shows the GM's list again: Lee takes it; and Nia, having seen it, takes nothing of Sam's any more.
    shows(truth.row.sealed);
    for (const x of guests) await x.g.pull();
    assert.equal(lee.g.state.roster?.members.some((m) => m.cogm), false);
    assert.deepEqual(lee.g.state.roster?.members.map((m) => m.user).sort(), [GM_USER, SAM_USER, LEE_USER, MAE_USER, NIA_USER].sort());
    assert.equal(nia.g.state.roster?.by, undefined);
    shows(forged);
    await nia.g.pull();
    assert.equal(nia.g.state.roster?.by, undefined, 'older than the newest of the GM\'s lists Nia has seen');
    assert.equal((nia.g as unknown as { signers(): unknown[] }).signers().length, 1);
  } finally {
    for (const x of guests) x.g.close();
    co.host.close();
    t.close();
  }
});

test('a Co-GM\'s grant runs out a month after the GM\'s computer last signed: their computer lets nobody in and players take nothing it signs, until the GM\'s is back and signs again', async () => {
  let ahead = 0;
  const now = () => Date.now() + ahead;
  const t = await online({ now });
  const kit = await joins(t, KIT_USER, 'Kit', { now });
  const co = await coGm(t, { now });
  let lee: Awaited<ReturnType<typeof joins>> | null = null;
  try {
    const link = await t.host.invite('The Sunken Lantern');
    await t.settle();
    await kit.g.pull();
    const signed = kit.g.state.roster!.t!;
    assert.equal((kit.g as unknown as { signers(): unknown[] }).signers().length, 2, 'Sam signs for the table while the grant is young');
    // The GM's computer closes, and stays away more than a month. Sam's computer runs the table.
    t.gmAway();
    ahead = GRANT_FOR + 3_600_000;
    await co.host.takeOver();
    assert.equal(t.guest.cogm, false, 'Sam\'s own computer knows the grant has run out');
    // A newcomer with the GM's link: Sam's computer doesn't let them in (nobody would take a key by that grant).
    lee = await joins(t, LEE_USER, 'Lee', { link, letIn: false, now });
    await co.host.upkeep();
    await co.host.settle();
    assert.equal(t.cloud.spaces.get(t.host.space)!.members.get(LEE_USER)!.admitted, false);
    // What Sam's computer publishes meanwhile, Kit's doesn't take.
    await samDoes(t, [change('tableLog', 's1', { id: 's1', worldId: 'w1', accountId: SAM_USER, who: 'Sam', kind: 'chat', text: 'Anybody?' })]);
    await co.host.settle();
    await kit.g.pull();
    assert.equal((kit.g as unknown as { signers(): unknown[] }).signers().length, 1);
    assert.equal(rec(kit.g.vault(), 'tableLog', 's1'), undefined);
    // The GM's computer is back: it signs again (a new list, new grants), lets Lee in, and publishes everything itself.
    co.host.close();
    await t.gmBack();
    await t.host.takeOver();
    await t.settle();
    await kit.g.check();
    await kit.g.pull();
    assert.ok(kit.g.state.roster!.t! > signed, 'signed again');
    assert.equal((kit.g as unknown as { signers(): unknown[] }).signers().length, 2, 'Sam is a Co-GM again');
    assert.ok(rec(kit.g.vault(), 'tableLog', 's1'), 'and what was said is the table\'s, by the GM\'s signature');
    await lee.g.check();
    assert.equal(lee.g.state.state, 'in');
  } finally {
    lee?.g.close();
    kit.g.close();
    co.host.close();
    t.close();
  }
});

// -- Phase 11: a Co-GM's own map on a scene nobody was shown ----------------------------------------

test('a Co-GM’s own map on a scene nobody was shown, put there while their computer runs the table: the other Co-GM and the GM, back, see the map, not its placeholder; no player is sent it', async () => {
  const cellar = `${randomUUID()}.png`;
  const own = new Map<string, Uint8Array>([[cellar, png(3000)]]);
  const media = { gm: new Map<string, Uint8Array>(), player: new Map<string, Uint8Array>(), own };
  const gmVault = vault();
  (gmVault.playScenes as Record<string, unknown>).s2 = { id: 's2', worldId: 'w1', name: 'The Cellar' };
  const t = await online({ media, gmVault });
  const kitFiles = new Map<string, Uint8Array>();
  const kit = await joins(t, KIT_USER, 'Kit', { files: kitFiles });
  const lee = await joins(t, LEE_USER, 'Lee');
  const co = await coGm(t, { own, kept: media.player });
  let kitHost: TableHost | null = null;
  try {
    await t.host.setCoGm(KIT_USER, true);
    await t.settle();
    await kit.g.pull();
    assert.equal(kit.g.cogm, true);
    // The GM's computer closes; Sam's runs the table. Sam puts a picture of their own on the cellar, which nobody is shown.
    t.gmAway();
    await co.host.takeOver();
    await samDoes(t, [change('playScenes', 's2', { ...rec(co.box.vault, 'playScenes', 's2'), image: cellar })]);
    for (let i = 0; i < 50 && folder(t, SAM_USER).length < 1; i++) {
      await co.host.settle();
      await sleep(20);
    }
    await co.host.settle();
    // Sealed, in Sam's own folder (Sam's, the GM's and the Co-GMs' to read), never where a player reads.
    assert.equal(folder(t, SAM_USER).length, 1);
    assert.equal(folder(t, 'table').length, 0, 'nothing for the players: no view shows it');
    await assert.rejects(t.cloud.as(LEE_USER).getFile(t.host.space, { audience: SAM_USER, name: folder(t, SAM_USER)[0]! }), CloudError);
    assert.equal(t.cloud.reachable(LEE_USER).files.some((f) => f.audience === SAM_USER), false, 'nothing of it reaches a player, sealed or not');
    // Kit's computer (the other Co-GM's, waiting): the GM's view shows the cellar's map, fetched from Sam's folder and checked.
    kitHost = await TableHost.resume(
      {
        server: t.cloud.as(KIT_USER),
        account: kit.account,
        name: kit.g.gm.name,
        local: kit.g.gm.user,
        gm: kit.g.gm,
        vault: () => ({ version: 1 }),
        mine: () => {},
        keep: () => {},
        takeOverQuiet: () => false,
        media: {
          read: async (kind: string, name: string) => kitFiles.get(`${kind}/${name}`) ?? null,
          library: async () => new Map<string, string>(),
          has: async (kind: string, name: string) => kitFiles.has(`${kind}/${name}`),
          write: async (kind: string, name: string, bytes: Uint8Array) => void kitFiles.set(`${kind}/${name}`, new Uint8Array(bytes)),
        },
      },
      { space: t.host.space, worldId: 'w1', invites: {}, people: {} },
    );
    assert.equal(kitHost.referee, false);
    assert.deepEqual(await kitHost.refereeFile(cellar), { where: 'table', kind: 'maps' });
    assert.deepEqual(kitFiles.get(`maps/${cellar}`), own.get(cellar), 'Kit’s computer has Sam’s map');
    // The GM's computer, back: it fetches the map for the GM's own windows, and puts nothing at the table twice.
    await t.gmBack();
    await t.host.takeOver();
    for (let i = 0; i < 100 && !media.gm.has(cellar); i++) {
      await t.settle();
      await sleep(20);
    }
    assert.deepEqual(media.gm.get(cellar), own.get(cellar), 'beside the GM’s vault now');
    await t.settle();
    await t.host.tidyNow();
    assert.equal(folder(t, SAM_USER).length + folder(t, KIT_USER).length, 1, 'still the one sealed copy');
    assert.equal(folder(t, 'table').length, 0);
    assert.equal(lee.shown.some((c) => JSON.stringify(c).includes(cellar)), false, 'and a player never heard of it');
  } finally {
    kitHost?.close();
    lee.g.close();
    kit.g.close();
    co.host.close();
    t.close();
  }
});

// -- Phase 11: a Co-GM's computer that runs the table deletes what the GM's would (0047) ----------------------------

for (const pushed of [true, false]) {
  test(`a Co-GM’s computer running the table ${pushed ? 'tidies the table’s files and deletes a player’s portrait once taken (0047)' : 'deletes nothing while the database hasn’t 0047, and nothing breaks'}`, async () => {
    let clock = Date.now();
    const now = () => clock;
    const [cellar, attic, face] = [`${randomUUID()}.png`, `${randomUUID()}.png`, `${randomUUID()}.png`];
    const own = new Map<string, Uint8Array>([[cellar, png()], [attic, png(3000)]]);
    const media = { gm: new Map<string, Uint8Array>(), player: new Map<string, Uint8Array>(), own };
    const gmVault = vault();
    (gmVault.pcs as Record<string, unknown>).kip = { id: 'kip', worldId: 'w1', ownerAccountId: KIT_USER, name: 'Kip', hp: { current: 9, max: 9, temp: 0 }, updatedAt: '2026-12-20T00:00:00.000Z' };
    const t = await online({ media, gmVault, now });
    t.cloud.coGmDeletes = pushed;
    const kitOwn = new Map<string, Uint8Array>([[face, png(800)]]);
    const kit = await joins(t, KIT_USER, 'Kit', { now, own: kitOwn });
    const co = await coGm(t, { own, kept: media.player, now });
    const scene = (image: string) => change('playScenes', 's1', { ...rec(co.box.vault, 'playScenes', 's1'), image });
    const settled = async () => {
      for (let i = 0; i < 5; i++) {
        await co.host.settle();
        await sleep(20);
      }
    };
    try {
      t.gmAway();
      await co.host.takeOver();
      assert.equal(await t.cloud.as(SAM_USER).deletesFiles(t.host.space).catch(() => false), pushed);
      // Kit gives Kip a portrait of their own: it comes sealed to Sam's computer, which takes it in.
      kit.g.intend(tableMessage({ type: 'changes', from: 'kit-local', ownerId: GM_USER, changes: [change('pcs', 'kip', { ...rec(co.box.vault, 'pcs', 'kip'), ownerAccountId: 'kit-local', portrait: face, updatedAt: '2026-12-21T00:00:00.000Z' })] }));
      for (let i = 0; i < 100 && !media.player.has(`maps/${face}`); i++) {
        await kit.g.settle();
        await settled();
      }
      assert.deepEqual(media.player.get(`maps/${face}`), kitOwn.get(face), 'taken in by the computer that runs the table');
      assert.equal(rec(co.box.vault, 'pcs', 'kip')?.portrait, face);
      // Taken: Kit's sealed copy at the table goes (0047), or waits for the GM's computer (without).
      assert.equal(folder(t, KIT_USER).length, pushed ? 0 : 1);
      // Sam shows the cellar, then the attic in its place: the cellar's map is at the table for nothing.
      await samDoes(t, [scene(cellar)]);
      await settled();
      await samDoes(t, [scene(attic)]);
      await settled();
      const maps = folder(t, 'table').length;
      assert.ok(maps >= 2, 'both maps went to the table');
      await co.host.tidyNow();
      assert.equal(folder(t, 'table').length, maps, 'unused, but not for long enough');
      clock += UNUSED_FOR + 1000;
      await co.host.tidyNow();
      assert.equal(folder(t, 'table').length, pushed ? maps - 1 : maps, pushed ? 'a week unused: deleted by the Co-GM’s computer' : 'it waits for the GM’s computer');
      // What players see is as it was either way: the attic's map, fetchable.
      assert.equal(rec(kit.g.vault(), 'playScenes', 's1')?.image ?? (await kit.g.pull().then(() => rec(kit.g.vault(), 'playScenes', 's1')?.image)), attic);
      // The GM's computer takes the table back: Sam's deletes nothing any more (the server refuses), whatever it asks.
      await t.gmBack();
      await t.host.takeOver();
      await t.settle();
      assert.equal(await t.cloud.as(SAM_USER).deletesFiles(t.host.space).catch(() => false), false);
      await assert.rejects(t.cloud.as(SAM_USER).deleteFiles(t.host.space, [{ audience: 'table', name: folder(t, 'table')[0]! }]), CloudError);
      // And the GM's own tidies what was left (the portrait's sealed copy, a player's no view shows: after a week).
      clock += UNUSED_FOR + 1000;
      await t.host.tidyNow();
      clock += UNUSED_FOR + 1000;
      await t.host.tidyNow();
      assert.equal(folder(t, KIT_USER).length, 0);
    } finally {
      kit.g.close();
      co.host.close();
      t.close();
    }
  });
}

test('a Co-GM named no longer deletes nothing at the table, though their computer ran it a moment ago', async () => {
  const cellar = `${randomUUID()}.png`;
  const own = new Map<string, Uint8Array>([[cellar, png()]]);
  const media = { gm: new Map<string, Uint8Array>(), player: new Map<string, Uint8Array>(), own };
  const t = await online({ media });
  const co = await coGm(t, { own, kept: media.player });
  try {
    await co.host.takeOver();
    await samDoes(t, [change('playScenes', 's1', { ...rec(co.box.vault, 'playScenes', 's1'), image: cellar })]);
    for (let i = 0; i < 50 && folder(t, 'table').length < 1; i++) {
      await co.host.settle();
      await sleep(20);
    }
    assert.equal(folder(t, 'table').length, 1);
    assert.equal(await t.cloud.as(SAM_USER).deletesFiles(t.host.space), true, 'while a Co-GM whose computer runs the table');
    // The GM names Sam Co-GM no longer (from their computer, which takes the table back to do it).
    await t.host.takeOver();
    await t.host.setCoGm(SAM_USER, false);
    await t.settle();
    assert.equal(await t.cloud.as(SAM_USER).deletesFiles(t.host.space), false);
    await assert.rejects(t.cloud.as(SAM_USER).deleteFiles(t.host.space, [{ audience: 'table', name: folder(t, 'table')[0]! }]), CloudError);
    assert.equal(folder(t, 'table').length, 1, 'still there');
  } finally {
    co.host.close();
    t.close();
  }
});

// -- Phase 11: Replace Invite Links, offered after a Co-GM is named no longer ------------------------------------

test('a Co-GM named no longer: the GM is offered Replace Invite Links, never made to; replaced, the old links let nobody in from any computer, and the new one names the GM’s newest list', async () => {
  const t = await online();
  const co = await coGm(t);
  const peek = (link: string) => peekInvite(t.cloud.as(LEE_USER), link);
  try {
    const old = await t.host.invite('The Sunken Lantern');
    assert.equal(t.host.status().oldLinks, undefined, 'nothing offered while nothing changed');
    await t.host.setCoGm(SAM_USER, false);
    await t.settle();
    assert.equal(t.host.status().oldLinks, true, 'offered');
    // Offered, not done: every link still works until the GM says.
    assert.equal((await peek(old)).offer.gm, 'Gwen');
    const before = (await t.cloud.as(GM_USER).invites(t.host.space)).length;
    assert.ok(before >= 2);
    // Keep Them: the offer is put away, the links work on.
    t.host.keepInvites();
    assert.equal(t.host.status().oldLinks, undefined);
    assert.equal((await t.cloud.as(GM_USER).invites(t.host.space)).length, before);
    assert.equal((await peek(old)).offer.campaign, 'The Sunken Lantern');
    // Sam a Co-GM again, and no longer again: offered again. This time the GM replaces them.
    await t.host.setCoGm(SAM_USER, true);
    assert.equal(t.host.status().oldLinks, undefined, 'naming a Co-GM offers nothing');
    await t.host.setCoGm(SAM_USER, false);
    await t.settle();
    assert.equal(t.host.status().oldLinks, true);
    const listed = (await rosterRow(t, await tableKeys(t, GM_USER, t.gmAccount))).roster;
    const fresh = await t.host.replaceInvites('The Sunken Lantern');
    await t.settle();
    assert.notEqual(fresh, old);
    assert.equal(t.host.status().oldLinks, undefined, 'done: not offered any more');
    assert.deepEqual([(await t.cloud.as(GM_USER).invites(t.host.space)).length, t.host.status().invites], [1, 1], 'one link, the new one');
    await assert.rejects(peek(old), CloudError, 'the old link has stopped working');
    // The new one names the newest of the GM's lists: whoever joins with it takes no older one (phase 9).
    const offered = await peek(fresh);
    assert.deepEqual(offered.card.floor, { e: listed.epoch, n: listed.n }, 'its floor is the list signed after Sam was named no longer');
    assert.equal(listed.members.some((m) => m.cogm), false);
    // Nobody at the table was touched: Sam still plays.
    assert.equal(t.guest.state.state, 'in');
    await t.guest.check();
    assert.equal(t.guest.state.state, 'in');
    // Somebody new joins with the new link, and is let in.
    const lee = await joins(t, LEE_USER, 'Lee', { link: fresh });
    assert.equal(lee.g.state.state, 'in');
    lee.g.close();
    // The GM's other computer has only the new link too, though it kept the old ones: it lets nobody in by them.
    const lap = await second(t);
    try {
      assert.equal(Object.keys(lap.host.state.invites).length, 1);
      assert.deepEqual(Object.keys(lap.host.state.invites), Object.keys(t.host.state.invites));
    } finally {
      lap.host.close();
    }
  } finally {
    co.host.close();
    t.close();
  }
});

// -- Phase 11: Co-GMs Can Remove Players, more thoroughly ------------------------------------------------------

/** Table Settings' Co-GMs Can Remove Players, set by the GM in their own window. */
const setRemoves = async (t: Table, on: boolean) => {
  const c = change('worlds', 'w1', { ...world(t.gm.vault), tabletop: { ...world(t.gm.vault).tabletop, table: { cogmRemoves: on } }, updatedAt: new Date().toISOString() });
  applyChanges(t.gm.vault, [copy(c)]);
  t.host.changed([c]);
  await t.host.upkeep();
  await t.settle();
};
const without = (v: VaultFile, user: string) => change('worlds', 'w1', { ...world(v), tabletop: { ...world(v).tabletop, members: world(v).tabletop.members.filter((m) => m.accountId !== user) }, updatedAt: new Date().toISOString() });
const atTable = (t: Table, user: string) => t.cloud.spaces.get(t.host.space)!.members.has(user);
const epochOf = (t: Table) => t.cloud.spaces.get(t.host.space)!.epoch;

test('Co-GMs Can Remove Players, on, with the GM’s computer running the table: a Co-GM takes a player off through it (a new key for everyone left), never another Co-GM, never the GM', async () => {
  const t = await online();
  const kit = await joins(t, KIT_USER, 'Kit');
  const lee = await joins(t, LEE_USER, 'Lee');
  const mae = await joins(t, MAE_USER, 'Mae');
  const co = await coGm(t);
  try {
    await setRemoves(t, true);
    await t.host.setCoGm(KIT_USER, true);
    await t.settle();
    await sleep(1100);
    await co.host.settle();
    // Sam (a Co-GM, his computer waiting) takes Lee out: the GM's computer judges it, and does it.
    await samDoes(t, [without(co.box.vault, LEE_USER)]);
    await t.settle();
    await t.host.upkeep();
    await t.settle();
    assert.equal(atTable(t, LEE_USER), false, 'Lee is off the table');
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER, MAE_USER].sort(), 'and out of the campaign');
    assert.equal(epochOf(t), 2, 'the table has a new key');
    assert.deepEqual(co.box.notes, [], 'nothing refused');
    // The new key reaches everyone left, signed by the GM (whose computer made it); Lee has none of it.
    for (const g of [kit.g, mae.g, t.guest]) {
      await g.check();
      await g.pull();
      assert.equal(g.state.roster?.epoch, 2);
      assert.equal(g.state.roster?.by, undefined, 'the GM’s own list');
      assert.deepEqual(g.state.roster?.members.map((m) => m.user).sort(), [GM_USER, SAM_USER, KIT_USER, MAE_USER].sort());
    }
    await lee.g.check();
    assert.equal(lee.g.state.state, 'out');
    assert.equal((await t.cloud.as(LEE_USER).keys(t.host.space).catch(() => [])).length, 0, 'no key of the table’s is Lee’s to fetch');
    // What's published next is sealed with the new key: the others open it, Lee's computer never has it.
    t.gm.saved([change('playScenes', 's1', { ...(t.gm.vault.playScenes as Record<string, object>).s1, name: 'The Crypt' })]);
    await t.settle();
    for (const g of [kit.g, mae.g]) {
      await g.pull();
      assert.equal(rec(g.vault(), 'playScenes', 's1')?.name, 'The Crypt');
    }
    await lee.g.pull().catch(() => {});
    assert.equal(rec(lee.g.vault(), 'playScenes', 's1')?.name, 'The Chapel', 'Lee has the table as it was when they left');
    // Another Co-GM is never a Co-GM's to take off: refused, said once, and Kit stays.
    await sleep(1100);
    await co.host.settle();
    await samDoes(t, [without(co.box.vault, KIT_USER)]);
    await t.settle();
    await t.host.upkeep();
    await t.settle();
    assert.equal(atTable(t, KIT_USER), true);
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER, MAE_USER].sort());
    assert.deepEqual(co.box.notes, [REFUSED_NOTE]);
    assert.equal(epochOf(t), 2, 'no new key for nothing');
    // And the server itself refuses a Co-GM's computer that asks, whatever it is: another Co-GM, the GM, or (not running the table) a player.
    const sam = t.cloud.as(SAM_USER);
    await assert.rejects(sam.removeMember(t.host.space, KIT_USER), CloudError);
    await assert.rejects(sam.removeMember(t.host.space, GM_USER), CloudError);
    await assert.rejects(sam.removeMember(t.host.space, MAE_USER), CloudError, 'his computer doesn’t run the table: the GM’s does it for him, or nobody');
    assert.deepEqual([atTable(t, KIT_USER), atTable(t, GM_USER), atTable(t, MAE_USER)], [true, true, true]);
  } finally {
    for (const g of [kit.g, lee.g, mae.g]) g.close();
    co.host.close();
    t.close();
  }
});

test('Co-GMs Can Remove Players turned off again: a Co-GM’s computer that runs the table takes nobody off from then, and the server refuses it; turned on, it does, and the GM’s computer, back, agrees', async () => {
  const t = await online();
  const kit = await joins(t, KIT_USER, 'Kit');
  const lee = await joins(t, LEE_USER, 'Lee');
  const co = await coGm(t);
  const samRuns = async () => {
    await sleep(1100);
    await co.host.settle();
    t.gmAway();
    await co.host.takeOver();
  };
  const gmBack = async () => {
    await t.gmBack();
    await t.host.takeOver();
    await t.settle();
  };
  const samRemoves = async (user: string) => {
    await samDoes(t, [without(co.box.vault, user)]);
    await co.host.settle();
    await co.host.upkeep();
    await co.host.settle();
    // (The verdict, handed back to Sam's player's side on the same computer.)
    await t.guest.settle();
    await sleep(30);
    await t.guest.settle();
  };
  try {
    // On, then off again before the GM leaves: the table has it off.
    await setRemoves(t, true);
    assert.equal(t.cloud.spaces.get(t.host.space)!.cogmRemoves, true);
    await setRemoves(t, false);
    assert.equal(t.cloud.spaces.get(t.host.space)!.cogmRemoves, false, 'the server is told as it’s turned off');
    await samRuns();
    await samRemoves(LEE_USER);
    assert.equal(atTable(t, LEE_USER), true, 'off: Sam’s computer, running the table, takes nobody off');
    assert.deepEqual(co.box.notes, [REFUSED_NOTE], 'said once');
    assert.equal(epochOf(t), 1);
    assert.deepEqual(members(co.box.vault), [SAM_USER, KIT_USER, LEE_USER].sort(), 'and the campaign has Lee still');
    await assert.rejects(t.cloud.as(SAM_USER).removeMember(t.host.space, LEE_USER), CloudError, 'nor does the server let it, asked directly');
    // The GM's computer, back, turns it on, and leaves again: now Sam's does.
    await gmBack();
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER, LEE_USER].sort());
    await setRemoves(t, true);
    await samRuns();
    await samRemoves(LEE_USER);
    assert.equal(atTable(t, LEE_USER), false, 'on: Lee is off the table');
    assert.equal(epochOf(t), 2, 'with a new key');
    await kit.g.check();
    await kit.g.pull();
    assert.deepEqual([kit.g.state.roster?.epoch, kit.g.state.roster?.by], [2, SAM_USER], 'which Kit takes from Sam’s computer, by the GM’s grant');
    await lee.g.check();
    assert.equal(lee.g.state.state, 'out');
    // The GM's computer, back: Lee is out of the GM's campaign too, the key stays, and the GM signs the list again.
    await gmBack();
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER].sort());
    assert.equal(epochOf(t), 2);
    await kit.g.pull();
    assert.deepEqual([kit.g.state.roster?.epoch, kit.g.state.roster?.by], [2, undefined]);
    // The GM turns it off mid-session, while their computer runs the table: a Co-GM's Remove is refused there too.
    await setRemoves(t, false);
    await sleep(1100);
    await co.host.settle();
    co.box.notes.length = 0;
    await samDoes(t, [without(co.box.vault, KIT_USER)]);
    await t.settle();
    await t.host.upkeep();
    await t.settle();
    assert.equal(atTable(t, KIT_USER), true);
    assert.deepEqual(co.box.notes, [REFUSED_NOTE]);
    assert.equal(epochOf(t), 2);
  } finally {
    kit.g.close();
    lee.g.close();
    co.host.close();
    t.close();
  }
});

test('a Co-GM named no longer takes nobody off, with Co-GMs Can Remove Players on: not through the table’s computer, not from the server', async () => {
  const t = await online();
  const kit = await joins(t, KIT_USER, 'Kit');
  const co = await coGm(t);
  try {
    await setRemoves(t, true);
    await sleep(1100);
    await co.host.settle();
    const asCoGm = copy(co.box.vault);
    await t.host.setCoGm(SAM_USER, false);
    await t.settle();
    assert.equal(t.guest.cogm, false);
    // Sam's computer sends what a Co-GM's would (the campaign without Kit): judged as a player's, it changes nothing.
    await samDoes(t, [without(asCoGm, KIT_USER)]);
    await t.settle();
    await t.host.upkeep();
    await t.settle();
    assert.equal(atTable(t, KIT_USER), true);
    assert.deepEqual(members(t.gm.vault), [SAM_USER, KIT_USER].sort());
    assert.equal(epochOf(t), 1);
    await assert.rejects(t.cloud.as(SAM_USER).removeMember(t.host.space, KIT_USER), CloudError);
    await assert.rejects(t.cloud.as(SAM_USER).takeTable(t.host.space, randomUUID()), CloudError, 'nor takes the table to do it');
    // Kit still plays.
    await kit.g.check();
    assert.equal(kit.g.state.state, 'in');
  } finally {
    kit.g.close();
    co.host.close();
    t.close();
  }
});
