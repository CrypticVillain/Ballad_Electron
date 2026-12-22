import { useEffect, useRef, useSyncExternalStore } from 'react';
import { isMediaOnline, musicSrc } from '@/components/shared/Portrait';
import { placeIn } from '@/tabletop/music/layers';
import type { MusicTrack } from '@/tabletop/music/model';
import { tableNow } from './clock';

/**
 * Play → the table's music: what the started scene plays, for everyone at the
 * table (the GM starts a track; each window plays it), its ambience layers
 * looping under it, each as loud as the GM sets it, and the sound effects the
 * GM plays, once each. Someone joining late comes in where it is now, as
 * online. Muting and the volume are each person's own (this window's), over
 * all of it, never the table's.
 */

let muted = false;
let volume = 0.8;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const setMuted = (m: boolean) => {
  muted = m;
  emit();
};
export const setVolume = (v: number) => {
  volume = Math.max(0, Math.min(1, v));
  emit();
};
export const useMuted = () => useSyncExternalStore(subscribe, () => muted);
export const useVolume = () => useSyncExternalStore(subscribe, () => volume);

/** What this window is playing for the table now (the end-to-end tests read it: window.__balladSounds). */
const sounding = new Set<HTMLAudioElement>();
(window as unknown as { __balladSounds: () => { src: string; at: number; volume: number; loop: boolean; muted: boolean; paused: boolean; error: number | null }[] }).__balladSounds = () =>
  [...sounding].map((a) => ({ src: decodeURIComponent(a.src), at: a.currentTime, volume: a.volume, loop: a.loop, muted: a.muted, paused: a.paused, error: a.error?.code ?? null }));

/**
 * Starts a track from where it is now (since `startedAt`), at `level` of this
 * window's volume. Returns its stop, which also keeps one whose length is
 * still loading from starting after all.
 */
function playFrom(track: MusicTrack, startedAt: string, loop: boolean, level: number): { el: HTMLAudioElement; stop: () => void } {
  const el = new Audio(musicSrc(track.file));
  el.loop = loop;
  el.muted = muted;
  el.volume = volume * level;
  let stopped = false;
  sounding.add(el);
  el.addEventListener('ended', () => sounding.delete(el), { once: true });
  const begin = () => {
    if (stopped) return;
    const length = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : track.duration;
    // (By the table's clock: online, the server's, so everyone hears the same moment.)
    const at = placeIn(startedAt, length, loop, tableNow());
    if (at === null) return; // it's over already
    el.currentTime = at;
    void el.play().catch(() => {});
  };
  if (el.readyState >= 1) begin();
  else el.addEventListener('loadedmetadata', begin, { once: true });
  // Online (a player's window), the file comes from the GM's table: asked for, the answer waits until it's here, and
  // then it starts where the table is now (begin, by the table's clock). One that couldn't be had is asked for again.
  let again: ReturnType<typeof setTimeout> | null = null;
  let tries = 0;
  const onError = () => {
    if (stopped || !isMediaOnline() || tries >= 30) return;
    again = setTimeout(() => {
      if (stopped) return;
      tries++;
      el.src = musicSrc(track.file, tries);
      el.addEventListener('loadedmetadata', begin, { once: true });
      el.load();
    }, 5000);
  };
  el.addEventListener('error', onError);
  return {
    el,
    stop: () => {
      stopped = true;
      sounding.delete(el);
      if (again) clearTimeout(again);
      el.removeEventListener('error', onError);
      el.removeEventListener('loadedmetadata', begin);
      el.pause();
    },
  };
}

/** Plays the table's track (null: silence): from where it is now since `startedAt`, over and over if `loop`. */
export function useTableMusic(track: MusicTrack | null, startedAt: string | null, loop: boolean) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const isMuted = useMuted();
  const level = useVolume();

  useEffect(() => {
    if (!track || !startedAt) {
      audio.current = null;
      return;
    }
    const playing = playFrom(track, startedAt, loop, 1);
    audio.current = playing.el;
    return () => {
      playing.stop();
      if (audio.current === playing.el) audio.current = null;
    };
  }, [track, startedAt, loop]);

  useEffect(() => {
    if (audio.current) {
      audio.current.muted = isMuted;
      audio.current.volume = level;
    }
  }, [isMuted, level]);
}

/** A sound for the table at once: a layer (looping) or a sound effect (once), each with its own key and volume. */
export type TableSound = { key: string; track: MusicTrack; startedAt: string; volume: number; loop: boolean };

/**
 * Plays the table's ambience layers and sound effects, all at once: each
 * started where it is now, kept going while it's listed (its volume
 * following the GM's), stopped when it isn't.
 */
export function useTableSounds(sounds: TableSound[]) {
  const playing = useRef(new Map<string, { startedAt: string; trackId: string; level: number; el: HTMLAudioElement; stop: () => void }>());
  const isMuted = useMuted();
  const level = useVolume();

  useEffect(() => {
    const now = playing.current;
    for (const [key, p] of now) {
      const still = sounds.find((s) => s.key === key);
      if (!still || still.startedAt !== p.startedAt || still.track.id !== p.trackId) {
        p.stop();
        now.delete(key);
      }
    }
    for (const s of sounds) {
      const p = now.get(s.key);
      if (p) {
        p.level = s.volume;
        p.el.volume = volume * s.volume;
        continue;
      }
      const started = playFrom(s.track, s.startedAt, s.loop, s.volume);
      now.set(s.key, { startedAt: s.startedAt, trackId: s.track.id, level: s.volume, ...started });
    }
  }, [sounds]);

  useEffect(() => {
    for (const p of playing.current.values()) {
      p.el.muted = isMuted;
      p.el.volume = level * p.level;
    }
  }, [isMuted, level]);

  // Leaving the table: all of it stops.
  useEffect(() => {
    const now = playing.current;
    return () => {
      for (const p of now.values()) p.stop();
      now.clear();
    };
  }, []);
}
