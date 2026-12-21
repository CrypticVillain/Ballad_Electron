import { create } from 'zustand';
import { pieces, type Utterance } from './speech';

/**
 * Filmmaking → Read Aloud, the player: says a scene's utterances (speech.ts)
 * one after another with the browser's speechSynthesis, each in its
 * speaker's voice. Pausing stops the voice and remembers where it was;
 * playing again starts that line over (pause and resume aren't reliable
 * across voices). Nothing is ever sent anywhere: the voices are the
 * computer's own (an online one, if you picked it, is Windows' business).
 */

type Status = 'idle' | 'playing' | 'paused';

type PlayerState = {
  /** The Read Aloud bar shows (Filmmaking's script). */
  open: boolean;
  status: Status;
  /** Where it is: the line's index, its editor block, and who's speaking (null: the narrator). */
  index: number;
  total: number;
  blockId: string | null;
  speaker: string | null;
  /** The scene to go on reading when it opens (the one before ended with Go On To The Next Scene). */
  handoff: string | null;
};

export const usePlayer = create<PlayerState>(() => ({ open: false, status: 'idle', index: 0, total: 0, blockId: null, speaker: null, handoff: null }));

/** The browser's speech, if it has any. */
export const speech = (): SpeechSynthesis | undefined => (typeof window !== 'undefined' ? window.speechSynthesis : undefined);

export type Reading = {
  lines: Utterance[];
  /** The voice a line is said in (null: the browser's own default). */
  voiceOf: (line: Utterance) => SpeechSynthesisVoice | null;
  rate: number;
  /** Said the last line. */
  onEnd?: () => void;
  onError?: (message: string) => void;
};

let reading: Reading | null = null;
/** Counts what's been started: a voice's late "ended" for something stopped since is ignored. */
let token = 0;
/** The utterance being said (kept, or Chromium can drop its events). */
let saying: SpeechSynthesisUtterance | null = null;

function say(index: number) {
  const synth = speech();
  const r = reading;
  const line = r?.lines[index];
  if (!synth || !r || !line) {
    stopReading();
    r?.onEnd?.();
    return;
  }
  const mine = ++token;
  usePlayer.setState({ status: 'playing', index, total: r.lines.length, blockId: line.id, speaker: line.speaker });
  const parts = pieces(line.text);
  const voice = r.voiceOf(line);
  const next = (part: number) => {
    if (mine !== token) return;
    if (part >= parts.length) return say(index + 1);
    const u = new window.SpeechSynthesisUtterance(parts[part]);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    }
    u.rate = r.rate;
    u.onend = () => next(part + 1);
    u.onerror = (e) => {
      if (mine !== token || e.error === 'interrupted' || e.error === 'canceled') return;
      stopReading();
      r.onError?.(e.error === 'voice-unavailable' || e.error === 'synthesis-unavailable' ? 'That voice isn’t available. Pick another in Voices.' : 'The voice stopped with an error.');
    };
    saying = u;
    synth.speak(u);
  };
  next(0);
}

/** Starts reading these lines from `at`. */
export function startReading(r: Reading, at = 0) {
  cancelVoice();
  reading = r;
  say(Math.max(0, Math.min(at, r.lines.length - 1)));
}

export function pauseReading() {
  if (usePlayer.getState().status !== 'playing') return;
  token++;
  cancelVoice();
  usePlayer.setState({ status: 'paused' });
}

/** Plays on from where it paused (that line, again from its start). */
export function resumeReading() {
  if (reading && usePlayer.getState().status === 'paused') say(usePlayer.getState().index);
}

/** The line before or after (while reading or paused). */
export function skipReading(by: -1 | 1) {
  const { status, index } = usePlayer.getState();
  if (!reading || status === 'idle') return;
  const to = Math.max(0, Math.min(reading.lines.length - 1, index + by));
  if (status === 'playing') say(to);
  else usePlayer.setState({ index: to, blockId: reading.lines[to]!.id, speaker: reading.lines[to]!.speaker });
}

/** Changes how it reads while it's reading (a voice, the speed): the line now starts over with it. */
export function rereading(r: Reading) {
  if (!reading) return;
  reading = r;
  if (usePlayer.getState().status === 'playing') say(usePlayer.getState().index);
}

export function stopReading() {
  token++;
  reading = null;
  cancelVoice();
  usePlayer.setState({ status: 'idle', index: 0, total: 0, blockId: null, speaker: null });
}

function cancelVoice() {
  saying = null;
  speech()?.cancel();
}

/** Whatever's being said stops with the page. */
if (typeof window !== 'undefined') window.addEventListener('beforeunload', () => speech()?.cancel());

export const speakingNow = () => saying;
