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
 */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fromBase64, latestEpoch, makeAccount, type Account } from '../../../shared/cloud/seal';
import type { TableChange } from '../../../shared/ipc';
import { REFUSED_NOTE } from '../../../shared/table/online';
import { tableMessage } from '../../../shared/table/protocol';
import { applyChanges, type VaultFile } from '../transport';
import { cloudTable, memoryStore } from './fakeTable';
import { seeded } from './fakeServer';
import { TableGuest, type GuestDeps } from './guest';
import { TableHost, type HostDeps, type HostState } from './host';
import { playState, readLedger } from './ledger';
import { openRoster, sealRoster, type Roster } from './roster';
import { openKeys, sealKeyFromCoGm } from './sealing';
import { CloudError, type TableServer } from './server';

const GM = { id: 'gwen-local', name: 'Gwen', email: '' };
const SAM = { id: 'sam-local', name: 'Sam', email: '' };
const GM_USER = '11111111-1111-4111-8111-111111111111';
const SAM_USER = '22222222-2222-4222-8222-222222222222';
const KIT_USER = '33333333-3333-4333-8333-333333333333';
const LEE_USER = '44444444-4444-4444-8444-444444444444';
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
async function joins(t: Table, user: string, name: string, o: { link?: string; files?: Map<string, Uint8Array>; letIn?: boolean } = {}) {
  const { account } = await makeAccount(user);
  const shown: TableChange[] = [];
  const g = await TableGuest.join({ server: t.cloud.as(user), account, name, local: `${name.toLowerCase()}-local`, keep: () => {}, show: (c) => shown.push(...copy(c)), ...(o.files ? { store: memoryStore(o.files) } : {}) }, o.link ?? (await t.host.invite('The Sunken Lantern')));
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
async function coGm(t: Table, o: { own?: Map<string, Uint8Array>; kept?: Map<string, Uint8Array> } = {}) {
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
    assert.ok(t.cloud.ownerBytes(GM_USER) > 2000, 'it counts toward the GM\'s room');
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
    t.cloud.limits = { ...t.cloud.limits, table: 2 * 1024 * 1024 * 1024 };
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
