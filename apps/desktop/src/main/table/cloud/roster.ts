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
 * Copied from Libretto (Libretto_Electron, src/main/cloud/roster.ts, December
 * 2026), with its roles (owner, editor, viewer) as the table's (gm, player)
 * and without what Libretto adds for editing together (how much one person
 * may hold, the cut at a key change).
 */
import { fromBase64, openRecord, sealRecord, signAs, signedBy, toBase64, type Account, type Bytes, type SpaceKeys } from '../../../shared/cloud/seal';
import type { TableRole } from './server';

export type RosterEntry = { user: string; /** Their public keys (base64): the one keys are sealed to, and the one they sign with. */ key: string; sign: string; role: TableRole; name: string; /** A player the GM named Co-GM: what they sign as the table's referee counts as the GM's. */ cogm?: boolean };
export type Roster = { epoch: number; n: number; members: RosterEntry[] };

const PEOPLE_MOST = 50;
export const rosterPlace = (space: string, epoch: number) => ({ space, id: 'roster', epoch });
const sorted = (members: RosterEntry[]) => [...members].sort((a, b) => (a.user < b.user ? -1 : a.user > b.user ? 1 : 0)).map((m) => ({ user: m.user, key: m.key, sign: m.sign, role: m.role, name: m.name.slice(0, 200), ...(m.cogm && m.role === 'player' ? { cogm: true } : {}) }));
const words = (members: RosterEntry[]) => new TextEncoder().encode(JSON.stringify(members));

/** What two lists differ by, if anything (to know whether a new one needs signing). */
export const rosterPrint = (epoch: number, members: RosterEntry[]): string => `${epoch} ${JSON.stringify(sorted(members))}`;

/** The list, signed by you (the table's GM) and sealed with the key it's for (`keys` has it). */
export async function sealRoster(gm: Account, space: string, keys: SpaceKeys, roster: Roster): Promise<Bytes> {
  const members = sorted(roster.members);
  const sig = await signAs(gm, 'table-roster', [space, roster.epoch, roster.n], words(members));
  return sealRecord(new TextEncoder().encode(JSON.stringify({ v: 1, epoch: roster.epoch, n: roster.n, members, sig: toBase64(sig) })), keys, rosterPlace(space, roster.epoch));
}

const b64Key = (v: unknown): v is string => typeof v === 'string' && fromBase64(v)?.length === 65;

/** A list as it's kept, opened: sealed with a key of the table's, signed by the holder of `gmSign`, and naming that holder as its one GM. Null: anything else. */
export async function openRoster(sealed: Uint8Array, keys: SpaceKeys, space: string, gmSign: Uint8Array): Promise<Roster | null> {
  for (const epoch of [...keys.keys()].sort((a, b) => b - a)) {
    const plain = await openRecord(sealed, keys, rosterPlace(space, epoch));
    if (!plain) continue;
    try {
      const said = JSON.parse(new TextDecoder().decode(plain)) as { v?: unknown; epoch?: unknown; n?: unknown; members?: unknown; sig?: unknown };
      const sig = typeof said.sig === 'string' ? fromBase64(said.sig) : null;
      if (said.v !== 1 || said.epoch !== epoch || !Number.isSafeInteger(said.n) || !Array.isArray(said.members) || said.members.length > PEOPLE_MOST || !sig) return null;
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
      if (!(await signedBy(gmSign, sig, 'table-roster', [space, epoch, said.n as number], words(members)))) return null;
      return { epoch, n: said.n as number, members };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Whether a list may be taken in place of the one held (`have`; none: any). For the same key it only grows: a higher
 * count, everybody who was in it still in it with the same keys (taking somebody out gives the table a new key, and
 * a list of its own). A newer key's list always may: it came signed by the GM.
 */
export function replaces(next: Roster, have: Roster | null | undefined): boolean {
  if (!have || next.epoch > have.epoch) return true;
  if (next.epoch < have.epoch) return false;
  if (next.n === have.n) return rosterPrint(next.epoch, next.members) === rosterPrint(have.epoch, have.members);
  if (next.n < have.n) return false;
  return have.members.every((was) => {
    const now = next.members.find((m) => m.user === was.user);
    return !!now && now.key === was.key && now.sign === was.sign && now.role === was.role;
  });
}
