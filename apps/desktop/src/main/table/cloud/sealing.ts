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
 *   from a Co-GM   a key made or handed on by a Co-GM's computer while it runs the table: sealed from them, with the
 *                  GM's grant that they're a Co-GM (roster.ts), so it still chains from the GM's signature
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
 * A table's key from a Co-GM whose computer runs the table (they let somebody in, or gave the table a new key, while
 * the GM's computer was away): who they are (their id and both public keys), the GM's grant for them (roster.ts: the
 * GM's signature that they're a Co-GM), and the key sealed from them to whoever it's for. Whoever opens it checks the
 * grant first (openKeys `cogm`): the key counts only by a chain from the GM's signature. As bytes: a mark, their id,
 * their two keys, the grant (which of the GM's lists, when it was signed, and the signature), then the sealed key.
 * (BCK1, before grants said when they were signed, is still read: such a grant has run out for whoever hasn't
 * taken its key already.)
 */
const COGM_COPY = utf8.encode('BCK2');
const COGM_COPY_1 = utf8.encode('BCK1');
const UUID_BYTES = 36;
export type CoGmCopy = { user: string; key: string; sign: string; grant: { e: number; n: number; sig: string; t?: number } };
export async function sealKeyFromCoGm(cogm: Account, grant: { e: number; n: number; sig: string; t?: number }, key: Bytes, publicKey: Bytes, space: string, epoch: number, to: string): Promise<Bytes> {
  const sealed = await sealFromOwner(cogm, key, publicKey, space, epoch, to);
  const sig = fromBase64(grant.sig);
  if (cogm.userId.length !== UUID_BYTES || sig?.length !== SIGNATURE_BYTES || !Number.isSafeInteger(grant.t)) throw new Error('Not a Co-GM’s grant.');
  const out = new Uint8Array(COGM_COPY.length + UUID_BYTES + 65 + 65 + 16 + SIGNATURE_BYTES + sealed.length);
  let at = 0;
  const put = (b: Uint8Array) => {
    out.set(b, at);
    at += b.length;
  };
  put(COGM_COPY);
  put(utf8.encode(cogm.userId));
  put(cogm.publicKey);
  put(cogm.signPublic);
  const view = new DataView(out.buffer);
  view.setUint32(at, grant.e);
  view.setUint32(at + 4, grant.n);
  view.setFloat64(at + 8, grant.t!);
  at += 16;
  put(sig);
  put(sealed);
  return out;
}
/** A key's copy read as a Co-GM's: who made it, the grant they show, and the sealed key; null, it isn't one. */
export function coGmCopy(bytes: Uint8Array): (CoGmCopy & { sealed: Uint8Array }) | null {
  const timed = !COGM_COPY.some((b, i) => bytes[i] !== b);
  const place = timed ? 16 : 8;
  const head = COGM_COPY.length + UUID_BYTES + 65 + 65 + place + SIGNATURE_BYTES;
  if (bytes.length <= head || (!timed && COGM_COPY_1.some((b, i) => bytes[i] !== b))) return null;
  let at = COGM_COPY.length;
  const take = (n: number) => bytes.subarray(at, (at += n));
  const user = text.decode(take(UUID_BYTES));
  const key = toBase64(take(65));
  const sign = toBase64(take(65));
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, place);
  at += place;
  const sig = toBase64(take(SIGNATURE_BYTES));
  if (!/^[0-9a-f-]{36}$/.test(user)) return null;
  const t = timed ? view.getFloat64(8) : undefined;
  if (t !== undefined && !(Number.isSafeInteger(t) && t >= 0)) return null;
  return { user, key, sign, grant: { e: view.getUint32(0), n: view.getUint32(4), sig, ...(t === undefined ? {} : { t }) }, sealed: bytes.subarray(at) };
}

/**
 * A table's keys from your copies: the GM's own (sealed with their account key), or a player's from the GM (`gm`: the
 * GM's public key, as the invite named it), or from a Co-GM whose computer ran the table (`cogm` says whether their
 * grant is the GM's and still counts; without it, none does). Keys after one that doesn't open are left out.
 */
export async function openKeys(me: Account, space: string, rows: KeyRow[], gm: Bytes | null, cogm?: (copy: CoGmCopy) => Promise<boolean>): Promise<Map<number, Bytes>> {
  const keys = new Map<number, Bytes>();
  for (const row of [...rows].sort((a, b) => a.epoch - b.epoch)) {
    let key = await openRecord(row.sealed, accountAsKey(me), ownPlace(space, row.epoch));
    const from = key?.length === KEY_BYTES ? null : coGmCopy(row.sealed);
    if (from) key = cogm && (await cogm(from)) ? await openFromOwner(me, fromBase64(from.key)!, from.sealed, space, row.epoch) : null;
    else if (key?.length !== KEY_BYTES) key = gm ? await openFromOwner(me, gm, row.sealed, space, row.epoch) : null;
    if (!key || key.length !== KEY_BYTES) continue;
    keys.set(row.epoch, key);
  }
  return keys;
}

/** Where a player's own key is bound (not a table's key: a place of its own). */
const ownKeySpace = (space: string) => `${space}/player-key`;
export const newPlayerKey = (): Bytes => randomBytes(KEY_BYTES);
/** (`gm`: whoever seals it, the GM, or a Co-GM whose computer let the player in; the record says which, guest.ts.) */
export const sealPlayerKey = (gm: Account, key: Bytes, publicKey: Bytes, space: string, player: string): Promise<Bytes> => sealFromOwner(gm, key, publicKey, ownKeySpace(space), 1, player);
export const openPlayerKey = (me: Account, gmKey: Bytes, sealed: Uint8Array, space: string): Promise<Bytes | null> => openFromOwner(me, gmKey, sealed, ownKeySpace(space), 1);

// ── Invites ──────────────────────────────────────────────────────────────

/**
 * Who's inviting, to what: what the link's card says, signed by the GM. `floor`: which of the GM's own lists of who's
 * at the table was the newest when the invite was made (the key's number and the list's count, roster.ts): whoever
 * joins with it takes no older list, and no Co-GM's grant from one, whatever the server shows them.
 */
export type Card = { world: string; campaign: string; gm: { user: string; name: string; key: string; sign: string }; floor?: { e: number; n: number } };

const cardAbout = (space: string, invite: string, c: Card) => [space, invite, c.world, c.gm.user, c.gm.key, c.gm.sign];
/** What of a card is signed besides where it belongs (the floor too, when it has one). */
const cardSaid = (c: Card) => JSON.stringify({ campaign: c.campaign, name: c.gm.name, ...(c.floor ? { floor: { e: c.floor.e, n: c.floor.n } } : {}) });

export async function sealCard(gm: Account, secret: string, space: string, invite: string, card: Card): Promise<Bytes> {
  const cut: Card = { ...card, campaign: card.campaign.slice(0, 200), gm: { ...card.gm, name: card.gm.name.slice(0, 200) } };
  const sig = await signAs(gm, 'table-invite', cardAbout(space, invite, cut), utf8.encode(cardSaid(cut)));
  return sealPage(utf8.encode(JSON.stringify({ v: 1, ...cut, sig: toBase64(sig) })), secret, space, invite);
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
    const f = c.floor as { e?: unknown; n?: unknown } | undefined;
    if (f !== undefined && !(f && typeof f === 'object' && Number.isSafeInteger(f.e) && Number.isSafeInteger(f.n) && (f.e as number) >= 1 && (f.n as number) >= 1)) return null;
    const card: Card = { world: c.world, campaign: c.campaign, gm: { user: gm.user, name: gm.name, key: gm.key, sign: gm.sign }, ...(f ? { floor: { e: f.e as number, n: f.n as number } } : {}) };
    if (!(await signedBy(sign, sig, 'table-invite', cardAbout(space, invite, card), utf8.encode(cardSaid(card))))) return null;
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
 * The referee's key (the shared table's issue 2: a Co-GM): what only the computers that may run the table open, the GM's
 * and each Co-GM's. Made by the GM's computer; its copies are records of the referee's own audience (0038 'referee'),
 * one for each who has it: the GM's sealed with their account key, a Co-GM's sealed from the GM to them (they know the
 * GM made it). When a Co-GM is no longer one, it's made again (`re`, its number, goes up) and sealed to the others.
 */
export const newRefereeKey = (): Bytes => randomBytes(KEY_BYTES);
const refereeKeySpace = (space: string) => `${space}/referee-key`;
/** One copy of the referee key, as a record's bytes: whose, which key, sealed (plain JSON: what's in it is sealed already). */
export type RefereeKeyCopy = { t: 'rk'; u: string; e: number; k: string };
export async function sealRefereeKey(gm: Account, key: Bytes, space: string, re: number, to: { user: string; publicKey: Bytes } | null): Promise<Bytes> {
  const k = to ? await sealFromOwner(gm, key, to.publicKey, refereeKeySpace(space), re, to.user) : await sealRecord(key, accountAsKey(gm), { space: refereeKeySpace(space), id: `own/${re}`, epoch: 1 });
  const copy: RefereeKeyCopy = { t: 'rk', u: to?.user ?? gm.userId, e: re, k: toBase64(k) };
  return utf8.encode(JSON.stringify(copy));
}
/** A row of the referee's audience read as a key's copy: whose, which, and its sealed key; null, it isn't one. */
export function refereeKeyCopy(bytes: Uint8Array): RefereeKeyCopy | null {
  if (bytes[0] !== 0x7b) return null;
  try {
    const c = JSON.parse(text.decode(bytes)) as Partial<RefereeKeyCopy>;
    return c.t === 'rk' && typeof c.u === 'string' && Number.isSafeInteger(c.e) && c.e! >= 1 && typeof c.k === 'string' ? (c as RefereeKeyCopy) : null;
  } catch {
    return null;
  }
}
/** Your copy of the referee key, opened (`gm`: the GM's public key, for a Co-GM's copy; null, you're the GM). */
export async function openRefereeKey(me: Account, copy: RefereeKeyCopy, space: string, gm: Bytes | null): Promise<Bytes | null> {
  const sealed = fromBase64(copy.k);
  if (!sealed || copy.u !== me.userId) return null;
  const key = gm ? await openFromOwner(me, gm, sealed, refereeKeySpace(space), copy.e) : await openRecord(sealed, accountAsKey(me), { space: refereeKeySpace(space), id: `own/${copy.e}`, epoch: 1 });
  return key?.length === KEY_BYTES ? key : null;
}

/**
 * The referee's records (the play state: every record of the campaign, so the next computer to run the table starts
 * where the last write left off) and its state (the intents taken, who's at the table, the invites): sealed with the
 * referee key, bound to the table and the record's id. The server keeps the state beside which computer runs the
 * table; both are written in the same call as what's published.
 */
const refereeRowPlace = (space: string, id: string, re: number) => ({ space: `${space}/referee`, id, epoch: re });
export const sealRefereeRow = (keys: SpaceKeys, re: number, space: string, id: string, content: unknown): Promise<Bytes> => sealRecord(utf8.encode(JSON.stringify(content)), keys, refereeRowPlace(space, id, re));
export async function openRefereeRow(keys: SpaceKeys, space: string, id: string, sealed: Uint8Array): Promise<unknown> {
  for (const re of [...keys.keys()].sort((a, b) => b - a)) {
    const plain = await openRecord(sealed, keys, refereeRowPlace(space, id, re));
    if (!plain) continue;
    try {
      return JSON.parse(text.decode(plain)) as unknown;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
export const sealRefereeState = (keys: SpaceKeys, re: number, space: string, state: unknown): Promise<Bytes> => sealRefereeRow(keys, re, space, 'referee-state', state);
export const openRefereeState = (keys: SpaceKeys, space: string, sealed: Uint8Array): Promise<unknown> => openRefereeRow(keys, space, 'referee-state', sealed);
