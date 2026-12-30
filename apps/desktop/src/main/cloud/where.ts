/**
 * where.ts — about where this computer is, for the account's list of where
 * it's signed in: the city, region and country, as Monospace's website tells
 * it from the network it asked from. Only a release build signed in to the
 * account asks, so nothing leaves a test or a computer that isn't signed in.
 */
import { app } from 'electron';
import { placeFrom, type Place } from './place';

const ASK = 'https://www.monospacelabs.dev/api/where';

/** Nothing, when it can't be told (offline, or no answer in five seconds). */
export async function whereAmI(): Promise<Place | null> {
  if (!app.isPackaged) return null;
  try {
    const answer = await fetch(ASK, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    return answer.ok ? placeFrom(await answer.json()) : null;
  } catch {
    return null;
  }
}
