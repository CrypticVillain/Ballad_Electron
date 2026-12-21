import { useMemo } from 'react';
import { useBooks, useLive, useSection, useWorldRecords } from '@/lib/hooks';
import type { Entry, Scene } from '@/lib/model';
import { kindInfo, SECTION_INFO } from '@/lib/sections';
import { useVault } from '@/stores/vault';
import { refName } from './edit';
import type { CardRef } from './model';

/** Boards: what linked cards stand for, as it is now. */

export type Thing = {
  ref: CardRef;
  name: string;
  /** "Scene", "Character", "NPC"… or "Deleted". */
  kind: string;
  line?: string;
  entry?: Entry;
  scene?: Scene;
  /** Deleted (or not this world's): there's nothing to open. */
  gone?: boolean;
};

/** The world's scenes and entries a card can stand for, and looking one up (a deleted one keeps its name). */
export function useThings() {
  const section = useSection();
  const books = useBooks();
  const scenes = useLive('scenes');
  const entries = useWorldRecords('entries');
  return useMemo(() => {
    const mine = new Set(books.map((b) => b.id));
    const sceneNoun = SECTION_INFO[section].scene;
    const sceneThings: Thing[] = scenes
      .filter((s) => mine.has(s.bookId))
      .map((s) => ({ ref: { kind: 'scene', id: s.id }, name: s.title.trim() || `Untitled ${s.kind === 'note' ? 'Note' : sceneNoun}`, kind: s.kind === 'note' ? 'Note' : sceneNoun, line: s.note || undefined, scene: s }));
    const entryThings: Thing[] = entries
      .map((e): Thing => ({ ref: { kind: 'entry', id: e.id }, name: e.name.trim() || 'Untitled', kind: e.document ? 'Document' : kindInfo(e.kind, section).singular, line: e.tagline || undefined, entry: e }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const byId = new Map([...sceneThings, ...entryThings].map((t) => [`${t.ref.kind}:${t.ref.id}`, t]));
    const find = (ref: CardRef): Thing => byId.get(`${ref.kind}:${ref.id}`) ?? { ref, name: refName(useVault.getState().vault, ref), kind: 'Deleted', gone: true };
    return { scenes: sceneThings, entries: entryThings, find };
  }, [section, books, scenes, entries]);
}
