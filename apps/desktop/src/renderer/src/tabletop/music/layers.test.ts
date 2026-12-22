import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLayers, changeTrack, placeIn, withoutTrack, withSound, withTrack } from './layers';
import type { MusicTrack } from './model';

const track = (id: string, duration: number, deletedAt: string | null = null): MusicTrack => ({ id, name: id, file: `${id}.mp3`, duration, createdAt: '', updatedAt: '', deletedAt });
const tracks = { rain: track('rain', 60), fire: track('fire', 30), gone: track('gone', 30, '2026-01-01T00:00:00Z') };

test('layers and sounds: added once, taken off, their volume kept between 0 and 1', () => {
  const layers = withTrack([{ trackId: 'rain', volume: 0.5, start: 'auto' as const }], { trackId: 'rain', volume: 1, start: 'manual' });
  assert.equal(layers.length, 1);
  assert.equal(changeTrack(layers, 'rain', { volume: 3 })[0]!.volume, 1);
  assert.equal(changeTrack(layers, 'rain', { volume: -1 })[0]!.volume, 0);
  assert.deepEqual(withoutTrack(layers, 'rain'), []);
});

test('a scene starts the layers set to start with it, whose track is still there', () => {
  const at = '2026-12-21T20:00:00.000Z';
  const started = autoLayers(
    [
      { trackId: 'rain', volume: 0.4, start: 'auto' },
      { trackId: 'fire', volume: 1, start: 'manual' },
      { trackId: 'gone', volume: 1, start: 'auto' },
      { trackId: 'missing', volume: 1, start: 'auto' },
    ],
    tracks,
    at,
  );
  assert.deepEqual(started, { rain: at });
  assert.deepEqual(autoLayers(undefined, tracks, at), {});
});

test('someone joining late comes in where everyone else is', () => {
  const start = '2026-12-21T20:00:00.000Z';
  const t = (seconds: number) => Date.parse(start) + seconds * 1000;
  assert.equal(placeIn(start, 60, true, t(10)), 10);
  assert.equal(placeIn(start, 60, true, t(130)), 10, 'a loop, twice round and ten seconds in');
  assert.equal(placeIn(start, 60, false, t(61)), null, 'played once: over');
  assert.equal(placeIn(start, 0, true, t(500)), 0, 'its length not known: from the top');
  assert.equal(placeIn(start, 60, true, t(-5)), 0, 'a clock a little behind');
});

test('a sound played joins those still sounding; those over are let go', () => {
  const at = (s: number) => new Date(Date.parse('2026-12-21T20:00:00.000Z') + s * 1000).toISOString();
  let sounds = withSound(undefined, { trackId: 'fire', volume: 0.7 }, tracks, 'a', at(0));
  sounds = withSound(sounds, { trackId: 'rain', volume: 1 }, tracks, 'b', at(20));
  assert.deepEqual(sounds.map((s) => s.id), ['a', 'b']);
  assert.equal(sounds[0]!.volume, 0.7);
  sounds = withSound(sounds, { trackId: 'fire', volume: 1 }, tracks, 'c', at(40));
  assert.deepEqual(sounds.map((s) => s.id), ['b', 'c'], 'the fire (30 s) is over');
  for (let i = 0; i < 12; i++) sounds = withSound(sounds, { trackId: 'rain', volume: 1 }, tracks, `x${i}`, at(41));
  assert.equal(sounds.length, 8, 'no more than eight at once');
});

test('a track whose file comes late (online: still on its way from the GM\'s table) starts where the table is when it comes, not from the top', () => {
  const start = '2026-12-22T20:00:00.000Z';
  const at = (s: number) => Date.parse(start) + s * 1000;
  // Started for the table at 0; this window has the file 42 s later.
  assert.equal(placeIn(start, 180, true, at(42)), 42);
  // A minute and a half later still: further on, as everyone else is.
  assert.equal(placeIn(start, 180, true, at(132)), 132);
  assert.equal(placeIn(start, 30, false, at(42)), null, 'played once, and over by then: it doesn’t start');
});
