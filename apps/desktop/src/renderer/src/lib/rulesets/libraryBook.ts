import { useState } from 'react';
import { useCharacter, useRole, useWorld } from '@/lib/hooks';
import { useCharacterRuleset } from './hooks';
import { rulesetOf } from './index';
import { defaultBook } from './lookup';

/**
 * libraryBook.ts — the book the Library, Spells and Items pages start on:
 * the rules being played's SRD (srd-2024 for the 2024 rules, srd-2014 for
 * the 2014 ones): a player's character's, else the open campaign's. Outside
 * a campaign, every book. Picking a book (Every Book too) keeps it.
 */
export function useRulesetBook(books: readonly string[]): [string | null, (book: string | null) => void] {
  const world = useWorld();
  const pc = useCharacter();
  const player = useRole() === 'player';
  const mine = useCharacterRuleset(player ? pc : null);
  const rules = player && pc ? mine : world?.section === 'tabletop' ? rulesetOf(world) : null;
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  return [chosen === undefined ? defaultBook(rules, books) : chosen, setChosen];
}
