/**
 * server.ts — what syncing projects needs of the cloud (docs/writing-sync.md, phase 1): each project a numbered list of
 * sealed records it can't read, and sealed files. ProjectServer is what the engine asks for one project; ProjectCloud,
 * what's asked for them all, over Supabase's API (cloud.ts, the suite's migration 0061) or in memory (fakeServer.ts).
 */
import type { Bytes } from '../../shared/cloud/seal';

export type SealedRow = { id: string; version: number; sealed: Uint8Array };
/** A record to write over the version it was made from (`base`; 0: new). */
export type SealedPut = { id: string; sealed: Uint8Array; base: number };

export interface ProjectServer {
  /** What changed in the project after `cursor` (null: everything), a page at a time, and the cursor for the next. An empty page: that's all. */
  pull(project: string, cursor: unknown): Promise<{ rows: SealedRow[]; cursor: unknown }>;
  /** Writes each record whose `base` is the version there now. `written`: their new versions; `refused`: somebody wrote first. */
  push(project: string, puts: SealedPut[]): Promise<{ written: Record<string, number>; refused: string[] }>;
}

/** A project of yours as the cloud lists it. `seq`: the version of its last change; `ended`: deleted for good on one of your computers. */
export type ProjectRow = { id: string; name: string; epoch: number; seq: number; ended: boolean; card: Bytes | null; keys: { epoch: number; sealed: Bytes }[] };
/** What a project takes: its records in the database, and its files. */
export type ProjectRoom = { records: number; bytes: number; files: number; fileBytes: number };
/** A picture or a track of a project's: its name there, its size, and how long it's been there (seconds). */
export type ProjectFileRow = { name: string; size: number; age: number };

export interface ProjectCloud {
  projects(): Promise<ProjectRow[]>;
  /** Makes a project, or finds the one that's there by that name (`made` false: its own key is the one to use). */
  createProject(name: string, key: Bytes, card: Bytes): Promise<{ id: string; made: boolean }>;
  /** Its card; null: it was deleted for good. */
  setProjectCard(id: string, card: Bytes | null): Promise<void>;
  /** Out of the cloud, with all that's in it. */
  deleteProject(id: string): Promise<void>;
  /** What each takes, and the most all their records may. */
  projectRooms(): Promise<{ most: number; projects: Record<string, ProjectRoom> }>;
  pullProject(id: string, after: number): Promise<{ rows: SealedRow[]; cursor: number }>;
  /** No room left: a CloudError that says so (isFull). */
  pushProject(id: string, epoch: number, puts: SealedPut[]): Promise<{ written: Record<string, number>; refused: string[] }>;
  putProjectFile(id: string, name: string, sealed: Bytes): Promise<'ok' | 'exists' | 'full'>;
  getProjectFile(id: string, name: string): Promise<Bytes | null>;
  projectFiles(id: string): Promise<ProjectFileRow[]>;
  /** Into your cloud trash, each with a sealed note of what it was. (Put back as your own files are: ownFileRestored.) */
  trashProjectFiles(id: string, files: { name: string; note: Bytes }[]): Promise<void>;
  /** Gone at once. */
  deleteProjectFiles(id: string, names: string[]): Promise<void>;
  /** Big records' files that no record came for. */
  tidyProject(id: string): Promise<void>;
}

export const FULL = 'Your projects’ room in the cloud is full';
export const isFull = (e: unknown): boolean => e instanceof Error && /room (in the cloud )?is full/i.test(e.message);
