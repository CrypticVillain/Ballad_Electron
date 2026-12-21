import { useNavigate } from '@tanstack/react-router';
import { AudioLinesIcon, PauseIcon, PlayIcon, SkipBackIcon, SkipForwardIcon, SquareIcon, UsersRoundIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/shared/bits';
import { Hint } from '@/components/shared/Hint';
import { SelectField } from '@/components/shared/SelectField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { liveContent } from '@/components/editor/ManuscriptEditor';
import { updateFilm } from '@/lib/actions';
import { useLive } from '@/lib/hooks';
import type { Book, Scene, World } from '@/lib/model';
import { scriptOrder } from '@/film/script/build';
import { useProductionScript } from '@/film/script/hooks';
import { cueName, titleCase } from '@/film/script/elements';
import { useVault } from '@/stores/vault';
import { cn } from '@/lib/utils';
import { RATES, type ReadAloudSettings } from './model';
import { pauseReading, rereading, resumeReading, skipReading, speech, startReading, stopReading, usePlayer, type Reading } from './player';
import { castVoices, rankVoices, startAt, utterances, type Utterance } from './speech';

/**
 * Filmmaking → Script → Read Aloud: the script read by the computer's own
 * voices (the browser's speechSynthesis), a voice for each character and
 * one for the narrator, kept with the production. The bar under the top bar
 * plays, pauses and stops; it reads from the cursor (or the scene's top),
 * lights the element it's reading and keeps it in view, and goes on to the
 * next scene if you like. Leaving the scene stops it.
 */

const PILL = 'rounded-full font-mono text-xs tracking-[0.08em] uppercase';

/** The script's top bar button: shows or hides the Read Aloud bar. */
export function ReadAloudButton() {
  const open = usePlayer((s) => s.open);
  return (
    <Hint label="Hear the script read, a voice for each character">
      <Button
        variant="outline"
        size="sm"
        aria-pressed={open}
        className={cn(PILL, open && 'border-primary bg-primary/10')}
        onClick={() => {
          if (open) stopReading();
          usePlayer.setState({ open: !open });
        }}
      >
        <AudioLinesIcon /> Read Aloud
      </Button>
    </Hint>
  );
}

/** The computer's voices, best first (speech.ts), and whether they've had time to load (they come a moment after the page). */
function useVoices() {
  const synth = speech();
  const [list, setList] = useState<SpeechSynthesisVoice[]>(() => synth?.getVoices() ?? []);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!synth) return;
    const update = () => setList(synth.getVoices());
    synth.addEventListener('voiceschanged', update);
    update();
    const timer = setTimeout(() => setWaited(true), 1500);
    return () => {
      synth.removeEventListener('voiceschanged', update);
      clearTimeout(timer);
    };
  }, [synth]);
  const voices = useMemo(() => rankVoices(list, navigator.language || 'en'), [list]);
  return { supported: Boolean(synth), voices, ready: list.length > 0 || waited };
}

/** The element being read, in the editor (a screenplay element's content sits in React's own wrapper). */
const lit = (id: string) => {
  const block = `.ballad-editor .bn-block-outer[data-id="${CSS.escape(id)}"] > .bn-block`;
  return `${block} > .bn-block-content, ${block} > .react-renderer > .bn-block-content`;
};

const voiceLabel = (v: SpeechSynthesisVoice) => `${v.name.replace(/^Microsoft\s+/, '').replace(/\s+-\s+.*$/, '')}${v.localService ? '' : ' (Online)'}`;

export function ReadAloudBar({ scene, book, world }: { scene: Scene; book: Book; world: World }) {
  const open = usePlayer((s) => s.open);
  return open ? <Bar scene={scene} book={book} world={world} /> : null;
}

function Bar({ scene, book, world }: { scene: Scene; book: Book; world: World }) {
  const navigate = useNavigate();
  const { status, index, total, blockId, speaker } = usePlayer();
  const { supported, voices, ready } = useVoices();
  const settings: ReadAloudSettings = useMemo(() => world.film?.readAloud ?? {}, [world.film?.readAloud]);
  const save = (changes: Partial<ReadAloudSettings>) => updateFilm(world.id, { readAloud: { ...settings, ...changes } });
  const parts = useLive('parts');
  const script = useProductionScript();
  /** Everyone who speaks in the production's scripts: this scene's first. */
  const speakers = useMemo(() => {
    const names = (elements: { type: string; text: string }[]) => elements.filter((e) => e.type === 'character').map((e) => cueName(e.text)).filter(Boolean);
    const here = names(script.byId.get(scene.id)?.elements ?? []);
    return [...new Set([...here, ...script.scenes.flatMap((s) => names(s.elements))])];
  }, [script, scene.id]);
  const cast = useMemo(() => castVoices(speakers, voices, settings), [speakers, voices, settings]);
  const rate = settings.rate ?? 1;
  const none = supported && ready && !voices.length;

  /** The element the cursor was last in, in this scene's script. */
  const caret = useRef<string | null>(null);
  useEffect(() => {
    const track = () => {
      const node = document.getSelection()?.anchorNode;
      const el = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('.ballad-editor .bn-block-outer[data-id]');
      if (el) caret.current = el.dataset.id ?? null;
    };
    document.addEventListener('selectionchange', track);
    return () => document.removeEventListener('selectionchange', track);
  }, []);

  /** The scene as it is now (as the editor holds it, with its blocks' ids), read with these settings. */
  const reading = (): Reading & { content: unknown[] } => {
    const content = liveContent(scene.id) ?? useVault.getState().vault.scenes[scene.id]?.content ?? scene.content;
    const lines = utterances(content, settings);
    const voiceOf = (line: Utterance) => (line.speaker ? cast.voices.get(line.speaker) : cast.narrator) ?? null;
    return {
      content,
      lines,
      voiceOf,
      rate,
      onError: (message) => toast.error('Read Aloud stopped', { description: message }),
      onEnd: () => {
        if (settings.carryOn === false) return;
        const vault = useVault.getState().vault;
        const order = scriptOrder(book, parts, Object.values(vault.scenes).filter((s) => !s.deletedAt));
        const next = order[order.findIndex((s) => s.id === scene.id) + 1];
        if (!next) return;
        usePlayer.setState({ handoff: next.id });
        void navigate({ to: '/manuscript/$sceneId', params: { sceneId: next.id } });
      },
    };
  };
  const play = (fromTop = false) => {
    const r = reading();
    if (!r.lines.length) return toast('Nothing to read', { description: 'This scene has nothing to say yet, or all of it is skipped.' });
    startReading(r, fromTop ? 0 : startAt(r.content, r.lines, caret.current));
  };

  // Leaving the scene (or the script) stops it.
  useEffect(() => () => stopReading(), []);
  // Arriving from the scene before, reading on.
  const handoff = usePlayer((s) => s.handoff);
  useEffect(() => {
    if (handoff !== scene.id || !ready) return;
    usePlayer.setState({ handoff: null });
    if (voices.length) play(true);
    // Once, as the scene it was handed opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handoff, ready]);
  // A voice or the speed changed while reading: the line starts over with it.
  useEffect(() => {
    if (usePlayer.getState().status !== 'idle') rereading(reading());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cast, rate]);
  // The element being read, kept in view.
  useEffect(() => {
    if (!blockId) return;
    const el = document.querySelector(`.ballad-editor .bn-block-outer[data-id="${CSS.escape(blockId)}"]`);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el?.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  }, [blockId]);
  const who = speaker ? titleCase(speaker) : 'Narrator';
  return (
    <div role="region" aria-label="Read Aloud" className="flex shrink-0 flex-wrap items-center gap-2 border-b px-6 py-2">
      {blockId && <style>{`${lit(blockId)} { background: color-mix(in oklab, var(--primary) 18%, transparent); box-shadow: 0 0 0 4px color-mix(in oklab, var(--primary) 18%, transparent); border-radius: 3px; }`}</style>}
      <AudioLinesIcon className="size-4 text-muted-foreground" />
      <Label className="mr-1">Read Aloud</Label>
      {!supported ? (
        <span className="text-[13px] text-muted-foreground">Reading aloud isn’t available here.</span>
      ) : none ? (
        <span role="status" className="text-[13px] text-muted-foreground">
          No voices are installed on this computer. On Windows, add one in Settings → Time & Language → Speech, then open Ballad again.
        </span>
      ) : (
        <>
          <span className="flex items-center rounded-full border">
            <Hint label="The line before">
              <Button variant="ghost" size="icon-sm" aria-label="Previous line" className="rounded-full" disabled={status === 'idle'} onMouseDown={(e) => e.preventDefault()} onClick={() => skipReading(-1)}>
                <SkipBackIcon />
              </Button>
            </Hint>
            {status === 'playing' ? (
              <Button variant="ghost" size="icon-sm" aria-label="Pause" className="rounded-full" onMouseDown={(e) => e.preventDefault()} onClick={pauseReading}>
                <PauseIcon />
              </Button>
            ) : (
              <Hint label={status === 'paused' ? 'Play on' : 'Play, from the cursor (or the top of the scene)'}>
                <Button variant="ghost" size="icon-sm" aria-label="Play" className="rounded-full" disabled={!ready} onMouseDown={(e) => e.preventDefault()} onClick={() => (status === 'paused' ? resumeReading() : play())}>
                  <PlayIcon />
                </Button>
              </Hint>
            )}
            <Hint label="Stop">
              <Button variant="ghost" size="icon-sm" aria-label="Stop" className="rounded-full" disabled={status === 'idle'} onClick={stopReading}>
                <SquareIcon />
              </Button>
            </Hint>
            <Hint label="The line after">
              <Button variant="ghost" size="icon-sm" aria-label="Next line" className="rounded-full" disabled={status === 'idle'} onMouseDown={(e) => e.preventDefault()} onClick={() => skipReading(1)}>
                <SkipForwardIcon />
              </Button>
            </Hint>
          </span>
          <Button variant="ghost" size="sm" className="font-mono text-[11px] tracking-[0.06em] uppercase" disabled={!ready} onMouseDown={(e) => e.preventDefault()} onClick={() => play(true)}>
            From The Top
          </Button>
          <span aria-live="off" className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
            {status === 'idle' ? `${speakers.length ? `${speakers.length} ${speakers.length === 1 ? 'voice' : 'voices'} and the narrator` : 'The narrator'}` : `${who} · ${index + 1} / ${total}${status === 'paused' ? ' · Paused' : ''}`}
          </span>
          <span className="ml-auto flex items-center gap-2">
            <SelectField label="Speed" variant="chip" value={rate} onChange={(r) => save({ rate: r })} options={RATES.map((r) => ({ value: r, label: `${r}×` }))} />
            <VoicesPopover settings={settings} save={save} voices={voices} speakers={speakers} cast={cast} />
          </span>
        </>
      )}
      <Hint label="Close Read Aloud">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close Read Aloud"
          className={cn('rounded-full', (!supported || none) && 'ml-auto')}
          onClick={() => {
            stopReading();
            usePlayer.setState({ open: false });
          }}
        >
          <XIcon />
        </Button>
      </Hint>
    </div>
  );
}

function VoicesPopover({
  settings,
  save,
  voices,
  speakers,
  cast,
}: {
  settings: ReadAloudSettings;
  save: (changes: Partial<ReadAloudSettings>) => void;
  voices: SpeechSynthesisVoice[];
  speakers: string[];
  cast: ReturnType<typeof castVoices<SpeechSynthesisVoice>>;
}) {
  const options = (picked: SpeechSynthesisVoice | undefined) => [{ value: null as string | null, label: `Automatic${picked ? ` · ${voiceLabel(picked)}` : ''}` }, ...voices.map((v) => ({ value: v.voiceURI as string | null, label: voiceLabel(v) }))];
  const kept = (uri: string | undefined) => (uri && voices.some((v) => v.voiceURI === uri) ? uri : null);
  const setVoice = (name: string, uri: string | null) => {
    const next = { ...settings.voices };
    if (uri) next[name] = uri;
    else delete next[name];
    save({ voices: next });
  };
  const toggle = (key: 'skipAction' | 'skipParentheticals' | 'readCues' | 'carryOn', label: string, hint: string, on: boolean) => (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13px]">
      <Checkbox checked={on} onCheckedChange={(v) => save({ [key]: v === true })} className="mt-0.5" />
      <span className="flex flex-col">
        {label}
        <span className="text-[11.5px] text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={PILL}>
          <UsersRoundIcon /> Voices
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[min(560px,70vh)] w-[340px] flex-col gap-4 overflow-y-auto">
        <section className="flex flex-col gap-2">
          <Label>Voices</Label>
          <p className="text-[12px] text-muted-foreground">Kept with the production. Voices on this computer come first; an online one needs the internet.</p>
          <div className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)] items-center gap-x-2 gap-y-1.5 text-[13px]">
            <span className="truncate font-medium">Narrator</span>
            <SelectField label="Narrator’s voice" value={kept(settings.narrator)} onChange={(uri) => save({ narrator: uri ?? undefined })} options={options(cast.narrator)} />
            {speakers.map((name) => (
              <FragmentRow key={name} name={name}>
                <SelectField label={`${titleCase(name)}’s voice`} value={kept(settings.voices?.[name])} onChange={(uri) => setVoice(name, uri)} options={options(cast.voices.get(name))} />
              </FragmentRow>
            ))}
          </div>
          {!speakers.length && <p className="text-[12px] text-muted-foreground">Characters show here once the script has cues.</p>}
        </section>
        <section className="flex flex-col gap-2.5">
          <Label>Read</Label>
          {toggle('skipAction', 'Skip Action', 'Action and transitions; headings and lines are still read.', Boolean(settings.skipAction))}
          {toggle('skipParentheticals', 'Skip Parentheticals', '(beat), (quietly) and the like.', Boolean(settings.skipParentheticals))}
          {toggle('readCues', 'Read Character Names', 'The narrator says who speaks before each line.', Boolean(settings.readCues))}
          {toggle('carryOn', 'Go On To The Next Scene', 'At the end of a scene, open the next and read on.', settings.carryOn !== false)}
        </section>
      </PopoverContent>
    </Popover>
  );
}

function FragmentRow({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <span className="truncate">{titleCase(name)}</span>
      {children}
    </>
  );
}
