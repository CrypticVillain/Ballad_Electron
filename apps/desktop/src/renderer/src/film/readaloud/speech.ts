import { cueName, elementBlocks, parseHeading, titleCase } from '@/film/script/elements';
import type { ElementType } from '@/film/script/model';
import type { ReadAloudSettings } from './model';

/**
 * Filmmaking → Read Aloud, the reading (pure): a script scene's elements as
 * what to say and who says it, and which of the computer's voices each
 * speaker gets.
 *
 * A character cue names who speaks next, and isn't read itself (unless
 * asked): "INES (V.O.)", "INES (CONT'D)" and "INES" are all Ines. What they
 * say is in their voice; scene headings, action, transitions and
 * parentheticals are the narrator's. Dual dialogue is read one after the
 * other, in the order it's written.
 */

/** One thing to say: the editor block it comes from, and who says it (a cue's name; null: the narrator). */
export type Utterance = { id: string; type: ElementType; speaker: string | null; text: string };

export type ReadOptions = Pick<ReadAloudSettings, 'skipAction' | 'skipParentheticals' | 'readCues'>;

const IE = { INT: 'Interior', EXT: 'Exterior', 'INT/EXT': 'Interior, exterior', '': '' } as const;

/** "INT. KITCHEN - NIGHT" as it's said: "Interior. Kitchen. Night." */
export function spokenHeading(text: string): string {
  const h = parseHeading(text);
  return [IE[h.ie], titleCase(h.place), titleCase(h.time)].filter(Boolean).join('. ') + '.';
}

/** A scene's blocks as what to say, in order. */
export function utterances(blocks: unknown[], options: ReadOptions = {}): Utterance[] {
  const out: Utterance[] = [];
  let speaker: string | null = null;
  for (const e of elementBlocks(blocks)) {
    const text = e.text.trim();
    switch (e.type) {
      case 'character':
        speaker = cueName(text) || null;
        if (options.readCues && speaker) out.push({ id: e.id, type: e.type, speaker: null, text: titleCase(speaker) });
        break;
      case 'dialogue':
        out.push({ id: e.id, type: e.type, speaker, text });
        break;
      case 'parenthetical': {
        const said = text.replace(/^\(\s*/, '').replace(/\s*\)$/, '');
        if (!options.skipParentheticals && said) out.push({ id: e.id, type: e.type, speaker: null, text: said });
        break;
      }
      case 'sceneHeading':
        speaker = null;
        out.push({ id: e.id, type: e.type, speaker: null, text: spokenHeading(text) });
        break;
      default:
        // Action and transitions: the narrator's, and the end of whoever was speaking.
        speaker = null;
        if (!options.skipAction) out.push({ id: e.id, type: e.type, speaker: null, text: e.type === 'transition' ? titleCase(text) : text });
    }
  }
  return out;
}

/** Where to start: at this block, or the first thing said after it (a cue starts its own lines); the top if it isn't there. */
export function startAt(blocks: unknown[], said: Utterance[], blockId: string | null | undefined): number {
  if (!blockId) return 0;
  const order = elementBlocks(blocks).map((e) => e.id);
  const at = order.indexOf(blockId);
  if (at < 0) return 0;
  const next = said.findIndex((u) => order.indexOf(u.id) >= at);
  return next < 0 ? 0 : next;
}

/** Long text in pieces of whole sentences (some voices stop partway through a long one). */
export function pieces(text: string, max = 220): string[] {
  const sentences = text.match(/[^.!?…]+[.!?…]+["'”’)]*\s*|[^.!?…]+$/g) ?? [text];
  const out: string[] = [];
  let piece = '';
  for (const sentence of sentences) {
    if (piece && (piece + sentence).length > max) {
      out.push(piece.trim());
      piece = '';
    }
    piece += sentence;
    // A sentence longer than that on its own: at its commas, or its words.
    while (piece.length > max) {
      const cut = Math.max(piece.lastIndexOf(', ', max), piece.lastIndexOf(' ', max));
      const at = cut > max / 3 ? cut + 1 : max;
      out.push(piece.slice(0, at).trim());
      piece = piece.slice(at);
    }
  }
  if (piece.trim()) out.push(piece.trim());
  return out.filter(Boolean);
}

/** A voice on this computer, as speechSynthesis lists it. */
export type Voice = { voiceURI: string; name: string; lang: string; localService: boolean; default: boolean };

/**
 * The voices to offer, best first: those that speak the app's language
 * before the rest, and of those, the ones on this computer (offline) before
 * the ones that need the internet.
 */
export function rankVoices<V extends Voice>(voices: V[], language: string): V[] {
  const lang = language.toLowerCase().split(/[-_]/)[0] ?? 'en';
  const score = (v: V) => (v.lang.toLowerCase().split(/[-_]/)[0] === lang ? 0 : 2) + (v.localService ? 0 : 1);
  return voices.map((v, i) => ({ v, i })).sort((a, b) => score(a.v) - score(b.v) || Number(b.v.default) - Number(a.v.default) || a.i - b.i).map(({ v }) => v);
}

/**
 * Who reads what: the narrator, and each speaker. A voice that was picked
 * and is still on this computer is kept; the rest are picked from the
 * offline voices if there are any, the narrator first, then a speaker each,
 * different from the narrator's while there are others to go round.
 */
export function castVoices<V extends Voice>(speakers: string[], ranked: V[], settings: Pick<ReadAloudSettings, 'narrator' | 'voices'> = {}): { narrator: V | undefined; voices: Map<string, V> } {
  const byUri = new Map(ranked.map((v) => [v.voiceURI, v]));
  const offline = ranked.filter((v) => v.localService);
  const pool = offline.length ? offline : ranked;
  const narrator = (settings.narrator && byUri.get(settings.narrator)) || pool[0];
  const others = pool.length > 1 ? pool.filter((v) => v !== narrator) : pool;
  const voices = new Map<string, V>();
  let next = 0;
  for (const speaker of speakers) {
    if (voices.has(speaker)) continue;
    const picked = settings.voices && Object.hasOwn(settings.voices, speaker) ? byUri.get(settings.voices[speaker]!) : undefined;
    const voice = picked ?? others[next++ % Math.max(1, others.length)];
    if (voice) voices.set(speaker, voice);
  }
  return { narrator, voices };
}
