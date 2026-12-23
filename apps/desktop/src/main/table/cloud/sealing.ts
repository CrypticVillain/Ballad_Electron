/**
 * sealing.ts — what the table seals, with which key, and how a player knows
 * it's the GM's (docs/shared-table.md, decisions 2 and 4). All of it is
 * shared/cloud/seal.ts's sealing (Libretto's, bound to Ballad's name), put in
 * places of the table's own:
 *
 *   own copies     a table's keys as their GM keeps them: sealed with the GM's account key, which only the GM's
 *                  computers have (Libretto's spaceKeys.ts, sealOwn)
 *   a player's     the table's key comes to a player from the GM (seal.ts: sealFromOwner, a key only the two of them
 *                  can work out), so it can't be one the server made up
 *   their own key  a key for each player, for what's theirs alone (whispers to them, their own rolls): sealed to them
 *                  the same way, and kept as one of their records. Nobody else at the table can open what it seals
 *   an invite      the link's secret is after # (the server keeps a hash of a token worked out from it). Its card
 *                  (the campaign, and the GM's name and public keys, signed by the GM) is sealed with the secret; the
 *                  link ends with the fingerprint of the GM's signing key, so whoever opens it knows from the link
 *                  itself whose campaign it is. A newcomer's hello is sealed with a key worked out from the secret too:
 *                  the GM's computer, which made the link, can read it and lets them in (host.ts)
 *   records        each sealed with its audience's key (the table's, or one player's own) and signed by the GM
 *   live           the same, as live messages: signed by the GM with a count that only goes up, and when it was sent
 *   files          a map, a picture or a track (phase 4): sealed with a key of its own (worked out from the GM's account
 *                  key, the table, its audience and a hash of its bytes), which goes to the players only in its
 *                  manifest, a record sealed for its audience; named at the table by a keyed hash, so it says nothing
 */
import { keyPrint, openFromOwner, openPage, openRecord, randomBytes, sealFromOwner, sealPage, sealRecord, signAs, signedBy, toBase64, fromBase64, KEY_BYTES, SIGNATURE_BYTES, sealLive, openLive, type Account, type Bytes, type SpaceKeys, type RecordPlace } from '../../../shared/cloud/seal';
import type { KeyRow } from './server';

const utf8 = new TextEncoder();
const text = new TextDecoder();
const accountAsKey = (me: Account) => new Map([[1, me.accountKey]]);

// ── The table's keys ─────────────────────────────────────────────────────

const ownPlace = (space: string, epoch: number) => ({ space, id: `table-key/${epoch}`, epoch: 1 });
/** A table's key as its GM's own copy. */
export const sealOwn = (me: Account, key: Bytes, space: string, epoch: number): Promise<Bytes> => sealRecord(key, accountAsKey(me), ownPlace(space, epoch));

/**
 * A table's keys from your copies: the GM's own (sealed with their account key), or a player's from the GM (`gm`: the
 * GM's public key, as the invite named it). Keys after one that doesn't open are left out.
 */
export async function openKeys(me: Account, space: string, rows: KeyRow[], gm: Bytes | null): Promise<Map<number, Bytes>> {
  const keys = new Map<number, Bytes>();
  for (const row of [...rows].sort((a, b) => a.epoch - b.epoch)) {
    let key = await openRecord(row.sealed, accountAsKey(me), ownPlace(space, row.epoch));
    if (key?.length !== KEY_BYTES) key = gm ? await openFromOwner(me, gm, row.sealed, space, row.epoch) : null;
    if (!key || key.length !== KEY_BYTES) continue;
    keys.set(row.epoch, key);
  }
  return keys;
}

/** Where a player's own key is bound (not a table's key: a place of its own). */
const ownKeySpace = (space: string) => `${space}/player-key`;
export const newPlayerKey = (): Bytes => randomBytes(KEY_BYTES);
export const sealPlayerKey = (gm: Account, key: Bytes, publicKey: Bytes, space: string, player: string): Promise<Bytes> => sealFromOwner(gm, key, publicKey, ownKeySpace(space), 1, player);
export const openPlayerKey = (me: Account, gmKey: Bytes, sealed: Uint8Array, space: string): Promise<Bytes | null> => openFromOwner(me, gmKey, sealed, ownKeySpace(space), 1);

// ── Invites ──────────────────────────────────────────────────────────────

/** Who's inviting, to what: what the link's card says, signed by the GM. */
export type Card = { world: string; campaign: string; gm: { user: string; name: string; key: string; sign: string } };

const cardAbout = (space: string, invite: string, c: Card) => [space, invite, c.world, c.gm.user, c.gm.key, c.gm.sign];

export async function sealCard(gm: Account, secret: string, space: string, invite: string, card: Card): Promise<Bytes> {
  const said = JSON.stringify({ campaign: card.campaign.slice(0, 200), name: card.gm.name.slice(0, 200) });
  const sig = await signAs(gm, 'table-invite', cardAbout(space, invite, card), utf8.encode(said));
  return sealPage(utf8.encode(JSON.stringify({ v: 1, ...card, campaign: card.campaign.slice(0, 200), gm: { ...card.gm, name: card.gm.name.slice(0, 200) }, sig: toBase64(sig) })), secret, space, invite);
}

/** A card, opened with the link's secret and checked: signed by the signing key the link's fingerprint (`print`) names, and that key's holder is the table's GM (`owner`). Null: anything else. */
export async function openCard(sealed: Uint8Array, secret: string, space: string, invite: string, print: string, owner: string): Promise<Card | null> {
  const plain = await openPage(sealed, secret, space, invite);
  if (!plain || plain.length > 4096) return null;
  try {
    const c = JSON.parse(text.decode(plain)) as Record<string, unknown> & { gm?: Record<string, unknown> };
    const gm = c.gm;
    if (c.v !== 1 || typeof c.world !== 'string' || c.world.length > 100 || typeof c.campaign !== 'string' || c.campaign.length > 200 || !gm || typeof gm.user !== 'string' || gm.user !== owner || typeof gm.name !== 'string' || gm.name.length > 200 || typeof gm.key !== 'string' || typeof gm.sign !== 'string' || typeof c.sig !== 'string') return null;
    const [key, sign, sig] = [fromBase64(gm.key), fromBase64(gm.sign), fromBase64(c.sig)];
    if (key?.length !== 65 || sign?.length !== 65 || !sig) return null;
    if ((await keyPrint(sign)) !== print) return null;
    const card: Card = { world: c.world, campaign: c.campaign, gm: { user: gm.user, name: gm.name, key: gm.key, sign: gm.sign } };
    if (!(await signedBy(sign, sig, 'table-invite', cardAbout(space, invite, card), utf8.encode(JSON.stringify({ campaign: card.campaign, name: card.gm.name }))))) return null;
    return card;
  } catch {
    return null;
  }
}

/** What a newcomer's hello is sealed with: a key worked out from the link's secret (seal.ts's sealHello takes keys). */
export async function linkKeys(secret: string): Promise<SpaceKeys> {
  return new Map([[1, new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(`ballad-table-hello\u0000${secret}`)))]]);
}

// ── Records ──────────────────────────────────────────────────────────────

/** What the table publishes, as a record: the protocol's message (or the GM's word on something), signed by the GM, sealed with its audience's key. */
const recordAbout = (place: RecordPlace, audience: string) => [place.space, audience, place.id];

export async function sealSigned(gm: Account, keys: SpaceKeys, place: RecordPlace, audience: string, message: unknown): Promise<Bytes> {
  const m = JSON.stringify(message);
  const sig = await signAs(gm, 'table-record', recordAbout(place, audience), utf8.encode(m));
  return sealRecord(utf8.encode(JSON.stringify({ m, sig: toBase64(sig) })), keys, place);
}

/** A record, opened and checked: sealed for its place, signed by the GM. What it says (still to be checked for its shape), or undefined. */
export async function openSigned(sealed: Uint8Array, keys: SpaceKeys, place: RecordPlace, audience: string, gmSign: Uint8Array): Promise<unknown> {
  const plain = await openRecord(sealed, keys, place);
  if (!plain) return undefined;
  try {
    const said = JSON.parse(text.decode(plain)) as { m?: unknown; sig?: unknown };
    const sig = typeof said.sig === 'string' ? fromBase64(said.sig) : null;
    if (typeof said.m !== 'string' || !sig || !(await signedBy(gmSign, sig, 'table-record', recordAbout(place, audience), utf8.encode(said.m)))) return undefined;
    return JSON.parse(said.m) as unknown;
  } catch {
    return undefined;
  }
}

// ── Live ─────────────────────────────────────────────────────────────────

/** A live message's frame on the channel: sealed (d), the key's number (e), who it's for (a: 'table' or a player's id), the GM's session (f), its count (n). */
export type LiveFrame = { d: string; e: number; a: string; f: string; n: number };
const COUNT_BYTES = 6;
const liveAbout = (space: string, event: string, audience: string, session: string, epoch: number, n: number) => [space, event, audience, session, epoch, n];
const livePlace = (space: string, event: string, audience: string, session: string) => ({ space, part: audience, kind: `${event}:${session}` });

/** A live message from the GM: signed (over where it belongs, its session and count), then sealed with its audience's key in use. */
export async function sealLiveFrame(gm: Account, keys: SpaceKeys, epoch: number, space: string, event: string, audience: string, session: string, n: number, data: unknown): Promise<LiveFrame> {
  const body = utf8.encode(JSON.stringify(data));
  const out = new Uint8Array(SIGNATURE_BYTES + COUNT_BYTES + body.length);
  out.set(await signAs(gm, 'table-live', liveAbout(space, event, audience, session, epoch, n), body), 0);
  for (let i = 0; i < COUNT_BYTES; i++) out[SIGNATURE_BYTES + i] = Math.floor(n / 2 ** (8 * (COUNT_BYTES - 1 - i))) % 256;
  out.set(body, SIGNATURE_BYTES + COUNT_BYTES);
  const only = new Map([[epoch, keys.get(epoch)!]]);
  return { d: toBase64(await sealLive(out, only, livePlace(space, event, audience, session))), e: epoch, a: audience, f: session, n };
}

/** A live frame opened and checked: sealed with the key numbered `e` for its audience, signed by the GM over its count. What it says, or undefined. */
export async function openLiveFrame(frame: LiveFrame, keys: SpaceKeys, space: string, event: string, gmSign: Uint8Array): Promise<unknown> {
  const sealed = fromBase64(frame.d);
  const plain = sealed && (await openLive(sealed, keys, livePlace(space, event, frame.a, frame.f), frame.e));
  if (!plain || plain.length < SIGNATURE_BYTES + COUNT_BYTES) return undefined;
  let n = 0;
  for (let i = 0; i < COUNT_BYTES; i++) n = n * 256 + plain[SIGNATURE_BYTES + i]!;
  const body = plain.subarray(SIGNATURE_BYTES + COUNT_BYTES);
  if (n !== frame.n || !(await signedBy(gmSign, plain.subarray(0, SIGNATURE_BYTES), 'table-live', liveAbout(space, event, frame.a, frame.f, frame.e, n), body))) return undefined;
  try {
    return JSON.parse(text.decode(body)) as unknown;
  } catch {
    return undefined;
  }
}

// ── Files (phase 4: maps and music) ──────────────────────────────────────

/**
 * A file at the table: its name there and its own key, both worked out on the GM's computer from the GM's account key
 * (which only the GM's computers have), the table, who it's for, and a hash of its bytes. So the same picture is one
 * file however often it's shown (and the server learns neither its name nor what's in it); one for a player alone is
 * a file of its own, whose key goes only in their own records. Its key travels in its manifest, sealed with the
 * table's key (or the player's own), so the table's new key (somebody taken out) doesn't mean sending every map again.
 */
async function fileMac(gm: Account, label: string, space: string, audience: string, hash: string): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', gm.accountKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(`ballad-table-file\u0000${label}\u0000${space}\u0000${audience}\u0000${hash}`)));
}
export const fileName = async (gm: Account, space: string, audience: string, hash: string): Promise<string> => [...(await fileMac(gm, 'name', space, audience, hash)).subarray(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const fileKey = (gm: Account, space: string, audience: string, hash: string): Promise<Bytes> => fileMac(gm, 'key', space, audience, hash);

/** A file's bytes sealed with its key (AES-GCM, bound to the table and the file's name, as a record is). */
const filePlace = (space: string, name: string) => ({ space, id: `file/${name}`, epoch: 1 });
export const sealFile = (key: Bytes, bytes: Uint8Array, space: string, name: string): Promise<Bytes> => sealRecord(bytes, new Map([[1, key]]), filePlace(space, name));
export const openFile = (key: Bytes, sealed: Uint8Array, space: string, name: string): Promise<Bytes | null> => openRecord(sealed, new Map([[1, key]]), filePlace(space, name));

// ── The referee's state (phase 6: the GM's computers, one at a time) ──────

/**
 * What the computer that runs a table keeps for the next one of the GM's to run it (the intents it has taken, who's at
 * the table and with which keys, its invites' secrets): sealed with the GM's account key, which only the GM's computers
 * have, bound to the table. The server keeps it beside which computer runs the table, written with what's published.
 */
const refereePlace = (space: string) => ({ space, id: 'referee-state', epoch: 1 });
export const sealRefereeState = (gm: Account, space: string, state: unknown): Promise<Bytes> => sealRecord(utf8.encode(JSON.stringify(state)), accountAsKey(gm), refereePlace(space));
export async function openRefereeState(gm: Account, space: string, sealed: Uint8Array): Promise<unknown> {
  const plain = await openRecord(sealed, accountAsKey(gm), refereePlace(space));
  if (!plain) return undefined;
  try {
    return JSON.parse(text.decode(plain)) as unknown;
  } catch {
    return undefined;
  }
}
