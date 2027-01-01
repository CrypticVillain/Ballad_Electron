/** The cloud in memory, for the tests: each project's sealed records, numbered as they're written. */
import type { ProjectServer, SealedPut, SealedRow } from './server';

export class FakeProjectServer implements ProjectServer {
  private clock = 0;
  readonly projects = new Map<string, Map<string, SealedRow>>();

  constructor(private readonly page = 100) {}

  private rows(project: string) {
    let rows = this.projects.get(project);
    if (!rows) this.projects.set(project, (rows = new Map()));
    return rows;
  }

  async pull(project: string, cursor: unknown) {
    const after = typeof cursor === 'number' ? cursor : 0;
    const rows = [...this.rows(project).values()].filter((r) => r.version > after).sort((a, b) => a.version - b.version).slice(0, this.page);
    return { rows: rows.map((r) => ({ ...r })), cursor: rows.at(-1)?.version ?? after };
  }

  async push(project: string, puts: SealedPut[]) {
    const rows = this.rows(project);
    const written: Record<string, number> = {};
    const refused: string[] = [];
    for (const p of puts) {
      if ((rows.get(p.id)?.version ?? 0) !== p.base) refused.push(p.id);
      else {
        rows.set(p.id, { id: p.id, version: ++this.clock, sealed: p.sealed });
        written[p.id] = this.clock;
      }
    }
    return { written, refused };
  }

  /** How much it holds: what a project costs in room. */
  size(project: string): { records: number; bytes: number } {
    const rows = [...this.rows(project).values()];
    return { records: rows.length, bytes: rows.reduce((n, r) => n + r.sealed.length, 0) };
  }
}
