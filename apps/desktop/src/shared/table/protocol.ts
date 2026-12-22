/**
 * protocol.ts — the messages between a player's side of Play's table and the
 * GM's (docs/shared-table.md, "How it's built"). Pure, no Electron, every
 * message plain JSON with a version (`v`), so a network can carry them later.
 *
 *   intents   a player's side to the GM's: what it would like to happen. The
 *             GM's side decides (main/table/referee.ts) with the same rules
 *             as today (main/tableAccess.ts, shared/walls.ts playerScene).
 *   views     the GM's side back: what a player may see of a campaign, records
 *             into an account's vault, and corrections (what was refused, as
 *             the campaign has it, so the sender's window shows the truth).
 *
 * Today (phase 0) they're carried in-process on this computer
 * (main/table/local.ts); a cloud transport puts them on a network without
 * touching the referee.
 */
import type { TableAct, TableChange } from '../ipc';

/** The protocol's version: a message with another is not taken. */
export const TABLE_PROTOCOL = 1 as const;

type Message<T> = { v: typeof TABLE_PROTOCOL } & T;

// -- A record change, by what it is at the table --------------------------

/** A scene: a player's may change only the turn order and the doors they may open or close (shared/walls playerScene); never its sound. */
export type SceneChange = TableChange & { collection: 'playScenes' };
/** A chat entry (`tableLog`) or a game log event (`gameLog`): a player's new ones as themselves; who wrote one and whom it's for never change. */
export type ChatChange = TableChange & { collection: 'tableLog' | 'gameLog' };
/** What a change is, at the table. */
export type ChangeKind = 'scene' | 'chat' | 'token' | 'macro' | 'sheet' | 'randomTable' | 'record';

export function changeKind(c: TableChange): ChangeKind {
  switch (c.collection) {
    case 'playScenes':
      return 'scene';
    case 'tableLog':
    case 'gameLog':
      return 'chat';
    case 'tokens':
      return 'token';
    case 'macros':
      return 'macro';
    case 'pcs':
      return 'sheet';
    case 'randomTables':
      return 'randomTable';
    default:
      return 'record';
  }
}

// -- Intents: a player's side to the GM's ---------------------------------

/** A player's changes to a campaign, record by record (tokens, chat entries, macros, a scene's turn order and doors, their sheets). */
export type ChangesIntent = Message<{ type: 'changes'; from: string; ownerId: string; changes: TableChange[] }>;
/** A Tabletop sheet's roll or card (Play Mode), for the Play window showing its campaign (it puts it in the chat as a change). */
export type ActIntent = Message<{ type: 'act'; from: string; act: TableAct }>;
/** An invite answered: joining (accept) or declining. `email`: the one the invite was sent to. */
export type AnswerIntent = Message<{ type: 'answer'; from: string; email: string; ownerId: string; worldId: string; accept: boolean; at: string }>;
/** A player leaves a campaign: out of its players, and their characters out of the GM's party. */
export type LeaveCampaignIntent = Message<{ type: 'leaveCampaign'; from: string; ownerId: string; worldId: string; at: string }>;
/** One of a player's characters leaves a campaign (taken out, or put in another): the GM's party copy goes. */
export type LeaveSheetIntent = Message<{ type: 'leaveSheet'; from: string; ownerId: string; worldId: string; pcId: string; at: string }>;

export type TableIntent = ChangesIntent | ActIntent | AnswerIntent | LeaveCampaignIntent | LeaveSheetIntent;

// -- Views: the GM's side back ---------------------------------------------

/** A campaign's records as one account may see them (the GM: all but their planning; a player: tableAccess forPlayer). */
export type CampaignView = Message<{ type: 'campaign'; to: string; ownerId: string; worldId: string; records: Record<string, unknown> }>;
/** Records into an account's vault (the campaign's, into the GM's; a sheet mirrored, into its player's). `version`: a vault made for an account that has none yet. */
export type RecordsView = Message<{ type: 'records'; to: string; changes: TableChange[]; version?: number }>;
/** What was refused, as the campaign has it (a token's effects as the player sees them; a scene as it is), for the sender's window. */
export type CorrectionsView = Message<{ type: 'corrections'; to: string; ownerId: string; changes: TableChange[] }>;

export type TableView = CampaignView | RecordsView | CorrectionsView;

export type TableMessage = TableIntent | TableView;

/** A message, versioned. */
export const tableMessage = <T extends { type: TableMessage['type'] }>(body: T): Message<T> => ({ v: TABLE_PROTOCOL, ...body });

const INTENTS = new Set(['changes', 'act', 'answer', 'leaveCampaign', 'leaveSheet']);
const VIEWS = new Set(['campaign', 'records', 'corrections']);
const isObject = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isChange = (c: unknown) => isObject(c) && typeof c.collection === 'string' && typeof c.id === 'string' && 'record' in c && (c.record === null || isObject(c.record));

/** Whether something arrived is a message of this version, of a known type, its changes well formed (the shape only: the referee decides the rest). */
export function isTableMessage(x: unknown): x is TableMessage {
  if (!isObject(x) || x.v !== TABLE_PROTOCOL || typeof x.type !== 'string') return false;
  if (!INTENTS.has(x.type) && !VIEWS.has(x.type)) return false;
  if ('changes' in x && !(Array.isArray(x.changes) && x.changes.every(isChange))) return false;
  const who = INTENTS.has(x.type) ? x.from : x.to;
  return typeof who === 'string';
}
