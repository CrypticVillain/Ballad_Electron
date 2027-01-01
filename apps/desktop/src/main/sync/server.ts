/**
 * server.ts — what a project's sync needs of the cloud: a numbered list of sealed records it can't read. The real one
 * comes with phase 1 (docs/writing-sync.md); the tests have one in memory (fakeServer.ts).
 */
export type SealedRow = { id: string; version: number; sealed: Uint8Array };
/** A record to write over the version it was made from (`base`; 0: new). */
export type SealedPut = { id: string; sealed: Uint8Array; base: number };

export interface ProjectServer {
  /** What changed in the project after `cursor` (null: everything), a page at a time, and the cursor for the next. An empty page: that's all. */
  pull(project: string, cursor: unknown): Promise<{ rows: SealedRow[]; cursor: unknown }>;
  /** Writes each record whose `base` is the version there now. `written`: their new versions; `refused`: somebody wrote first. */
  push(project: string, puts: SealedPut[]): Promise<{ written: Record<string, number>; refused: string[] }>;
}
