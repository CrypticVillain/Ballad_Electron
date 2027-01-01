/**
 * ownTrash.ts — what goes with one of a player's own files into their cloud
 * trash (docs/cloudflare-files.md): a note, sealed with their account key, of
 * the record that showed it, so Ballad can put both back, on any computer of
 * theirs. The server and the website see only that there's a file and a note.
 * No Electron in it.
 */
import { openRecord, sealRecord, type Account, type Bytes } from '../../../shared/cloud/seal';
import { mediaKind } from '../../../shared/table/media';

/**
 * A file whose record was deleted for good: its name here and its bytes' hash, the record's collection, id and name,
 * and the record itself as the account had it (JSON; '' when it was too long for a note); `w`: one of a campaign's. A
 * synced project's (main/sync/projectFiles.ts): `p`, which project's, and `k`, the file's own key (base64); its `h` is then its name in the cloud.
 */
export type Lost = { file: string; h: string; c: string; id: string; name: string; r: string; w?: boolean; at: number; k?: string; p?: string };

/** The most a note may be (0051 files.objects.note). */
const NOTE_MOST = 4096;

const place = (user: string) => ({ space: `own:${user}`, id: 'trash', epoch: 1 });
const keys = (account: Account) => new Map([[1, account.accountKey]]);

/** The note for a deleted record's file. A record too long for it is left out: this computer still has it (OwnState.lost), another has its name. */
export async function sealNote(account: Account, lost: Lost): Promise<Bytes> {
  const seal = (x: Lost) => sealRecord(new TextEncoder().encode(JSON.stringify(x)), keys(account), place(account.userId));
  const whole = await seal(lost);
  return whole.length <= NOTE_MOST ? whole : seal({ ...lost, name: lost.name.slice(0, 200), r: '' });
}

export async function openNote(account: Account, note: Bytes | null): Promise<Lost | null> {
  const plain = note && (await openRecord(note, keys(account), place(account.userId)));
  if (!plain) return null;
  try {
    const x = JSON.parse(new TextDecoder().decode(plain)) as Partial<Lost>;
    const words = [x.file, x.h, x.c, x.id, x.name, x.r].every((v) => typeof v === 'string');
    if (!words || !mediaKind(x.file!) || !(x.k === undefined ? /^[\w-]{43}$/ : /^[0-9a-f]{32}$/).test(x.h!) || (x.k !== undefined && (typeof x.k !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(x.k) || typeof x.p !== 'string' || !x.p || x.p.length > 100)) || !/^[a-z][A-Za-z]{1,39}$/.test(x.c!) || !x.id || x.id.length > 100) return null;
    return { file: x.file!, h: x.h!, c: x.c!, id: x.id, name: x.name!, r: x.r!, at: typeof x.at === 'number' ? x.at : 0, ...(x.w === true ? { w: true } : {}), ...(x.k ? { k: x.k, p: x.p! } : {}) };
  } catch {
    return null;
  }
}
