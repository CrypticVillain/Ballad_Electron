/**
 * Filmmaking → Read Aloud: how a production's script is read aloud by the
 * computer's own voices, kept with the production (FilmDetails.readAloud).
 * Voices are kept by their voiceURI; one that isn't on this computer is
 * picked again for it.
 */
export type ReadAloudSettings = {
  /** Who reads the scene headings, action and parentheticals (unset: picked for you). */
  narrator?: string;
  /** Each character's voice, by the name their cues use ("INES"); unset: one picked for them. */
  voices?: Record<string, string>;
  /** 0.5–2 (1: as the voice speaks). */
  rate?: number;
  /** Leave out action and transitions: just the headings and what's said. */
  skipAction?: boolean;
  /** Leave out parentheticals ("(beat)"). */
  skipParentheticals?: boolean;
  /** Say each character's name before their lines. */
  readCues?: boolean;
  /** At a scene's end, go on to the next one. Off: stop there. */
  carryOn?: boolean;
};

export const RATES = [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2] as const;
