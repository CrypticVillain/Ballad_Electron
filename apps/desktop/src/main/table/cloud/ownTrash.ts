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
 * and the record itself as the account had it (JSON; '' when it was too long for a note); `w`: one of a campaign's.
 */
export type Lost = { file: string; h: string; c: string; id: string; name: string; r: string; w?: boolean; at: number };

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
    if (!words || !mediaKind(x.file!) || !/^[\w-]{43}$/.test(x.h!) || !/^[a-z][A-Za-z]{1,39}$/.test(x.c!) || !x.id || x.id.length > 100) return null;
    return { file: x.file!, h: x.h!, c: x.c!, id: x.id, name: x.name!, r: x.r!, at: typeof x.at === 'number' ? x.at : 0, ...(x.w === true ? { w: true } : {}) };
  } catch {
    return null;
  }
}
