import type { AmbienceLayer, MusicTrack, PlayedSound, SoundEffect } from './model';

/**
 * Tabletop → Music: ambience layers and sound effects (pure, with tests
 * beside it): attaching them to a scene, which layers start with it, where in
 * a track a window comes in, and which played sounds are still worth keeping.
 */

type Attached = { trackId: string };

const clamp = (volume: number) => Math.max(0, Math.min(1, volume));

/** Adds a track to a list of layers or sounds (once). */
export const withTrack = <T extends Attached>(list: T[], item: T): T[] => (list.some((x) => x.trackId === item.trackId) ? list : [...list, item]);

export const withoutTrack = <T extends Attached>(list: T[], trackId: string): T[] => list.filter((x) => x.trackId !== trackId);

/** Changes one layer or sound of a list (its volume kept from 0 to 1). */
export const changeTrack = <T extends Attached & { volume: number }>(list: T[], trackId: string, changes: Partial<T>): T[] =>
  list.map((x) => (x.trackId === trackId ? { ...x, ...changes, volume: clamp(changes.volume ?? x.volume) } : x));

/** The layers a scene starts with: those set to, whose track still exists, all from `at`. */
export function autoLayers(layers: AmbienceLayer[] | undefined, tracks: Record<string, MusicTrack>, at: string): Record<string, string> {
  return Object.fromEntries((layers ?? []).filter((l) => l.start === 'auto' && tracks[l.trackId] && !tracks[l.trackId]!.deletedAt).map((l) => [l.trackId, at]));
}

/**
 * How far into a track (seconds) a window comes in, when it began at
 * `startedAt`: where everyone else is. Null: it's over. A length not known
 * (0) starts from the top.
 */
export function placeIn(startedAt: string, length: number, loop: boolean, now: number): number | null {
  const elapsed = Math.max(0, (now - Date.parse(startedAt)) / 1000);
  if (!(length > 0) || !Number.isFinite(elapsed)) return 0;
  if (elapsed < length) return elapsed;
  return loop ? elapsed % length : null;
}

/** How long a sound whose length isn't known is kept, in seconds. */
const UNKNOWN_LENGTH = 60;
/** How many sounds are kept sounding at once (the oldest go). */
const AT_ONCE = 8;

/** A sound effect played: added to the ones still sounding (those over are let go). */
export function withSound(sounds: PlayedSound[] | undefined, effect: SoundEffect, tracks: Record<string, MusicTrack>, id: string, at: string): PlayedSound[] {
  const now = Date.parse(at);
  const sounding = (sounds ?? []).filter((s) => now - Date.parse(s.at) < (tracks[s.trackId]?.duration || UNKNOWN_LENGTH) * 1000 + 1000);
  return [...sounding, { trackId: effect.trackId, volume: effect.volume, id, at }].slice(-AT_ONCE);
}
