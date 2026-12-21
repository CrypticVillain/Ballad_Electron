import { live } from '@/lib/model';
import { roll } from '@/lib/tabletop';
import { useVault } from '@/stores/vault';
import { findTable, issuesOf, rollTable, type TableResult } from '@/tabletop/tables/roll';
import { cardRoll, type RollCard } from '../sheet/rolls';
import { emote, postCard, say, type Speaker } from './actions';
import { parseCommand, whisperTarget } from './commands';
import { rulesOf } from './rules';

/**
 * Play → running the chat's commands (play/table/commands) at the table: a
 * line typed in the chat, or a macro's lines (play/macros). Each line is
 * checked before anything is sent (a roll that isn't dice, a whisper to no
 * one, a table that isn't there or can't be rolled), so a macro sends all
 * its lines or none.
 */

/** Who's at the table (the chat's To), and how what's said goes: to `to` (null: everyone), the GM's rolls hidden or not. */
export type CommandContext = {
  speaker: Speaker;
  gm: boolean;
  /** Everyone at the table (you too): the GM's name ends "(GM)". */
  people: { accountId: string; name: string; aliases?: string[] }[];
  to: string | null;
  /** The GM's Roll Hidden: rolls go to the GM only. */
  hidden: boolean;
};

export type Prepared = { run: () => void } | { error: string; hint?: string };

/** A roll on a random table, as a card in the chat: the table's name, the row's words, and what was rolled. */
export function tableCard(result: TableResult): RollCard {
  return {
    kind: 'table',
    title: result.table,
    rolls: [],
    facts: [{ label: result.die, value: String(result.total) }, ...result.rolls.slice(0, 6).map((r) => ({ label: r.label === r.expression ? r.expression : `${r.label} (${r.expression})`, value: String(r.total) }))],
    text: result.text,
  };
}

/** The campaign's random tables (the GM's: a player's window has none). */
const tablesOf = (worldId: string) => live(useVault.getState().vault.randomTables).filter((t) => t.worldId === worldId);

/** A random table rolled into the chat: to everyone, or (`hidden`) the GM only. */
export function postTableRoll(speaker: Speaker, result: TableResult, hidden: boolean, to?: string[]) {
  postCard(speaker, tableCard(result), hidden ? [] : to);
}

/** A line for the chat, checked: its run, or what's wrong with it. */
export function prepareCommand(line: string, ctx: CommandContext): Prepared {
  const words = line.trim();
  if (!words) return { error: 'There’s nothing to send.' };
  const { speaker, gm } = ctx;
  const whom = ctx.to === null ? undefined : [ctx.to];
  const c = parseCommand(words);
  if (c.kind === 'error') return { error: c.message };
  if (c.kind === 'say') return { run: () => say(speaker, c.text, whom) };
  if (c.kind === 'emote') return { run: () => emote(speaker, c.text) };
  if (c.kind === 'roll') {
    if (!roll(c.expression, () => 0)) return { error: `“${c.expression}” isn’t a roll`, hint: 'Try /r 1d20+5, /r 2d6+3 or /r 4d6kh3.' };
    return {
      run: () => {
        const r = cardRoll(c.label || 'Roll', c.expression)!;
        postCard(speaker, { kind: 'roll', title: c.label || c.expression, rolls: [r] }, c.hidden || (gm && ctx.hidden) ? [] : whom);
      },
    };
  }
  if (c.kind === 'table') {
    if (!gm) return { error: 'Only the GM rolls on the campaign’s tables', hint: 'Ask the GM, or roll dice: /r 1d20.' };
    const tables = tablesOf(speaker.worldId);
    const table = findTable(tables, c.name);
    if (!table) return { error: `There’s no table called “${c.name}”`, hint: tables.length ? `The campaign’s tables: ${tables.map((t) => t.name).sort().slice(0, 8).join(', ')}.` : 'Make one in the Library: Tables.' };
    const issues = issuesOf(table, tables);
    if (issues.length) return { error: `“${table.name}” can’t be rolled yet`, hint: issues[0] };
    return {
      run: () => {
        const result = rollTable(table, tablesOf(speaker.worldId));
        if (!('error' in result)) postTableRoll(speaker, result, c.hidden || ctx.hidden, whom);
      },
    };
  }
  // A whisper: to someone at the table, by name (a player only to the GM, if the table says so).
  const whispers = rulesOf(speaker.worldId).playerWhispers || gm;
  const others = ctx.people.filter((p) => p.accountId !== speaker.accountId && (whispers || p.name.endsWith('(GM)')));
  const self = ctx.people.filter((p) => p.accountId === speaker.accountId);
  const target = whisperTarget(c.to, [...others, ...self].map((p) => ({ ...p, gm: p.name.endsWith('(GM)') })));
  if (!target || !target.text) return { error: 'Whisper to whom?', hint: `Start with their name: /w ${others[0]?.name.split(' ')[0] ?? 'Name'} meet me outside` };
  return { run: () => say(speaker, target.text, [target.accountId]) };
}

/** Lines for the chat, all checked first: their run, or the first one's error (nothing is sent). */
export function prepareLines(lines: string[], ctx: CommandContext): Prepared {
  const prepared = lines.map((l) => prepareCommand(l, ctx));
  const bad = prepared.findIndex((p) => 'error' in p);
  if (bad >= 0) {
    const p = prepared[bad] as { error: string; hint?: string };
    return lines.length > 1 ? { error: `Line ${bad + 1}: ${p.error}`, hint: p.hint } : p;
  }
  return { run: () => prepared.forEach((p) => (p as { run: () => void }).run()) };
}
