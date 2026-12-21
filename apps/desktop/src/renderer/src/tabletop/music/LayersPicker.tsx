import { PauseIcon, PlayIcon, Volume1Icon, XIcon } from 'lucide-react';
import { SelectField } from '@/components/shared/SelectField';
import { Button } from '@/components/ui/button';
import { useLive } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { changeTrack, withoutTrack, withTrack } from './layers';
import type { AmbienceLayer, SoundEffect, TrackStart } from './model';
import { previewTrack, usePreviewing } from './preview';
import { TrackChooser } from './TrackChooser';

/**
 * Tabletop → Music: a scene's ambience (layers that loop under its music, at
 * the same time, each as loud as the GM sets it) and its soundboard (sound
 * effects, each played once). From the Library's tracks. `onToggle` and
 * `onPlay` (Play's GM, the scene started or shown) play them for the table;
 * without them, ▶ lets you listen.
 */

const named = (name: string | undefined) => name || 'Untitled Track';

function Volume({ name, value, onChange }: { name: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-1.5 text-muted-foreground" title="How loud, for everyone">
      <Volume1Icon className="size-3.5 shrink-0" />
      <input type="range" aria-label={`${name} volume`} min={0} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full min-w-16 accent-primary" />
    </label>
  );
}

export function AmbiencePicker({ layers, onChange, playing, onToggle }: { layers: AmbienceLayer[] | undefined; onChange: (next: AmbienceLayer[]) => void; playing?: Record<string, string>; onToggle?: (trackId: string, on: boolean) => void }) {
  const list = layers ?? [];
  const library = useLive('music');
  const previewing = usePreviewing();
  const byId = new Map(library.map((t) => [t.id, t]));
  return (
    <div className="flex flex-col gap-2">
      {list.length > 0 && (
        <ul aria-label="Ambience" className="flex flex-col gap-1.5">
          {list.map((l) => {
            const track = byId.get(l.trackId);
            const name = track ? named(track.name) : 'A deleted track';
            const on = onToggle ? Boolean(playing?.[l.trackId]) : previewing === l.trackId;
            return (
              <li key={l.trackId} data-layer={l.trackId} data-playing={onToggle && on ? '' : undefined} className={cn('flex flex-col gap-1.5 rounded-lg border px-2 py-1.5', onToggle && on && 'border-primary/60')}>
                <div className="flex items-center gap-1.5">
                  <Button variant="ghost" size="icon" className="size-7" disabled={!track} aria-pressed={onToggle ? on : undefined} aria-label={onToggle ? (on ? `Stop the layer ${name}` : `Start the layer ${name}`) : on ? `Stop ${name}` : `Listen to ${name}`} onClick={() => (onToggle ? onToggle(l.trackId, !on) : track && previewTrack(track.id, track.file))}>
                    {on ? <PauseIcon /> : <PlayIcon />}
                  </Button>
                  <span className={cn('min-w-0 flex-1 truncate text-[13px]', !track && 'text-muted-foreground line-through')}>{name}</span>
                  <button type="button" aria-label={`Take off the layer ${name}`} onClick={() => onChange(withoutTrack(list, l.trackId))} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                    <XIcon className="size-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                  <Volume name={name} value={l.volume} onChange={(volume) => onChange(changeTrack(list, l.trackId, { volume }))} />
                  <SelectField<TrackStart>
                    label={`How ${name} starts`}
                    variant="chip"
                    value={l.start}
                    onChange={(start) => onChange(changeTrack(list, l.trackId, { start }))}
                    options={[
                      { value: 'auto', label: 'With the scene' },
                      { value: 'manual', label: 'By hand' },
                    ]}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <TrackChooser label="Add Ambience" taken={list.map((l) => l.trackId)} onPick={(trackId) => onChange(withTrack(list, { trackId, volume: 0.5, start: 'auto' }))} />
    </div>
  );
}

export function Soundboard({ sounds, onChange, onPlay, onStop }: { sounds: SoundEffect[] | undefined; onChange: (next: SoundEffect[]) => void; onPlay?: (effect: SoundEffect) => void; onStop?: () => void }) {
  const list = sounds ?? [];
  const library = useLive('music');
  const previewing = usePreviewing();
  const byId = new Map(library.map((t) => [t.id, t]));
  return (
    <div className="flex flex-col gap-2">
      {list.length > 0 && (
        <ul aria-label="Soundboard" className="flex flex-col gap-1.5">
          {list.map((s) => {
            const track = byId.get(s.trackId);
            const name = track ? named(track.name) : 'A deleted track';
            return (
              <li key={s.trackId} className="flex flex-col gap-1 rounded-lg border px-2 py-1.5">
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" size="xs" disabled={!track} aria-label={onPlay ? `Play the sound ${name}` : previewing === s.trackId ? `Stop ${name}` : `Listen to ${name}`} onClick={() => (onPlay ? onPlay(s) : track && previewTrack(track.id, track.file))}>
                    {!onPlay && previewing === s.trackId ? <PauseIcon /> : <PlayIcon />} {onPlay ? 'Play' : 'Listen'}
                  </Button>
                  <span className={cn('min-w-0 flex-1 truncate text-[13px]', !track && 'text-muted-foreground line-through')}>{name}</span>
                  <button type="button" aria-label={`Take off the sound ${name}`} onClick={() => onChange(withoutTrack(list, s.trackId))} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                    <XIcon className="size-3.5" />
                  </button>
                </div>
                <Volume name={name} value={s.volume} onChange={(volume) => onChange(changeTrack(list, s.trackId, { volume }))} />
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <TrackChooser label="Add Sound" taken={list.map((s) => s.trackId)} onPick={(trackId) => onChange(withTrack(list, { trackId, volume: 1 }))} />
        {onStop && list.length > 0 && (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={onStop}>
            Stop Sounds
          </Button>
        )}
      </div>
    </div>
  );
}
