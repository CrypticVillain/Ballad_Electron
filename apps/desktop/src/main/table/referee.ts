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
 */
import os from 'node:os';
import type { TableCampaign, TableChange, TableInvite } from '../../shared/ipc';
import { tableMessage, type AnswerIntent, type CampaignView, type ChangesIntent, type CorrectionsView, type LeaveCampaignIntent, type LeaveSheetIntent } from '../../shared/table/protocol';
import { playerScene, type TableRecords } from '../../shared/walls';
import { forPlayer, fromPlayer, shownEffects } from '../tableAccess';
import type { TableAccount, VaultFile, WorldFile } from './transport';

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
 * stays out. `owner`: which account runs a campaign.
 */
export function mirrorTargets(read: Reader, owner: (worldId: string) => string | null, from: string, changes: TableChange[]): Map<string, TableChange[]> {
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
    out.set(to, [...(out.get(to) ?? []), { collection, id, record: { ...sheet, mine: to === player } }]);
  }
  return out;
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
