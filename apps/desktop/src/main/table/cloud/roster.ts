/**
 * roster.ts — who's at a table, as its GM says (docs/shared-table.md, "What
 * isn't trusted").
 *
 * Everybody let in has the table's key, and the server keeps the list of
 * members: neither says who somebody is. So the GM's computer signs the list
 * (each person's id, their two public keys as the GM's computer took them
 * from their hello, their name and their role) for the key in use, with a
 * count that only goes up, and seals it with that key. It's published as one
 * of the table's records (host.ts); a player takes it only if it's signed by
 * the GM key their invite named (guest.ts).
 *
 * A Co-GM's computer running the table (docs/shared-table.md, "A Co-GM runs
 * the table") signs the list too, when it lets somebody in or the table gets
 * a new key while the GM's computer is away. A player takes that only by a
 * chain from the GM's own signature: with each list the GM signs goes a
 * grant for each Co-GM it names (the GM's signature over that person's id and
 * keys, and which of the GM's lists it's from), and a Co-GM's list carries
 * the grants. Whoever opens it checks the grant with the GM key their invite
 * named, that it's not older than the newest of the GM's own lists they've
 * seen (so a Co-GM named no longer signs nothing that counts from the moment
 * the GM's next list is seen), that the list still has the one GM it had,
 * and that everyone it calls Co-GM has a grant of the GM's: a Co-GM makes no
 * Co-GM, and never changes who the GM is.
 *
 * Grants run out (docs/shared-table.md, phase 9): the GM's lists say when
 * they were signed, and so does each grant; one older than GRANT_FOR counts
 * for nobody, so a Co-GM is one only while the GM's computer has been at the
 * table lately (it signs again, GRANT_RENEW, whenever it's there). And an
 * invite says which of the GM's lists was the newest when it was made
 * (sealing.ts Card.floor): whoever joins with it takes no older list, and no
 * grant from one.
 *
 * Copied from Libretto (Libretto_Electron, src/main/cloud/roster.ts, December
 * 2026), with its roles (owner, editor, viewer) as the table's (gm, player)
 * and without what Libretto adds for editing together (how much one person
 * may hold, the cut at a key change).
 */
import { fromBase64, openRecord, sealRecord, signAs, signedBy, toBase64, type Account, type Bytes, type SpaceKeys } from '../../../shared/cloud/seal';
import type { TableRole } from './server';

export type RosterEntry = { user: string; /** Their public keys (base64): the one keys are sealed to, and the one they sign with. */ key: string; sign: string; role: TableRole; name: string; /** A player the GM named Co-GM: what they sign as the table's referee counts as the GM's. */ cogm?: boolean };
/** Which of the GM's own lists something stands on: the key's number it was for, and its count. */
export type GmPlace = { e: number; n: number };
/** The GM's word that somebody is a Co-GM (their signature over that person's id and both keys), as of one of the GM's lists. */
export type Grant = GmPlace & { sig: string; /** When the GM signed it (ms, the GM's computer's clock): it runs out GRANT_FOR after. */ t?: number };
/** How long the GM's word that somebody is a Co-GM counts after it was signed, and how old the GM's computer lets it get before signing again. */
export const GRANT_FOR = 30 * 24 * 3_600_000;
export const GRANT_RENEW = 24 * 3_600_000;
/** Whether a grant still counts at `now` (this computer's clock): signed, with a time, no longer ago than GRANT_FOR. */
export const grantFresh = (grant: Pick<Grant, 't'> | null | undefined, now: number): boolean => typeof grant?.t === 'number' && now - grant.t <= GRANT_FOR;
export type Roster = {
  epoch: number;
  n: number;
  members: RosterEntry[];
  /** When the GM signed it (ms, the GM's computer's clock; a Co-GM's list has none of its own). */
  t?: number;
  /** The GM's grants, by Co-GM (with every list the GM signs; carried by a Co-GM's). */
  grants?: Record<string, Grant>;
  /** A Co-GM's list: who signed it. Without: the GM's own. */
  by?: string;
  /** The GM's own list this one stands on (itself, if the GM signed it). */
  gm?: GmPlace;
};

const PEOPLE_MOST = 50;
export const rosterPlace = (space: string, epoch: number) => ({ space, id: 'roster', epoch });
const sorted = (members: RosterEntry[]) => [...members].sort((a, b) => (a.user < b.user ? -1 : a.user > b.user ? 1 : 0)).map((m) => ({ user: m.user, key: m.key, sign: m.sign, role: m.role, name: m.name.slice(0, 200), ...(m.cogm && m.role === 'player' ? { cogm: true } : {}) }));
const words = (members: RosterEntry[]) => new TextEncoder().encode(JSON.stringify(members));

/** Whether one of the GM's lists is the other, or a later one. */
export const notBefore = (a: GmPlace, b: GmPlace | null | undefined): boolean => !b || a.e > b.e || (a.e === b.e && a.n >= b.n);

const grantAbout = (space: string, at: GmPlace, m: { user: string; key: string; sign: string }, t?: number) => [space, at.e, at.n, m.user, m.key, m.sign, ...(t === undefined ? [] : [t])];
/** The GM's grant for a Co-GM, as of the GM's list `at`, signed at `t`. */
export async function signGrant(gm: Account, space: string, at: GmPlace, m: { user: string; key: string; sign: string }, t?: number): Promise<Grant> {
  return { e: at.e, n: at.n, sig: toBase64(await signAs(gm, 'table-cogm', grantAbout(space, at, m, t))), ...(t === undefined ? {} : { t }) };
}
/** Whether a grant is the GM's (the holder of `gmSign`) for that person, with those keys. */
export async function grantHolds(gmSign: Uint8Array, space: string, m: { user: string; key: string; sign: string }, grant: unknown): Promise<boolean> {
  const g = grant as Partial<Grant> | null;
  if (!g || typeof g !== 'object' || !Number.isSafeInteger(g.e) || !Number.isSafeInteger(g.n) || g.e! < 1 || g.n! < 1 || typeof g.sig !== 'string') return false;
  if (g.t !== undefined && !(Number.isSafeInteger(g.t) && g.t >= 0)) return false;
  const sig = fromBase64(g.sig);
  // (When it was signed is under the signature too: nobody makes an old grant young.)
  return Boolean(sig) && (await signedBy(gmSign, sig!, 'table-cogm', grantAbout(space, { e: g.e!, n: g.n! }, m, g.t)));
}

/** What two lists differ by, if anything (to know whether a new one needs signing). */
export const rosterPrint = (epoch: number, members: RosterEntry[]): string => `${epoch} ${JSON.stringify(sorted(members))}`;

/**
 * The list, signed and sealed with the key it's for (`keys` has it). By the table's GM: with a grant for each Co-GM
 * it names. By a Co-GM (`cogm`: the grants they hold, their own among them): signed by them, carrying the grants.
 */
export async function sealRoster(signer: Account, space: string, keys: SpaceKeys, roster: Roster, cogm?: { grants: Record<string, Grant> }): Promise<Bytes> {
  const members = sorted(roster.members);
  const place = rosterPlace(space, roster.epoch);
  if (cogm) {
    const grants = Object.fromEntries(members.filter((m) => m.cogm && cogm.grants[m.user]).map((m) => [m.user, cogm.grants[m.user]!]));
    const sig = await signAs(signer, 'table-roster-cogm', [space, roster.epoch, roster.n, signer.userId], words(members));
    return sealRecord(new TextEncoder().encode(JSON.stringify({ v: 2, epoch: roster.epoch, n: roster.n, members, by: signer.userId, grants, sig: toBase64(sig) })), keys, place);
  }
  const t = roster.t;
  const sig = await signAs(signer, 'table-roster', [space, roster.epoch, roster.n, ...(t === undefined ? [] : [t])], words(members));
  const grants: Record<string, Grant> = {};
  for (const m of members) if (m.cogm) grants[m.user] = await signGrant(signer, space, { e: roster.epoch, n: roster.n }, m, t);
  return sealRecord(new TextEncoder().encode(JSON.stringify({ v: 1, epoch: roster.epoch, n: roster.n, ...(t === undefined ? {} : { t }), members, sig: toBase64(sig), ...(Object.keys(grants).length ? { grants } : {}) })), keys, place);
}

const b64Key = (v: unknown): v is string => typeof v === 'string' && fromBase64(v)?.length === 65;

/**
 * A list as it's kept, opened: sealed with a key of the table's, naming the holder of `gmSign` as its one GM, and
 * signed by them; or (v 2) signed by a Co-GM it names, who holds the GM's grant, as does everyone else it calls
 * Co-GM, all from the same list of the GM's, which isn't older than `floor` (the newest of the GM's own this
 * computer has seen, or the one its invite named) and, given `now`, hasn't run out (GRANT_FOR). Null: anything else.
 */
export async function openRoster(sealed: Uint8Array, keys: SpaceKeys, space: string, gmSign: Uint8Array, floor?: GmPlace | null, now?: number): Promise<Roster | null> {
  for (const epoch of [...keys.keys()].sort((a, b) => b - a)) {
    const plain = await openRecord(sealed, keys, rosterPlace(space, epoch));
    if (!plain) continue;
    try {
      const said = JSON.parse(new TextDecoder().decode(plain)) as { v?: unknown; epoch?: unknown; n?: unknown; t?: unknown; members?: unknown; sig?: unknown; by?: unknown; grants?: unknown };
      const sig = typeof said.sig === 'string' ? fromBase64(said.sig) : null;
      if ((said.v !== 1 && said.v !== 2) || said.epoch !== epoch || !Number.isSafeInteger(said.n) || !Array.isArray(said.members) || said.members.length > PEOPLE_MOST || !sig) return null;
      const members: RosterEntry[] = [];
      for (const m of said.members as Record<string, unknown>[]) {
        if (typeof m !== 'object' || m === null || typeof m.user !== 'string' || m.user.length > 64 || !b64Key(m.key) || !b64Key(m.sign) || typeof m.name !== 'string' || m.name.length > 200) return null;
        if (m.role !== 'gm' && m.role !== 'player') return null;
        if (m.cogm !== undefined && !(m.cogm === true && m.role === 'player')) return null;
        members.push({ user: m.user, key: m.key, sign: m.sign, role: m.role, name: m.name, ...(m.cogm === true ? { cogm: true } : {}) });
      }
      // (Signed as it's written here: in order, and each person once.)
      if (JSON.stringify(sorted(members)) !== JSON.stringify(members) || new Set(members.map((m) => m.user)).size !== members.length) return null;
      const gms = members.filter((m) => m.role === 'gm');
      if (gms.length !== 1 || gms[0]!.sign !== toBase64(gmSign)) return null;
      const said_ = said.grants && typeof said.grants === 'object' && !Array.isArray(said.grants) ? (said.grants as Record<string, unknown>) : {};
      // The GM's grants that hold, for the people it calls Co-GM.
      const grants: Record<string, Grant> = {};
      for (const m of members) if (m.cogm && (await grantHolds(gmSign, space, m, said_[m.user]))) grants[m.user] = said_[m.user] as Grant;
      if (said.v === 1) {
        const t = said.t === undefined ? undefined : Number.isSafeInteger(said.t) && (said.t as number) >= 0 ? (said.t as number) : null;
        if (t === null || !(await signedBy(gmSign, sig, 'table-roster', [space, epoch, said.n as number, ...(t === undefined ? [] : [t])], words(members)))) return null;
        return { epoch, n: said.n as number, members, ...(t === undefined ? {} : { t }), ...(Object.keys(grants).length ? { grants } : {}), gm: { e: epoch, n: said.n as number } };
      }
      // A Co-GM's: one this list names, with the GM's grant; nobody called Co-GM without one, all from one list of the GM's.
      const by = members.find((m) => m.user === said.by && m.role === 'player' && m.cogm);
      const mine = by && grants[by.user];
      if (!by || !mine || !notBefore(mine, floor) || (now !== undefined && !grantFresh(mine, now))) return null;
      if (members.some((m) => m.cogm && (!grants[m.user] || grants[m.user]!.e !== mine.e || grants[m.user]!.n !== mine.n))) return null;
      if (!(await signedBy(fromBase64(by.sign)!, sig, 'table-roster-cogm', [space, epoch, said.n as number, by.user], words(members)))) return null;
      return { epoch, n: said.n as number, members, grants, by: by.user, gm: { e: mine.e, n: mine.n } };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Whether a list may be taken in place of the one held (`have`; none: any). For the same key it only grows: a higher
 * count, everybody who was in it still in it with the same keys (taking somebody out gives the table a new key, and
 * a list of its own). A newer key's list always may: it came signed by the GM. And so may one that stands on a later
 * list of the GM's own than the held one does (the GM's own next list, over one a Co-GM signed, whatever count that
 * Co-GM gave theirs: a Co-GM named no longer can't keep the GM's list out by counting high).
 */
export function replaces(next: Roster, have: Roster | null | undefined): boolean {
  if (!have || next.epoch > have.epoch) return true;
  if (next.epoch < have.epoch) return false;
  if (next.gm && have.gm && (next.gm.e !== have.gm.e || next.gm.n !== have.gm.n)) return notBefore(next.gm, have.gm);
  if (next.n === have.n) return rosterPrint(next.epoch, next.members) === rosterPrint(have.epoch, have.members);
  if (next.n < have.n) return false;
  return have.members.every((was) => {
    const now = next.members.find((m) => m.user === was.user);
    return !!now && now.key === was.key && now.sign === was.sign && now.role === was.role;
  });
}
