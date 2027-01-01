/**
 * projectFiles.ts — a project's pictures and audio (docs/writing-sync.md, phase 1). A file here is named by chance and
 * never written again (media.ts), so its name in the cloud is made from that name with the project's key: every computer
 * works out the same one, and the cloud learns neither what it's called nor what it is. Nothing about files is in the
 * records: a computer fetches what its records show and it hasn't got. One of the Library's own, which comes with every
 * Ballad, goes as a note that says which.
 *
 * What no record shows any more goes to the account's cloud trash, with a sealed note of the record it was of (or at once,
 * if its record shows another now). Only while everything in the project could be read and taken. No Electron in it.
 */
import { createHash } from 'node:crypto';
import { openRecord, recordId, sealRecord, toBase64, type Account, type Bytes, type SpaceKeys } from '../../shared/cloud/seal';
import { bytesFit, LIBRARY_FILE, mediaIn, mediaKind, type MediaKind } from '../../shared/table/media';
import { CloudError } from '../cloud/failure';
import { sealNote, type Lost } from '../table/cloud/ownTrash';
import type { VaultFile } from '../table/transport';
import { outward, projectRecords, recordIn, splitKey, type Rec } from './project';
import type { ProjectCloud } from './server';

export type MediaFiles = { read(kind: MediaKind, name: string): Promise<Uint8Array | null>; has(kind: MediaKind, name: string): Promise<boolean>; write(kind: MediaKind, name: string, bytes: Uint8Array): Promise<void> };
/** The Library's files that come with Ballad: by their bytes' hash, and one's bytes. */
export type Library = { named(): Promise<Map<string, string>>; read(lib: string): Promise<Uint8Array | null> };

/** What was known of each file in the cloud when a record last showed it, by its name there. */
export type FileNotes = Record<string, Lost>;

const SPACE = 'ballad-project-files';
/** The first byte says which: a file's bytes, or the Library's name for it. */
const [BYTES, LIBRARY] = [0, 1];
const LOOK_EVERY = 3_600_000;
/** A file nobody here ever saw a record of is left this long (seconds): its record may be on its way. */
const STRAY = 7 * 86_400;
const AGAIN = 5 * 60_000;
/** What's known of a deleted file is kept as long as the trash could hold it: a record too long for its note is put back from here. */
const KEPT = 31 * 86_400_000;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('base64url');

export const fileIdOf = (keys: SpaceKeys, file: string): Promise<string> => recordId(keys, SPACE, `name/${file}`);
/** A file's own key: what its note in the trash carries, so it opens there with the project gone. */
async function keyOfFile(keys: SpaceKeys, file: string): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', keys.get(1)!, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${SPACE}\u0000key\u0000${file}`)));
}
const place = (n: string) => ({ space: SPACE, id: n, epoch: 1 });
const sealed = (key: Bytes, kind: number, bytes: Uint8Array, n: string) => {
  const whole = new Uint8Array(bytes.length + 1);
  whole[0] = kind;
  whole.set(bytes, 1);
  return sealRecord(whole, new Map([[1, key]]), place(n));
};

/** A file as it came, opened and checked against its name here; null: it isn't what it should be. */
export async function openProjectFile(key: Bytes, came: Uint8Array, n: string, file: string, library: Library): Promise<Uint8Array | null> {
  const plain = await openRecord(came, new Map([[1, key]]), place(n));
  if (!plain?.length) return null;
  const rest = plain.subarray(1);
  if (plain[0] === BYTES) return bytesFit(file, rest) ? rest : null;
  const lib = new TextDecoder().decode(rest);
  const bytes = plain[0] === LIBRARY && LIBRARY_FILE.test(lib) ? await library.read(lib) : null;
  return bytes && bytesFit(file, bytes) ? bytes : null;
}

export type FileDeps = {
  server: ProjectCloud;
  account: Account;
  /** Its id in the cloud, its world's (or ACCOUNT), and its keys. */
  id: string;
  project: string;
  keys: SpaceKeys;
  /** The local account. */
  local: string;
  files: MediaFiles;
  library: Library;
  keep(notes: FileNotes): Promise<void>;
  now?(): number;
};

export class ProjectFiles {
  private there: Map<string, { size: number; age: number }> | null = null;
  private lookedAt = -Infinity;
  private readonly ids = new Map<string, string>();
  /** What couldn't go or come, and what there was no room for, and when that was: tried again after a while. */
  private readonly failed = new Map<string, number>();
  private readonly noRoom = new Map<string, number>();
  /** Files its records show that aren't here or there yet. */
  coming = 0;
  /** Something's to go or come still, whatever the records say: looked at again next round. */
  unfinished = false;

  constructor(
    private readonly deps: FileDeps,
    public notes: FileNotes = {},
  ) {}

  get left(): number {
    return this.noRoom.size;
  }
  private now = () => this.deps.now?.() ?? Date.now();

  /** The cloud's list is asked for again (something may have changed there). */
  again(): void {
    this.lookedAt = -Infinity;
  }
  roomAgain(): void {
    if (this.noRoom.size) this.unfinished = true;
    this.noRoom.clear();
    this.again();
  }

  private async idOf(file: string): Promise<string> {
    let n = this.ids.get(file);
    if (!n) this.ids.set(file, (n = await fileIdOf(this.deps.keys, file)));
    return n;
  }

  /**
   * Sends what's here and not there, and fetches what's there and not here (`media`: unless this computer leaves them
   * out); what nothing shows any more goes (`settled`: everything in the project was read and taken). Stops between two
   * files when `stop` says so.
   */
  async run(vault: VaultFile, o: { media: boolean; settled: boolean; stop(): boolean }): Promise<void> {
    const shown = new Map<string, { c: string; id: string; r: Rec }>();
    for (const [key, r] of projectRecords(vault, this.deps.project)) for (const file of mediaIn([r])) if (!shown.has(file)) shown.set(file, { c: splitKey(key)[0], id: splitKey(key)[1], r });
    const using = new Map<string, string>();
    for (const file of shown.keys()) using.set(await this.idOf(file), file);

    const known = this.there;
    const stale = this.now() - this.lookedAt;
    // (Asked for now and then, when something might be to go or come, and when a file is dropped.)
    const moved = !known || [...using.keys()].some((n) => !known.has(n)) || Object.keys(this.notes).some((n) => known.has(n) && !using.has(n));
    if (!known || stale >= LOOK_EVERY || (moved && stale >= 20_000)) {
      this.there = new Map((await this.deps.server.projectFiles(this.deps.id)).map((f) => [f.name, f]));
      this.lookedAt = this.now();
      if (o.settled && stale >= LOOK_EVERY) await this.deps.server.tidyProject(this.deps.id);
    }
    const there = this.there!;
    const notes = JSON.stringify(this.notes);
    this.coming = 0;
    this.unfinished = false;
    for (const n of this.noRoom.keys()) if (!using.has(n)) this.noRoom.delete(n);
    if (o.media)
      for (const [n, file] of using) {
        if (o.stop()) {
          this.unfinished = true;
          break;
        }
        const here = await this.deps.files.has(mediaKind(file)!, file);
        if (here === there.has(n)) {
          if (!here) this.coming++;
          continue;
        }
        if (this.now() - Math.max(this.noRoom.get(n) ?? -Infinity, this.failed.get(n) ?? -Infinity) < AGAIN) {
          if (!here) this.coming++;
          else this.unfinished = true;
          continue;
        }
        try {
          if (here) await this.send(n, file, there);
          else if (!(await this.fetch(n, file))) {
            this.coming++;
            this.failed.set(n, this.now());
          }
        } catch (e) {
          if (!(e instanceof CloudError) || e.why !== 'other') throw e;
          console.error('A project’s file didn’t go through:', e.message);
          this.failed.set(n, this.now());
          this.unfinished = true;
          if (!here) this.coming++;
        }
      }
    // (What was known of each, for when its record's gone.)
    for (const [n, file] of using) {
      const { c, id, r } = shown.get(file)!;
      const name = [r.name, r.title].find((x): x is string => typeof x === 'string' && x !== '') ?? '';
      if (there.has(n)) this.notes[n] = { file, h: n, c, id, name, r: JSON.stringify(outward(c, r, this.deps.local, this.deps.account.userId)), at: 0, k: toBase64(await keyOfFile(this.deps.keys, file)), p: this.deps.project };
    }
    if (o.settled) await this.drop(vault, using, there);
    if (JSON.stringify(this.notes) !== notes) await this.deps.keep(this.notes);
  }

  private async send(n: string, file: string, there: Map<string, { size: number; age: number }>) {
    const bytes = await this.deps.files.read(mediaKind(file)!, file);
    if (!bytes) return;
    const lib = (await this.deps.library.named()).get(sha(bytes));
    const key = await keyOfFile(this.deps.keys, file);
    const body = lib ? await sealed(key, LIBRARY, new TextEncoder().encode(lib), n) : await sealed(key, BYTES, bytes, n);
    const answer = await this.deps.server.putProjectFile(this.deps.id, n, body);
    if (answer === 'full') {
      this.unfinished = true;
      return void this.noRoom.set(n, this.now());
    }
    this.noRoom.delete(n);
    there.set(n, { size: body.length, age: 0 });
  }

  private async fetch(n: string, file: string): Promise<boolean> {
    const came = await this.deps.server.getProjectFile(this.deps.id, n);
    const bytes = came && (await openProjectFile(await keyOfFile(this.deps.keys, file), came, n, file, this.deps.library));
    if (!bytes) return false;
    await this.deps.files.write(mediaKind(file)!, file, bytes);
    return true;
  }

  /** What's there and nothing here shows: its record deleted for good, into the trash; its record showing another now, or nobody's for a week, gone. */
  private async drop(vault: VaultFile, using: Map<string, string>, there: Map<string, { age: number }>) {
    const trash: { name: string; note: Bytes }[] = [];
    const gone: string[] = [];
    for (const [n, { age }] of there) {
      if (using.has(n)) continue;
      const note = this.notes[n];
      if (note && !recordIn(vault, note.c, note.id)) trash.push({ name: n, note: await sealNote(this.deps.account, { ...note, at: this.now() }) });
      else if (note || age >= STRAY) gone.push(n);
    }
    if (trash.length) await this.deps.server.trashProjectFiles(this.deps.id, trash);
    if (gone.length) await this.deps.server.deleteProjectFiles(this.deps.id, gone);
    for (const n of [...trash.map((t) => t.name), ...gone]) {
      there.delete(n);
      const note = this.notes[n];
      if (note && trash.some((t) => t.name === n)) note.at = this.now();
      else delete this.notes[n];
    }
    for (const [n, note] of Object.entries(this.notes)) if (!there.has(n) && this.now() - note.at > KEPT) delete this.notes[n];
  }
}
