/**
 * referee.ts — the GM's side of the table: the rules, with no transport and
 * no window (pure; tests in table.test.ts, through side.ts and a fake
 * transport). Given a campaign as its GM holds it and a player's intent
 * (shared/table/protocol.ts), it says what the campaign takes and what goes
 * back; given an account's sheets, where they're mirrored.
 *
 *   campaignView()        what an account may see of a campaign (the GM's planning never; a player: tableAccess forPlayer)
 *   judge()               a player's changes: what they may change (tableAccess fromPlayer; a scene: shared/walls playerScene), and corrections
 *   mirrorTargets()       a sheet changed in one vault: whose vault it's mirrored into (the GM's party copy, or the player's own)
 *   campaignsFor() / invitesFor() / inviteCountsFor()   what an account can play, and is invited to
 *   answered() / leftCampaign() / leftSheet()           an invite answered, a player leaving, a character leaving
 *   onlineView()          what a campaign online shows one audience (the table, or one player): nothing hidden at all
 *   judgeReferee()        the GM's own changes from a computer that doesn't run the table, and a Co-GM's: the GM's
 *                         rights at the table (a Co-GM's: all but the campaign's own things, and what only the GM decides)
 *   judgeOnline()         a player's changes online, on the GM's computer: stricter than judge() (only what they can see,
 *                         their own tokens moved, Table Settings as the campaign has them), and attacks' hits worked out
 */
import os from 'node:os';
import type { TableCampaign, TableChange, TableInvite } from '../../shared/ipc';
import { tableMessage, type AnswerIntent, type CampaignView, type ChangesIntent, type CorrectionsView, type LeaveCampaignIntent, type LeaveSheetIntent } from '../../shared/table/protocol';
import { withHits, ATTACK_ROLL, hitOrMiss, type HitResult } from '../../shared/table/hits';
import { coGmsRemove, COGM_FIXED_SETTINGS, refereeSettings } from '../../shared/table/settings';
import { inTheWay, playerScene, type TableRecords, type Wall } from '../../shared/walls';
import { forPlayer, fromPlayer, shownEffects } from '../tableAccess';
import { applyChanges, type TableAccount, type VaultFile, type WorldFile } from './transport';

/** A sheet, as far as mirroring it goes. */
export type Sheet = { id: string; worldId?: string | null; ownerAccountId?: string; deletedAt?: string | null; updatedAt?: string; mine?: boolean };

/** An account's records, by id (another's, through the transport). */
export type Reader = (accountId: string) => VaultFile | null;

export const isCampaign = (w: { section?: string; deletedAt?: string | null }) => !w.deletedAt && (w.section === 'tabletop' || w.section === 'dnd');

/** The GM's own planning, which no window at the table needs: never sent to one. */
export const GM_ONLY = new Set(['boards']);

/** The records a campaign's table needs: the campaign, its own records, and the music its scenes and encounters play. */
function campaignRecords(vault: VaultFile, worldId: string): Record<string, unknown> {
  const out: Record<string, unknown> = { version: vault.version };
  for (const [collection, records] of Object.entries(vault)) {
    if (!records || typeof records !== 'object' || collection === 'version' || GM_ONLY.has(collection)) continue;
    if (collection === 'worlds') out.worlds = { [worldId]: (records as Record<string, unknown>)[worldId] };
    else if (collection === 'music') out.music = records;
    else out[collection] = Object.fromEntries(Object.entries(records as Record<string, { worldId?: string }>).filter(([, r]) => r?.worldId === worldId));
  }
  return out;
}

/** A campaign as `to` may see it (its GM: everything but their planning), or null if there's no such campaign. */
export function campaignView(vault: VaultFile | null, ownerId: string, worldId: string, to: string): CampaignView | null {
  if (!vault?.worlds?.[worldId]) return null;
  const records = campaignRecords(vault, worldId);
  return tableMessage({ type: 'campaign', to, ownerId, worldId, records: ownerId === to ? records : forPlayer(records, to) });
}

/**
 * A player's changes, as the campaign (`stored`, with what's `owed` to it)
 * takes them: what they may not change left out, a scene down to its turn
 * order and the doors they may open or close. What was refused goes back as
 * corrections: a token's effects (as the player sees them), then scenes.
 */
export function judge(intent: ChangesIntent, stored: VaultFile | null, owed: TableChange[]): { taken: TableChange[]; corrections: CorrectionsView[] } {
  const { from: me, ownerId, changes: sent } = intent;
  const corrections: CorrectionsView[] = [];
  const back = (changes: TableChange[]) => changes.length && corrections.push(tableMessage({ type: 'corrections', to: me, ownerId, changes }));
  const taken = stored ? fromPlayer(sent, me, (collection, id) => ((stored[collection] as Record<string, Record<string, unknown>> | undefined)?.[id] ?? null) as never) : sent;
  // A token's timed effects they couldn't change: their window is told, so it shows the token as it is.
  back(taken.filter((c) => c.collection === 'tokens' && JSON.stringify(c.record) !== JSON.stringify(sent.find((x) => x.collection === c.collection && x.id === c.id)?.record)).map((c) => ({ ...c, record: c.record && shownEffects(c.record as never) })));
  if (!taken.some((c) => c.collection === 'playScenes')) return { taken, corrections };
  const records = { ...(stored ?? {}) } as Record<string, Record<string, unknown>>;
  // What the vault couldn't take yet counts too.
  for (const { collection, id, record } of owed) records[collection] = { ...records[collection], [id]: record };
  const scenes: TableChange[] = [];
  const out = taken.flatMap((c) => {
    if (c.collection !== 'playScenes') return [c];
    const record = playerScene(records as TableRecords, c.id, c.record as Record<string, unknown> | null, me);
    if (JSON.stringify(record) !== JSON.stringify(c.record)) scenes.push({ ...c, record });
    return record ? [{ ...c, record }] : [];
  });
  back(scenes);
  return { taken: out, corrections };
}

const isMember = (world: WorldFile | undefined, player: string) => !!world?.tabletop?.members?.some((m) => m.accountId === player);

/**
 * Sheets changed in one account's vault (`from`), and whose vault each is
 * mirrored into: the GM's party copy when the player's changes, the player's
 * own when the GM's does. The newer wins (a copy changed since isn't
 * overwritten by an older one). The GM trashing their copy leaves the
 * player's alone; a character that left a campaign (or went to another)
 * stays out. `owner`: which account runs a campaign; `online`: whether a GM
 * is online (on another computer), so the player's own fields stay theirs.
 */
export function mirrorTargets(read: Reader, owner: (worldId: string) => string | null, from: string, changes: TableChange[], online: (gm: string) => boolean = () => false): Map<string, TableChange[]> {
  const out = new Map<string, TableChange[]>();
  for (const { collection, id, record } of changes) {
    if (collection !== 'pcs' || !record) continue;
    const sheet = record as Sheet;
    const player = sheet.ownerAccountId;
    if (!player || !sheet.worldId) continue;
    const gm = owner(sheet.worldId);
    if (!gm || gm === player) continue;
    const to = from === player ? gm : from === gm ? player : null;
    if (!to || (to === player && sheet.deletedAt) || !isMember(read(gm)?.worlds?.[sheet.worldId], player)) continue;
    const there = (read(to)?.pcs as Record<string, Sheet> | undefined)?.[id];
    if (there?.updatedAt && sheet.updatedAt && there.updatedAt > sheet.updatedAt) continue;
    if (to === player && there && (there.worldId ?? null) !== sheet.worldId) continue;
    // A GM online (phase 5): what's the player's alone on their sheet (their folders, their calendar) never goes to the
    // GM's computer, and the GM's copy coming back leaves the player's as they have it.
    const mirrored = !online(gm) ? sheet : to === gm ? withoutOwn(sheet) : withOwn(sheet, there);
    out.set(to, [...(out.get(to) ?? []), { collection, id, record: { ...mirrored, mine: to === player } }]);
  }
  return out;
}

/**
 * What's a player's alone on their character's sheet (phase 5): where they keep it (a folder, the archive), their own
 * calendar, their own maps' arrangement and their sidebars. A GM online never gets them (judgeOnline keeps the GM's copy
 * as it has them); the GM's copy coming back to the player leaves theirs as they are.
 */
export const PLAYER_OWN = ['folder', 'archivedAt', 'schedule', 'mapFolders', 'layouts'] as const;
/** A sheet without what's the player's alone. */
export function withoutOwn<T extends object>(sheet: T): T {
  const out = { ...sheet } as Record<string, unknown>;
  for (const k of PLAYER_OWN) delete out[k];
  return out as T;
}
/** A sheet with the player's own `there` (their copy) put back. */
export function withOwn<T extends object>(sheet: T, there: object | undefined): T {
  const out = withoutOwn(sheet) as Record<string, unknown>;
  for (const k of PLAYER_OWN) if (there && k in there && (there as Record<string, unknown>)[k] !== undefined) out[k] = (there as Record<string, unknown>)[k];
  return out as T;
}

/** The campaigns `me` can play: its own (it's their GM), then the ones it's a member of. */
export function campaignsFor(accounts: TableAccount[], read: Reader, me: string): TableCampaign[] {
  const out: TableCampaign[] = [];
  for (const account of accounts) {
    const vault = read(account.id);
    for (const w of Object.values(vault?.worlds ?? {})) {
      if (!isCampaign(w)) continue;
      const owner = account.id === me;
      if (!owner && !w.tabletop?.members?.some((m) => m.accountId === me)) continue;
      out.push({ ownerId: account.id, ownerName: account.name || account.email.split('@')[0] || os.userInfo().username || 'Unnamed Account', worldId: w.id, name: w.name || 'Untitled Campaign', owner, ...(typeof w.tabletop?.ruleset === 'string' ? { ruleset: w.tabletop.ruleset } : {}) });
    }
  }
  return out.sort((a, b) => Number(b.owner) - Number(a.owner) || a.name.localeCompare(b.name));
}

const emailOf = (accounts: TableAccount[], id: string) => accounts.find((a) => a.id === id)?.email.trim().toLowerCase() ?? '';
const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b;

/** The campaigns `me` is invited to (by its email), not yet answered. */
export function invitesFor(accounts: TableAccount[], read: Reader, me: string): TableInvite[] {
  const email = emailOf(accounts, me);
  if (!email) return [];
  const out: TableInvite[] = [];
  for (const account of accounts) {
    if (account.id === me) continue;
    for (const w of Object.values(read(account.id)?.worlds ?? {})) {
      if (!isCampaign(w) || w.tabletop?.members?.some((m) => m.accountId === me)) continue;
      const invite = w.tabletop?.invites?.find((i) => sameEmail(i.email, email));
      if (invite) out.push({ ownerId: account.id, ownerName: account.name || account.email.split('@')[0] || 'A GM', worldId: w.id, name: w.name || 'Untitled Campaign', sentAt: invite.sentAt });
    }
  }
  return out.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

/** How many campaigns invite each account (by its email), not yet answered: by account id. */
export function inviteCountsFor(accounts: TableAccount[], read: Reader): Record<string, number> {
  const out: Record<string, number> = {};
  const worlds = accounts.map((a) => ({ owner: a.id, worlds: Object.values(read(a.id)?.worlds ?? {}).filter(isCampaign) }));
  for (const account of accounts) {
    const email = account.email.trim().toLowerCase();
    if (!email) continue;
    let n = 0;
    for (const { owner, worlds: list } of worlds) {
      if (owner === account.id) continue;
      for (const w of list) if (!w.tabletop?.members?.some((m) => m.accountId === account.id) && w.tabletop?.invites?.some((i) => sameEmail(i.email, email))) n++;
    }
    if (n) out[account.id] = n;
  }
  return out;
}

/** An invite answered: the campaign's change (its player now, or declined), or null if there's no such invite. */
export function answered(intent: AnswerIntent, stored: VaultFile | null): TableChange[] | null {
  const { from: me, email, ownerId, worldId, accept, at } = intent;
  const world = stored?.worlds?.[worldId];
  if (ownerId === me || !world || !email || !world.tabletop?.invites?.some((i) => sameEmail(i.email, email))) return null;
  const tabletop = { ...world.tabletop };
  tabletop.invites = (tabletop.invites ?? []).filter((i) => !sameEmail(i.email, email));
  tabletop.declined = (tabletop.declined ?? []).filter((i) => !sameEmail(i.email, email));
  if (!accept) tabletop.declined.push({ email, sentAt: at });
  if (accept && !tabletop.members?.some((m) => m.accountId === me)) tabletop.members = [...(tabletop.members ?? []), { accountId: me }];
  return [{ collection: 'worlds', id: worldId, record: { ...world, tabletop, updatedAt: at } }];
}

/** A player leaving a campaign: the campaign without them, and their characters there to the GM's Trash; null if they're not its player. */
export function leftCampaign(intent: LeaveCampaignIntent, stored: VaultFile | null): { changes: TableChange[]; sheets: string[] } | null {
  const { from: me, ownerId, worldId, at } = intent;
  const world = stored?.worlds?.[worldId];
  if (ownerId === me || !world?.tabletop?.members?.some((m) => m.accountId === me)) return null;
  const tabletop = { ...world.tabletop, members: world.tabletop.members.filter((m) => m.accountId !== me) };
  const sheets = Object.values((stored?.pcs as Record<string, Sheet> | undefined) ?? {}).filter((p) => p.worldId === worldId && p.ownerAccountId === me && !p.deletedAt);
  return { changes: [{ collection: 'worlds', id: worldId, record: { ...world, tabletop, updatedAt: at } }, ...sheets.map((p) => ({ collection: 'pcs', id: p.id, record: { ...p, deletedAt: at, updatedAt: at } }))], sheets: sheets.map((p) => p.id) };
}

/** A player's character leaving a campaign: the GM's party copy to their Trash, or null if there's none of theirs there. */
export function leftSheet(intent: LeaveSheetIntent, stored: VaultFile | null): TableChange[] | null {
  const { from: me, ownerId, pcId, at } = intent;
  if (ownerId === me) return null;
  const there = (stored?.pcs as Record<string, Sheet> | undefined)?.[pcId];
  if (!there || there.ownerAccountId !== me || there.deletedAt) return null;
  return [{ collection: 'pcs', id: pcId, record: { ...there, deletedAt: at, updatedAt: at } }];
}

// -- Online (docs/shared-table.md, phase 2) ----------------------------------

/** Who the table's own view (the audience every player reads) is for: nobody in particular, so nobody's whispers or macros. */
export const TABLE_AUDIENCE = '\u0000table';

type Rec = Record<string, unknown> & { id?: string; sceneId?: string; hidden?: boolean; deletedAt?: string | null; refId?: string | null; kind?: string; onId?: string; accountId?: string };
const live = (r: Rec | undefined): r is Rec => Boolean(r) && !r!.deletedAt;
const pick = (records: Record<string, Rec> | undefined, keep: (r: Rec) => boolean): Record<string, Rec> => Object.fromEntries(Object.entries(records ?? {}).filter(([, r]) => live(r) && keep(r)));

/** The music a scene plays (its tracks, its ambience, its soundboard): only these tracks of the GM's go. */
function tracksOf(scene: Rec | undefined): Set<string> {
  const out = new Set<string>();
  const add = (list: unknown) => Array.isArray(list) && list.forEach((x: { trackId?: unknown }) => typeof x?.trackId === 'string' && out.add(x.trackId));
  if (!scene) return out;
  const now = scene.nowPlaying as { trackId?: unknown } | null | undefined;
  if (typeof now?.trackId === 'string') out.add(now.trackId);
  add((scene.music as { tracks?: unknown } | undefined)?.tracks);
  add(scene.ambience);
  add(scene.soundboard);
  add(scene.sounds);
  return out;
}

/**
 * A campaign online, as one audience sees it (`audience`: a player's id, or TABLE_AUDIENCE for what every player
 * reads): stricter than campaignView, since this leaves the GM's computer. What a player may see (tableAccess
 * forPlayer: no one else's whispers or macros, no GM-only rolls, no hidden effects), and of that only what the
 * table shows: the shown or started scene, its tokens and handouts that aren't hidden, its marks, and the music it
 * plays; the chat and the game log; the party. A hidden token, a hidden handout, another scene, the GM's notes,
 * a pin only the GM sees, the campaign's invites: never. A token's creature or NPC goes as a stub (its picture and
 * armor class: what the token shows), never its sheet. Null: there's no such campaign.
 */
export function onlineView(vault: VaultFile | null, worldId: string, audience: string): Record<string, Record<string, Rec>> | null {
  const world = vault?.worlds?.[worldId] as (WorldFile & Rec & { tabletop?: Record<string, unknown> }) | undefined;
  if (!world || !isCampaign(world)) return null;
  const seen = forPlayer(campaignRecords(vault!, worldId), audience) as Record<string, Record<string, Rec>>;
  const t = (world.tabletop ?? {}) as Record<string, unknown> & { live?: { sceneId?: string } | null; members?: { accountId: string; name?: string }[] };
  const sceneId = t.live?.sceneId ?? null;
  const scene = sceneId ? seen.playScenes?.[sceneId] : undefined;
  const shown = live(scene) ? scene : undefined;
  const on = (r: Rec) => Boolean(shown) && r.sceneId === sceneId;
  const out: Record<string, Record<string, Rec>> = {};
  out.worlds = {
    [worldId]: {
      id: worldId,
      section: world.section,
      name: world.name ?? '',
      genre: '',
      era: '',
      summary: '',
      order: 0,
      createdAt: (world as Rec).createdAt ?? '',
      updatedAt: (world as Rec).updatedAt ?? '',
      deletedAt: null,
      tabletop: {
        nextSession: typeof t.nextSession === 'string' ? t.nextSession : '',
        ruleset: t.ruleset,
        members: (t.members ?? []).map((m) => ({ accountId: m.accountId, ...(typeof m.name === 'string' ? { name: m.name } : {}) })),
        live: shown ? t.live : null,
        ...(t.table !== undefined ? { table: t.table } : {}),
        ...(t.frozen !== undefined ? { frozen: t.frozen } : {}),
      },
    },
  };
  // The scene, without a pin only the GM sees.
  out.playScenes = shown ? { [sceneId!]: { ...shown, ...(Array.isArray(shown.pins) ? { pins: (shown.pins as { gmOnly?: boolean }[]).filter((p) => !p.gmOnly) } : {}) } } : {};
  const tokens = (out.tokens = pick(seen.tokens, (r) => on(r) && !r.hidden));
  const handouts = (out.handouts = pick(seen.handouts, (r) => on(r) && !r.hidden));
  out.marks = pick(seen.marks, (r) => on(r) && (!r.hidden || r.accountId === audience) && (r.onId === sceneId || Boolean(handouts[r.onId ?? ''])));
  out.templates = pick(seen.templates, on);
  // A card's targets: never their armor class (a creature's is the GM's to know); hit or miss, as Table Settings lets players see it.
  const rules = refereeSettings(t.table);
  out.tableLog = Object.fromEntries(Object.entries(pick(seen.tableLog, () => true)).map(([id, r]) => [id, withoutArmor(r, rules.targeting && rules.playersSeeHits)]));
  out.gameLog = pick(seen.gameLog, () => true);
  out.pcs = pick(seen.pcs, () => true);
  out.macros = pick(seen.macros, () => true);
  const tracks = tracksOf(shown);
  out.music = pick(seen.music, (r) => tracks.has(String(r.id)));
  // What a token stands for, as the token shows it: its picture, nothing of its sheet. Not even a creature's armor class:
  // players see hit or miss, never the number (Table Settings), and phase 3's hits are worked out on the GM's computer.
  const refs = (kind: string) => new Set(Object.values(tokens).filter((x) => x.kind === kind && typeof x.refId === 'string').map((x) => x.refId as string));
  const stub = (collection: 'monsters' | 'entries', kind: string) => {
    const wanted = refs(kind);
    const list = ((vault![collection] ?? {}) as Record<string, Rec>);
    out[collection] = Object.fromEntries(
      [...wanted].flatMap((id) => {
        const r = list[id];
        return live(r) ? [[id, { id, worldId: r.worldId ?? worldId, name: '', image: typeof r.image === 'string' ? r.image : undefined, createdAt: r.createdAt ?? '', updatedAt: r.updatedAt ?? '', deletedAt: null } as Rec]] : [];
      }),
    );
  };
  stub('monsters', 'monster');
  stub('entries', 'npc');
  return out;
}

/** A campaign's records with one account's id put in place of another's, wherever a value is exactly that id (the GM's local account becomes their Monospace account online; a player's, theirs on their computer). */
export function renamed<T>(value: T, from: string, to: string): T {
  if (!from || from === to) return value;
  const walk = (v: unknown): unknown => {
    if (v === from) return to;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k === from ? to : k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/** A chat entry's card as a player online may have it: no target's armor class; hit or miss only if they may see it (worked out here if the card has none yet). */
function withoutArmor(r: Rec, seesHits: boolean): Rec {
  const card = r.card as { rolls?: { label: string; total: number; natural?: number | null }[]; targets?: { ac?: number | null; hits?: (HitResult | null)[] }[] } | undefined;
  if (!card || !Array.isArray(card.targets) || !card.targets.length) return r;
  const attacks = (card.rolls ?? []).filter((x) => typeof x?.label === 'string' && ATTACK_ROLL.test(x.label));
  const targets = card.targets.map((target) => {
    const { ac, hits, ...rest } = target;
    const results = hits ?? attacks.map((a) => hitOrMiss(a, ac));
    return { ...rest, ac: null, ...(seesHits && results.length ? { hits: results } : {}) };
  });
  return { ...r, card: { ...card, targets } };
}

// -- Playing online (docs/shared-table.md, phase 3) --------------------------

/** What a player's window may change online, by collection: anything else is the GM's. */
const PLAYER_COLLECTIONS = new Set(['tokens', 'playScenes', 'tableLog', 'gameLog', 'macros', 'marks', 'templates', 'pcs']);
/** A sheet's fields only its GM changes online: which sheet it is, when it was made, and the account that plays it. */
const SHEET_FIXED = ['id', 'createdAt', 'ownerAccountId'];
/** How many characters one player may have in a campaign at once (bringing more is refused). */
const CHARACTERS_MOST = 4;
/** A token's fields that stay as the campaign has them whoever controls it: what it is, where it is, who it's for, and what the GM tells. */
const TOKEN_FIXED = ['id', 'worldId', 'sceneId', 'kind', 'refId', 'hidden', 'assignees', 'createdAt', 'deletedAt', 'ac', 'fate'];

type Store = Record<string, Record<string, Rec> | undefined>;

/** Whether `me` controls a token: one assigned to them, else (a party member's) their own character's. */
const controls = (records: Store, t: Rec, me: string) => (Array.isArray(t.assignees) ? (t.assignees as string[]).includes(me) : t.kind === 'pc' && typeof t.refId === 'string' && records.pcs?.[t.refId]?.ownerAccountId === me);

/** `fields` of `sent` put on `now` (a field `sent` hasn't, gone): the rest of `now` as it is. */
function only(now: Rec, sent: Rec, fields: string[]): Rec {
  const out: Rec = { ...now };
  for (const k of fields) {
    if (k in sent) out[k] = sent[k];
    else delete out[k];
  }
  if (typeof sent.updatedAt === 'string') out.updatedAt = sent.updatedAt;
  return out;
}

/** A creature's armor class as the campaign has it (the token's own, else its stat block's or sheet's), for working out a hit. */
function armorOf(records: Store, tokenId: string): number | null {
  const t = records.tokens?.[tokenId];
  if (!t || t.deletedAt) return null;
  if (typeof t.ac === 'number') return t.ac;
  const ref = typeof t.refId === 'string' ? t.refId : '';
  const from = t.kind === 'monster' ? records.monsters?.[ref] : t.kind === 'pc' ? records.pcs?.[ref] : undefined;
  return typeof from?.ac === 'number' ? from.ac : null;
}

/**
 * A player's changes online, as the GM's computer takes them (`stored`: the GM's vault; the intent's ids already the
 * GM's own). Stricter than judge(), which trusts the one computer's window to keep to what it shows: here a player
 * changes only what they can see (onlineView), in the campaign online, and of that:
 *
 *   tokens      the ones they control: anything but what a token is, where it is and who it's for (moved only as Table
 *               Settings lets them: not across a wall when walls stop tokens, nothing while the GM has undone something);
 *               others': only what their roll does (damage, if players may apply it to anyone; conditions and
 *               concentration, if the rules apply themselves) and the effects they caused (judge, tableAccess)
 *   scenes      the turn order and doors in reach (judge, shared/walls playerScene)
 *   chat, log   new entries as themselves (a private message to another player only if Table Settings allows), a card's
 *               targets' saves (judge); an attack's hit or miss worked out here, against the armor class only this
 *               computer has (shared/table/hits.ts)
 *   macros      their own (judge)
 *   marks, templates   their own, on the scene the table sees
 *   sheets      their own character (never someone else's, never moved to another campaign, never given to another
 *               player; the newer wins), the GM's copy marked as the GM's, without what's the player's alone (PLAYER_OWN);
 *               a character of theirs they bring (phase 5: in this campaign, played by them, in nobody else's place, a
 *               few at most); another's only as their roll does (damage, conditions, concentration)
 *
 * What's taken, and the truth for each change that wasn't taken as it was sent: the record as this player may see it
 * now (or null: gone, or never theirs to see), for their window to show.
 */
export function judgeOnline(intent: ChangesIntent, stored: VaultFile, worldId: string): { taken: TableChange[]; corrections: TableChange[] } {
  const me = intent.from;
  const records = stored as unknown as Store;
  const world = stored.worlds?.[worldId] as (WorldFile & Rec) | undefined;
  const t = (world?.tabletop ?? {}) as { members?: { accountId: string }[]; live?: { sceneId?: string } | null; frozen?: unknown; table?: unknown };
  const playing = Boolean(world && isCampaign(world) && t.members?.some((m) => m.accountId === me));
  const rules = refereeSettings(t.table);
  const view = playing ? onlineView(stored, worldId, me)! : {};
  const seen = (collection: string, id: string) => Boolean(view[collection]?.[id]);
  const sceneId = t.live?.sceneId ?? null;
  const get = (collection: string, id: string): Rec | null => records[collection]?.[id] ?? null;
  // What a roll does to a token or sheet that isn't theirs, as Table Settings lets it.
  const rolled = [...(rules.applyFromChat && rules.playersApply ? ['hp'] : []), ...(rules.applyRules ? ['conditions', 'concentrating'] : [])];
  const narrow = (c: TableChange): TableChange | null => {
    if (!playing || !PLAYER_COLLECTIONS.has(c.collection)) return null;
    const sent = c.record as Rec | null;
    const now = get(c.collection, c.id);
    if ((sent && sent.worldId !== worldId) || (now && now.worldId !== worldId)) return null;
    // (A character of theirs that left, being brought back, isn't at the table to be seen.)
    const back = c.collection === 'pcs' && now?.deletedAt && now.ownerAccountId === me;
    if (now && !seen(c.collection, c.id) && !back) return null;
    switch (c.collection) {
      case 'tokens': {
        if (!now || !sent) return null;
        if (!controls(records, now, me)) return { ...c, record: { ...only(now, sent, rolled), effects: sent.effects } };
        const out: Rec = { ...sent };
        for (const k of TOKEN_FIXED) {
          if (k in now) out[k] = now[k];
          else delete out[k];
        }
        const moved = sent.x !== now.x || sent.y !== now.y;
        const walls = (get('playScenes', String(now.sceneId))?.walls ?? []) as Wall[];
        if (moved && (t.frozen || (rules.wallsStopTokens && inTheWay(now as never, sent as never, walls)))) {
          out.x = now.x;
          out.y = now.y;
        }
        return { ...c, record: out };
      }
      case 'playScenes':
        return now ? c : null;
      case 'tableLog':
      case 'gameLog': {
        // A private message to another player, when Table Settings keeps them to the GM: refused.
        const to = sent && !now && Array.isArray(sent.to) ? (sent.to as string[]) : [];
        if (!rules.playerWhispers && to.some((x) => x !== me && x !== intent.ownerId)) return null;
        return c;
      }
      case 'macros':
        return c;
      case 'marks':
      case 'templates': {
        if ((now && now.accountId !== me) || (sent && sent.accountId !== me)) return null;
        if (sent && (sent.sceneId !== sceneId || (now && now.sceneId !== sent.sceneId))) return null;
        if (sent && c.collection === 'marks' && sent.onId !== sceneId && !seen('handouts', String(sent.onId))) return null;
        return c;
      }
      case 'pcs': {
        if (!sent) return null;
        // A character of theirs they bring (phase 5): into the party, as the GM's copy of their sheet. One that left
        // and is brought back too; never in place of somebody else's, and only so many at once.
        if (!now || (now.deletedAt && now.ownerAccountId === me)) {
          if (sent.ownerAccountId !== me || sent.worldId !== worldId || sent.deletedAt || typeof sent.id !== 'string' || sent.id !== c.id) return null;
          const theirs = Object.values(records.pcs ?? {}).filter((p) => p.worldId === worldId && p.ownerAccountId === me && !p.deletedAt && p.id !== c.id);
          if (theirs.length >= CHARACTERS_MOST) return null;
          return { ...c, record: { ...withoutOwn(sent), ...(now ? { createdAt: now.createdAt } : {}), mine: false } };
        }
        if (now.deletedAt) return null;
        if (now.ownerAccountId !== me) return seen('pcs', c.id) ? { ...c, record: only(now, sent, rolled) } : null;
        if (sent.ownerAccountId !== me || (sent.worldId ?? null) !== worldId) return null;
        if (typeof now.updatedAt === 'string' && typeof sent.updatedAt === 'string' && now.updatedAt > sent.updatedAt) return null;
        // Their own sheet, theirs to change by hand, all of it: but not what makes it this campaign's or theirs (the
        // GM's to say), and what's the player's alone stays out of the GM's copy.
        const out: Rec = { ...withoutOwn(sent), mine: false };
        for (const k of SHEET_FIXED) {
          if (k in now) out[k] = now[k];
          else delete out[k];
        }
        for (const k of PLAYER_OWN) if (k in now) out[k] = now[k];
        return { ...c, record: out };
      }
    }
    return null;
  };
  const narrowed = intent.changes.flatMap((c) => {
    const n = narrow(c);
    return n ? [n] : [];
  });
  const judged = narrowed.length ? judge({ ...intent, changes: narrowed }, stored, []).taken : [];
  // An attack's hit or miss against each target, worked out here (Table Settings: when there are targets at all).
  const taken = judged
    .map((c) => {
      const card = (c.record as Rec | null)?.card as Parameters<typeof withHits>[0] | undefined;
      // (Only against what they can see: a hidden token's armor class says nothing to them, not even by a miss.)
      return c.collection === 'tableLog' && card && rules.targeting ? { ...c, record: { ...(c.record as Rec), card: withHits(card, (id) => (seen('tokens', id) ? armorOf(records, id) : null)) } } : c;
    })
    // (What changes nothing isn't a change.)
    .filter((c) => JSON.stringify(c.record ?? null) !== JSON.stringify(get(c.collection, c.id)));
  const byKey = new Map(judged.map((c) => [`${c.collection}/${c.id}`, c]));
  const wrong = intent.changes.filter((c) => {
    const got = byKey.get(`${c.collection}/${c.id}`);
    return !got || JSON.stringify(got.record ?? null) !== JSON.stringify(c.record ?? null);
  });
  if (!wrong.length) return { taken, corrections: [] };
  const after = JSON.parse(JSON.stringify(stored)) as VaultFile;
  applyChanges(after, taken);
  const truth = playing ? onlineView(after, worldId, me)! : {};
  return { taken, corrections: wrong.map((c) => ({ collection: c.collection, id: c.id, record: truth[c.collection]?.[c.id] ?? null })) };
}

// -- The GM's rights, from another computer (the shared table: a Co-GM runs the table) ------------------------------

/** What of a campaign's own record (the world) a Co-GM changes: the scene everyone sees, the board frozen or not, and Table Settings (all but COGM_FIXED_SETTINGS). */
const COGM_WORLD = ['live', 'frozen'] as const;
const RECORDS = /^[A-Za-z][A-Za-z0-9]{0,40}$/;
/** Whether two records say the same (whatever order their fields are in). */
const ordered = (v: unknown): unknown => (Array.isArray(v) ? v.map(ordered) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordered((v as Record<string, unknown>)[k])])) : v);
const alike = (a: unknown, b: unknown) => JSON.stringify(ordered(a ?? null)) === JSON.stringify(ordered(b ?? null));
/** A world as a window on another computer sent it, without what that computer added for itself (the GM's name). */
function asSent(world: Rec): Rec {
  const t = world.tabletop;
  if (!t || typeof t !== 'object') return world;
  const { gmName: _name, ...tabletop } = t as Record<string, unknown>;
  return { ...world, tabletop };
}

/**
 * The world as a Co-GM may leave it: as it is, with the scene shown, the board's freeze and Table Settings as they
 * sent them (never the settings that are the GM's alone); and, if the GM's Table Settings let Co-GMs remove players,
 * without a player they took out (never a Co-GM, never anybody added: who's at the table is let in, not written in).
 */
function coGmWorld(now: Rec, sent: Rec): Rec {
  const was = (now.tabletop ?? {}) as Record<string, unknown>;
  const asked = (sent.tabletop && typeof sent.tabletop === 'object' ? sent.tabletop : {}) as Record<string, unknown>;
  const tabletop: Record<string, unknown> = { ...was };
  for (const k of COGM_WORLD) {
    if (k in asked) tabletop[k] = asked[k];
    else delete tabletop[k];
  }
  if (asked.table && typeof asked.table === 'object' && !Array.isArray(asked.table)) {
    const table: Record<string, unknown> = { ...(asked.table as Record<string, unknown>) };
    const fixed = (was.table && typeof was.table === 'object' ? was.table : {}) as Record<string, unknown>;
    for (const k of COGM_FIXED_SETTINGS) {
      if (k in fixed) table[k] = fixed[k];
      else delete table[k];
    }
    tabletop.table = table;
  }
  if (coGmsRemove(was.table) && Array.isArray(was.members) && Array.isArray(asked.members)) {
    const left = new Set((asked.members as { accountId?: unknown }[]).map((m) => m?.accountId));
    const coGms = new Set(Array.isArray(sent.$coGms) ? (sent.$coGms as string[]) : []);
    tabletop.members = (was.members as { accountId: string }[]).filter((m) => left.has(m.accountId) || coGms.has(m.accountId));
  }
  return { ...now, tabletop, ...(typeof sent.updatedAt === 'string' ? { updatedAt: sent.updatedAt } : {}) };
}

/**
 * What a Co-GM deletes without having made it (for good, or to the Trash): what a session puts on the table and takes
 * off it again. Tokens, marks, templates (an effect's area), and lines of the chat and the game log (moderating).
 */
export const COGM_DELETES = new Set(['tokens', 'marks', 'templates', 'tableLog', 'gameLog']);

/**
 * Whether a Co-GM (`me`) may delete a record of the campaign (`now`, as it is), for good or to the Trash:
 *
 *   yes    what a session puts on the table (COGM_DELETES); their own macros; and anything a Co-GM made at the table
 *          (`made`: a creature added during the session, a scene or a handout of theirs), except a sheet somebody
 *          else plays
 *   never  the campaign (coGmWorld); a scene or map, a handout, a note, a creature or anything else from the GM's
 *          prep (nothing says a Co-GM made it); a player's character
 *
 * Walls and doors are fields of a scene, and effects fields of a token: changing those is a change, not a deletion.
 * The line is what can't be put back by whoever's at the table: a token or a chat line is cheap, and its Undo is the
 * record sent again; the GM's prep took an evening, and its Trash is on the GM's computer, not the Co-GM's.
 */
export function coGmDeletes(collection: string, now: Rec, me: string, made: boolean): boolean {
  if (COGM_DELETES.has(collection)) return true;
  if (collection === 'macros') return now.accountId === me;
  if (collection === 'pcs') return made && (!now.ownerAccountId || now.ownerAccountId === me);
  return made;
}

/**
 * Changes to a campaign from somebody with the GM's rights at the table, on the computer that runs it: the GM's own
 * (`who` 'gm': made on another of their computers, or kept aside when that one lost the table), or a Co-GM's ('cogm').
 * Anything of this campaign is theirs to change (its scenes, tokens, chat, handouts, sheets, music), as the GM's own
 * Play window changes it. Never another campaign's record, or anything that isn't a campaign's. A Co-GM, besides,
 * never the GM's planning (GM_ONLY), and of the campaign's own record only what a session needs (coGmWorld): not its
 * name, not deleting it, not who's in it beyond taking a player out when the GM allowed that (`coGms`: who the
 * Co-GMs are, never taken out by one), not the Table Settings that are the GM's alone. And a Co-GM deletes (for good,
 * or to the Trash) only what coGmDeletes says: `made`, the records (`<collection>/<id>`) a Co-GM made at this table.
 * What they deleted they put back as the GM does (Undo sends the record again, or takes it out of the Trash).
 *
 * What's taken, and the truth for each change that wasn't taken as it was sent (the record as the campaign has it).
 */
export function judgeReferee(intent: ChangesIntent, stored: VaultFile, worldId: string, who: 'gm' | 'cogm', coGms: string[] = [], made: ReadonlySet<string> = new Set()): { taken: TableChange[]; corrections: TableChange[] } {
  const records = stored as unknown as Store;
  const get = (collection: string, id: string): Rec | null => records[collection]?.[id] ?? null;
  const taken: TableChange[] = [];
  const corrections: TableChange[] = [];
  const world = stored.worlds?.[worldId] as (WorldFile & Rec) | undefined;
  for (const c of intent.changes) {
    const now = get(c.collection, c.id);
    const sent = c.record as Rec | null;
    let record: Rec | null | undefined;
    if (!world || !RECORDS.test(c.collection) || c.collection === 'meta' || c.collection === 'media') record = undefined;
    else if (c.collection === 'worlds') {
      if (c.id !== worldId || !now) record = undefined;
      else if (who === 'gm') record = sent && sent.id === worldId ? asSent(sent) : undefined;
      else record = sent && sent.id === worldId ? coGmWorld(now, { ...sent, $coGms: coGms }) : undefined;
    } else if (who === 'cogm' && GM_ONLY.has(c.collection)) record = undefined;
    else if ((sent && (sent.worldId !== worldId || sent.id !== c.id)) || (now && now.worldId !== worldId) || (!sent && !now)) record = undefined;
    // (A Co-GM deleting it, for good or to the Trash: only what a session puts on the table, or a Co-GM made there.)
    else if (who === 'cogm' && now && (!sent || (sent.deletedAt && !now.deletedAt)) && !coGmDeletes(c.collection, now, intent.from, made.has(`${c.collection}/${c.id}`))) record = undefined;
    else record = sent;
    // (Not theirs to change: as it is. Theirs in part: what of it is.)
    const same = record !== undefined && alike(record, c.collection === 'worlds' && sent ? asSent(sent) : sent);
    if (record !== undefined && !alike(record, now)) taken.push({ collection: c.collection, id: c.id, record });
    if (!same) corrections.push({ collection: c.collection, id: c.id, record: record === undefined ? now : record });
  }
  return { taken, corrections };
}
