import { newId } from '@/lib/model';
import { tableTime } from '../window/clock';
import { useVault } from '@/stores/vault';
import { withoutTrack, withSound } from '@/tabletop/music/layers';
import type { AmbienceLayer, SoundEffect } from '@/tabletop/music/model';
import { updatePlayScene } from './actions';

/**
 * Play → a scene's ambience and sound effects, for the table (the GM's): its
 * layers started and stopped, each on its own, and a sound played once.
 * Everyone's window plays what the scene says (play/window/music). None of it
 * goes in the game log by itself: Undo takes back what happened, not how it
 * sounded (play/table/events: withoutSound).
 */

const sceneOf = (id: string) => useVault.getState().vault.playScenes[id];

/** Starts or stops a layer for the table. */
export function setLayerPlaying(sceneId: string, trackId: string, on: boolean) {
  const { [trackId]: _was, ...rest } = sceneOf(sceneId)?.ambiencePlaying ?? {};
  updatePlayScene(sceneId, { ambiencePlaying: on ? { ...rest, [trackId]: tableTime() } : rest });
}

/** A scene's layers, changed; one taken off stops playing. */
export function setAmbience(sceneId: string, ambience: AmbienceLayer[]) {
  const playing = Object.entries(sceneOf(sceneId)?.ambiencePlaying ?? {});
  const kept = playing.filter(([id]) => ambience.some((l) => l.trackId === id));
  updatePlayScene(sceneId, { ambience, ...(kept.length < playing.length ? { ambiencePlaying: Object.fromEntries(kept) } : {}) });
}

/** A scene's soundboard, changed; an effect taken off goes quiet. */
export function setSoundboard(sceneId: string, soundboard: SoundEffect[]) {
  const scene = sceneOf(sceneId);
  const gone = (scene?.soundboard ?? []).filter((s) => !soundboard.some((x) => x.trackId === s.trackId));
  updatePlayScene(sceneId, { soundboard, ...(gone.length ? { sounds: gone.reduce((list, s) => withoutTrack(list, s.trackId), scene?.sounds ?? []) } : {}) });
}

/** Plays a sound effect once, for the table. */
export function playSound(sceneId: string, effect: SoundEffect) {
  updatePlayScene(sceneId, { sounds: withSound(sceneOf(sceneId)?.sounds, effect, useVault.getState().vault.music, newId(), tableTime()) });
}

/** Stops every sound effect still sounding. */
export const stopSounds = (sceneId: string) => updatePlayScene(sceneId, { sounds: [] });
