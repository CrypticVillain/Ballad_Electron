/** Everybody's projects in a cloud in memory (the suite's 0061), for the tests: table/cloud/fakeServer.ts has one. */
import { randomUUID } from 'node:crypto';
import type { Bytes } from '../../shared/cloud/seal';
import { CloudError } from '../cloud/failure';
import { FULL, type ProjectCloud, type SealedRow } from './server';

type Row = SealedRow;
export type FakeProject = { owner: string; name: string; epoch: number; seq: number; ended: boolean; card: Bytes | null; keys: { epoch: number; sealed: Bytes }[]; records: Map<string, Row>; files: Map<string, Bytes> };

/** What the rest of the cloud does for a project's files: whether there's room, and the trash. */
type Around = { fits(size: number): boolean; trash(name: string, sealed: Bytes, note: Bytes): void; };
const copy = (b: Uint8Array): Bytes => new Uint8Array(b);

export class FakeProjects {
  readonly all = new Map<string, FakeProject>();
  most = 64 * 1024 * 1024;
  page = 100;

  fileBytes(owner: string): { bytes: number; files: number } {
    const files = [...this.all.values()].filter((p) => p.owner === owner).flatMap((p) => [...p.files.values()]);
    return { bytes: files.reduce((n, b) => n + b.length, 0), files: files.length };
  }

  as(user: string, around: Around): ProjectCloud {
    const mine = (id: string): FakeProject => {
      const p = this.all.get(id);
      if (!p || p.owner !== user) throw new CloudError('denied', 'There’s no such project');
      return p;
    };
    const size = (p: FakeProject) => [...p.records.values()].reduce((n, r) => n + r.sealed.length, 0);
    return {
      projects: async () => [...this.all].filter(([, p]) => p.owner === user).map(([id, p]) => ({ id, name: p.name, epoch: p.epoch, seq: p.seq, ended: p.ended, card: p.card, keys: p.keys })),
      createProject: async (name, key, card) => {
        const has = [...this.all].find(([, p]) => p.owner === user && p.name === name);
        if (has) return { id: has[0], made: false };
        const id = randomUUID();
        this.all.set(id, { owner: user, name, epoch: 1, seq: 0, ended: false, card: copy(card), keys: [{ epoch: 1, sealed: copy(key) }], records: new Map(), files: new Map() });
        return { id, made: true };
      },
      setProjectCard: async (id, card) => void Object.assign(mine(id), { card: card && copy(card), ended: card === null }),
      deleteProject: async (id) => {
        if (this.all.get(id)?.owner === user) this.all.delete(id);
      },
      projectRooms: async () => ({
        most: this.most,
        projects: Object.fromEntries([...this.all].filter(([, p]) => p.owner === user).map(([id, p]) => [id, { records: p.records.size, bytes: size(p), files: p.files.size, fileBytes: [...p.files.values()].reduce((n, b) => n + b.length, 0) }])),
      }),
      pullProject: async (id, after) => {
        const rows = [...mine(id).records.values()].filter((r) => r.version > after).sort((a, b) => a.version - b.version).slice(0, this.page);
        return { rows: rows.map((r) => ({ ...r, sealed: copy(r.sealed) })), cursor: rows.at(-1)?.version ?? after };
      },
      pushProject: async (id, epoch, puts) => {
        const p = mine(id);
        if (p.epoch !== epoch) throw new CloudError('other', 'The project has a new key.');
        const grows = puts.reduce((n, x) => n + x.sealed.length - (p.records.get(x.id)?.sealed.length ?? 0), 0);
        if ([...this.all.values()].filter((x) => x.owner === user).reduce((n, x) => n + size(x), 0) + grows > this.most) throw new CloudError('other', FULL);
        const written: Record<string, number> = {};
        const refused: string[] = [];
        for (const x of puts) {
          if ((p.records.get(x.id)?.version ?? 0) !== x.base) refused.push(x.id);
          else {
            p.records.set(x.id, { id: x.id, version: ++p.seq, sealed: copy(x.sealed) });
            written[x.id] = p.seq;
          }
        }
        return { written, refused };
      },
      putProjectFile: async (id, name, sealed) => {
        const p = mine(id);
        if (!/^[0-9a-f]{32}$/.test(name)) throw new CloudError('other', 'Not a file’s name');
        if (p.files.has(name)) return 'exists';
        if (!around.fits(sealed.length)) return 'full';
        p.files.set(name, copy(sealed));
        return 'ok';
      },
      getProjectFile: async (id, name) => {
        const b = mine(id).files.get(name);
        return b ? copy(b) : null;
      },
      projectFiles: async (id) => [...mine(id).files].map(([name, b]) => ({ name, size: b.length, age: 0 })),
      trashProjectFiles: async (id, files) => {
        const p = mine(id);
        for (const { name, note } of files) {
          const b = p.files.get(name);
          if (note.length > 4096) throw new CloudError('other', 'That note is too long');
          if (!b) continue;
          p.files.delete(name);
          around.trash(`project/${id}/f/${name}`, b, copy(note));
        }
      },
      deleteProjectFiles: async (id, names) => names.forEach((n) => mine(id).files.delete(n)),
      tidyProject: async (id) => void mine(id),
    };
  }
}
