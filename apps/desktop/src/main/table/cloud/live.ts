/**
 * live.ts — the rules of the table's live channel (`ballad-table:<space>`),
 * which the GM's computer (host.ts) and a player's (guest.ts) both keep.
 * Libretto's main/cloud/live.ts is the pattern: every message is a frame
 * (sealing.ts LiveFrame), sealed with its audience's key, signed by whoever
 * sent it (as the GM's signed roster has them), with a count that only goes
 * up within the sender's session; one sent too long ago, too big, or one too
 * many in a while isn't taken.
 *
 *   view       the GM's: records, as they're published (to the table, or one player)
 *   verdict    the GM's: a player's intents taken up to here, and the truth for one that wasn't taken as sent
 *   here       the GM's: their Ballad is running (and whether their Play window is open on the table)
 *   intent     a player's: what they'd like to happen, for the GM's computer to judge
 *   ask        a player's: what went live that they missed (by its number), to be sent again
 *   want       a player's: a file their computer couldn't fetch from its catalog address (phase 6), to be uploaded
 *   presence   a player's: this computer of theirs is at the table (and whether its Play window is open on it), or gone
 *   open       a player's: a line or a roll to everyone, said while nobody runs the table (it needs no ruling), shown
 *              at once by the others until the table's computer publishes it (its intent waits for that as ever)
 *   records, people, referee   the server's: something was written, somebody came or went, another of the GM's
 *              computers runs the table now (nothing about what). `records` only for a write that didn't all go live
 *              (phase 10), and then the table's computer may say it itself
 *
 * Phase 10: which topic each goes on (server.ts: the table's, one person's, the referees'). A view for the table,
 * here, presence, open and the server's own go to everyone; a verdict and a view for one person, to that person's
 * computers alone; an intent, an ask and a want, to the computers that may run the table. A message nobody else can
 * open is no longer heard, and counted, by everyone.
 *
 * Phase 6: Realtime takes a message of so many bytes at most (the project's plan says how many: 256 KB on the free
 * plan), so a frame bigger than one message goes in pieces (`framed`), each a message of its own, and is put together
 * again before anything else looks at it; the pieces' sealing is the whole frame's, so a piece that isn't what was sent
 * makes the whole one not open. A sender has only so many pieces on their way at once, and so many in a while.
 * Something too big even in pieces doesn't go live: the GM's records are pulled (they're written first), and a
 * player's intent goes as a sealed file at the table (guest.ts), whose key the intent carries.
 *
 * Every cap of the channel is here, in one place (CAPS), measured against what the table sends (live.test.ts).
 */
import { randomInt } from 'node:crypto';
import type { LiveFrame } from './sealing';
import type { ChannelEvent, TableChannel } from './server';

/**
 * The channel's caps (measured: live.test.ts; docs/shared-table.md, phase 6).
 *
 *   piece      one message on the channel: a frame's sealed bytes (base64) up to this, in one message; a bigger one in
 *              pieces of this. Measured on the suite's project (2026-12-25): messages up to 128 KB are heard, 256 KB
 *              refused; a piece is a quarter of the largest heard.
 *   message    a whole frame put together (base64). Measured (live.test.ts): a token's move 0.4 KB, a level 5 cleric's
 *              whole sheet 15 KB, a cave with 300 walls 32 KB, a round's chat 7 KB; so nearly everything goes in one
 *              piece, and 1 MB leaves room for a sheet with a long journal in its notes. Bigger: not live.
 *   pieces     the most pieces one frame may come in (message / piece, rounded up).
 *   unfinished frames from one sender whose pieces are still coming (more are dropped), and from everyone together.
 *   pieceWait  a frame not finished this long after its first piece is dropped.
 *   window, inWindow   what one computer takes from one sender in a while (frames; pieces count one each): 300 in
 *              5 s, above what a sender's computer sends at its fastest (burst + perSecond x 5 s = 140), so nothing a
 *              paced computer sends is ever dropped for being too much, and far above a player's busiest (in the crowd
 *              test, crowd.test.ts: a round's moves, rolls and chat, presence every 30 s and intents sent again) and
 *              a GM's (a view for each audience at each change).
 *   fresh      a frame sent longer ago than this (by the sender's clock) isn't taken: room for clocks a few minutes apart.
 *
 * What a computer sends (paced: Realtime has a rate for the whole project, which depends on its plan. The suite's
 * project is on the Free plan: 100 messages a second for the whole project, shared with the suite's other apps, and
 * 2,000,000 a month, each counted once for its sender and once for each computer that hears it. So the table sends
 * little (phase 10), and no computer may send fast for long):
 *
 *   perSecond, burst   one computer sends at most this many messages a second, sustained, and this many at once after
 *              a quiet while (a token bucket, one for all of a computer's topics). 20 a second is a fifth of what the
 *              Free plan allows the whole project; a round of six players' turns and the GM's is 37 messages
 *              sent in 15 s by seven computers together (counts.test.ts), so only a frame in many pieces ever meets it: a
 *              whole 1 MB frame is 32 pieces, which go at once after a quiet while (the burst) and in a second and a
 *              half at worst. (Measured on the suite's project, 2026-12-25, scripts/measure-realtime.mjs: 160 a second
 *              from one computer with none refused. The plan's number is the one that binds, not that one.)
 *   coalesce   a player's token moves (and their marks and templates) are sent at most this often: one moved again
 *              and again goes as where it is now, not every step on the way (guest.ts: latest wins, per thing); and
 *              the table's computer publishes positions that changed this long after (host.ts soon()), so several go
 *              as one view.
 *   backoff, backoffMost   when Realtime says it's over its rate (or doesn't answer), the computer waits this long
 *              before sending again, twice as long each time it's refused again, up to backoffMost; nothing is dropped.
 *   quiet      the table's computer not heard from for this long, another that may run it (the GM's other computer,
 *              if Table Settings' Take Over When The Table's Computer Drops is on) takes it over; a Co-GM's waits
 *              coGmQuiet, so the GM's own goes first.
 */
export const CAPS = {
  piece: 32 * 1024,
  message: 1024 * 1024,
  pieces: 32,
  unfinished: 2,
  unfinishedAll: 64,
  pieceWait: 30_000,
  window: 5000,
  inWindow: 300,
  fresh: 4 * 60_000,
  perSecond: 20,
  burst: 40,
  coalesce: 250,
  backoff: 250,
  backoffMost: 8000,
  quiet: 20_000,
  coGmQuiet: 30_000,
} as const;

/** Realtime didn't take a message: over the project's rate (or it didn't answer). Sent again later (paced). */
export class RateLimited extends Error {
  constructor(message = 'Over the channel’s rate') {
    super(message);
  }
}

/**
 * A table's channel that sends at the pace Realtime takes (CAPS.perSecond, CAPS.burst): what's sent waits its turn,
 * in order; a message sent with a `key` replaces one with the same key still waiting (latest wins: "here", presence);
 * one Realtime refuses (RateLimited) is sent again after a while (CAPS.backoff, doubling, up to CAPS.backoffMost), as
 * often as it takes: nothing is dropped while the channel's joined. Each send() resolves when its message has gone
 * (or, replaced, when the one that replaced it has).
 */
export function paced(channel: TableChannel, clock: { now?: () => number; wait?: (ms: number) => Promise<void> } = {}): TableChannel & { waiting(): number } {
  const now = clock.now ?? Date.now;
  const wait = clock.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.()));
  type Item = { event: string; payload: Record<string, unknown>; key?: string; to?: string; done: () => void; promise: Promise<void> };
  const queue: Item[] = [];
  let tokens: number = CAPS.burst;
  let last = now();
  let running = false;
  let left = false;
  let backoff = 0;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      while (queue.length && !left) {
        const t = now();
        tokens = Math.min(CAPS.burst, tokens + ((t - last) * CAPS.perSecond) / 1000);
        last = t;
        if (tokens < 1) {
          await wait(Math.ceil(((1 - tokens) * 1000) / CAPS.perSecond));
          continue;
        }
        const item = queue[0]!;
        try {
          await channel.send(item.event, item.payload, undefined, item.to);
          tokens -= 1;
          backoff = 0;
        } catch (e) {
          if (e instanceof RateLimited) {
            // (Over Realtime's rate: wait, longer each time, and send it again.)
            backoff = backoff ? Math.min(backoff * 2, CAPS.backoffMost) : CAPS.backoff;
            tokens = 0;
            await wait(backoff);
            continue;
          }
          // (Anything else is the channel's to report: as if it were lost on the way.)
        }
        queue.shift();
        item.done();
      }
    } finally {
      running = false;
    }
    for (const item of queue.splice(0)) item.done();
  };
  return {
    join: (heard, status) => {
      left = false;
      channel.join(heard, status);
    },
    send(event, payload, key, to) {
      if (key) {
        const was = queue.find((x, i) => x.key === key && x.to === to && (i > 0 || !running));
        if (was) {
          was.event = event;
          was.payload = payload;
          return was.promise;
        }
      }
      let done = () => {};
      const promise = new Promise<void>((r) => (done = r));
      queue.push({ event, payload, ...(key ? { key } : {}), ...(to ? { to } : {}), done, promise });
      void run();
      return promise;
    },
    leave: () => {
      left = true;
      for (const item of queue.splice(0)) item.done();
      channel.leave();
    },
    waiting: () => queue.length,
  };
}

/** A live message: no bigger than this (its sealed bytes, as base64), at most IN_WINDOW in WINDOW ms (from one sender), sent no longer ago than FRESH. */
export const FRAME_MOST = CAPS.message;
export const WINDOW = CAPS.window;
export const IN_WINDOW = CAPS.inWindow;
export const FRESH = CAPS.fresh;
/** The table's computer says it's running every 10 s (host.ts HERE_EVERY): not heard from for this long, it isn't. */
export const AWAY_AFTER = 25_000;
/**
 * A player's computer says it's at the table every 30 s (and at once when it joins, leaves, or its Play window opens
 * or closes): not heard from for this long (two beats and a half), it isn't. Slower than the table's computer's, whose
 * silence starts a take-over: who's watching is only shown, and every beat is a message to every computer at the table.
 */
export const PRESENCE_EVERY = 30_000;
export const PLAYER_AWAY_AFTER = 75_000;
/**
 * Nobody playing (phase 11): a table is idle when no computer at it has a Play window on it. "I'm here" is for the
 * people playing (who's at the table, and whether its computer still runs it), and each one is a message to every
 * computer there, so a copy of Ballad left open says it rarely:
 *
 *   IDLE_EVERY       the table's computer, idle, says it's here this often (marked `idle`), and so does a player's
 *                    computer whose Play window isn't on the table (its presence marked `idle` too).
 *   IDLE_AWAY_AFTER  one that said so, not heard from for this long (two beats and a half), is away; and a computer
 *                    waiting to run the table takes an idle table over only after this much more silence.
 *   IDLE_GRACE       the table's computer goes idle this long after the last Play window on the table closed (or
 *                    was last heard from).
 *   WAKE_WAIT        a Play window opens on an idle table: its computer says so at once, and the table's computer
 *                    answers at once (and beats every 10 s again). Not heard within this, it counts as away (as if
 *                    it had been quiet for AWAY_AFTER), and a waiting computer's usual wait starts.
 */
export const IDLE_EVERY = 5 * 60_000;
export const IDLE_AWAY_AFTER = 12.5 * 60_000;
export const IDLE_GRACE = 30_000;
export const WAKE_WAIT = 12_000;
/**
 * A computer that crashed, lost its power or its network says nothing. The server notices, though: the connection
 * it was on the channel by is gone, and it tells the others (Realtime's own presence, said only when somebody comes or
 * goes: nothing is sent meanwhile). Off the server's list for this long (a connection that drops is back sooner), a
 * computer is away, whatever it last said and however long that would have counted.
 */
export const GONE_WAIT = 10_000;
/** What the server says of who's on the channel comes as this event (`s`: their sessions). It's no message of anybody's. */
export const ROLL = 'roll';
/**
 * The server's list of the sessions on the channel, as this computer has heard it. It isn't signed, so it only ever
 * says that somebody seen on it isn't there any more (a server can keep anybody's messages back anyway): a session
 * never on it (an older Ballad's, or one the server didn't take) goes by what it says and the times above, as before.
 */
export class Roll {
  private readonly on = new Set<string>();
  private readonly off = new Map<string, number>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  /** `changed`: somebody is away now, or back. */
  constructor(
    private readonly now: () => number,
    private readonly changed: () => void,
  ) {}
  /** The list as it is now. */
  take(payload: Record<string, unknown>): void {
    if (!Array.isArray(payload.s)) return;
    const list = new Set(payload.s.slice(0, 500).filter((x): x is string => typeof x === 'string' && /^[\w-]{8,64}$/.test(x)));
    let back = false;
    for (const s of list) {
      if (this.away(s)) back = true;
      this.off.delete(s);
      this.on.add(s);
    }
    let left = false;
    for (const s of this.on) {
      if (list.has(s)) continue;
      this.on.delete(s);
      this.off.set(s, this.now());
      left = true;
    }
    while (this.off.size > 500) this.off.delete(this.off.keys().next().value!);
    if (left) {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        this.changed();
      }, GONE_WAIT + 50);
      timer.unref?.();
      this.timers.add(timer);
    }
    if (back) this.changed();
  }
  /** It said something: it's there, whatever the list says. */
  heard(session: string): void {
    this.off.delete(session);
  }
  /** When it went off the list, if it's off it. */
  since(session: string | null): number | undefined {
    return session === null ? undefined : this.off.get(session);
  }
  /** Whether it's been off the list for long enough to be away. */
  away(session: string | null): boolean {
    const at = this.since(session);
    return at !== undefined && this.now() - at >= GONE_WAIT;
  }
  close(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
/** How many of what went live to one audience the GM's computer keeps, to send again to somebody who missed it. */
export const RECENT_MOST = 200;
/** Every event the channel carries. */
export const LIVE_EVENTS = ['view', 'verdict', 'here', 'intent', 'ask', 'want', 'presence', 'open', 'records', 'people', 'referee'] as const;

/** Whether something off the channel is shaped as a frame (what it says is still to be opened and checked). */
export const isLiveFrame = (x: unknown): x is LiveFrame => {
  const f = x as Partial<LiveFrame>;
  return typeof f === 'object' && f !== null && typeof f.d === 'string' && f.d.length <= FRAME_MOST && Number.isSafeInteger(f.e) && typeof f.a === 'string' && f.a.length <= 64 && typeof f.f === 'string' && /^[\w-]{8,64}$/.test(f.f) && Number.isSafeInteger(f.n) && f.n! > 0;
};

/**
 * What's been taken from each sender's session (phase 6): a frame's count must be new, and no older than REPLAY_WINDOW
 * behind the newest taken, so a frame the network delivers after one sent after it is still taken (once), and one
 * heard before is never taken again.
 */
export const REPLAY_WINDOW = 256;
export class Counts {
  private readonly seen = new Map<string, { top: number; taken: Set<number> }>();
  /** Whether a frame counted `n`, from a sender's session (`key`), is one not taken before: if so, it is now. */
  take(key: string, n: number): boolean {
    const s = this.seen.get(key) ?? { top: 0, taken: new Set<number>() };
    if (n <= s.top - REPLAY_WINDOW || s.taken.has(n)) return false;
    s.taken.add(n);
    if (n > s.top) {
      s.top = n;
      for (const x of s.taken) if (x <= n - REPLAY_WINDOW) s.taken.delete(x);
    }
    this.seen.set(key, s);
    if (this.seen.size > 2000) this.seen.delete(this.seen.keys().next().value!);
    return true;
  }
}

/** Whether something would fit live, as JSON (sealing and base64 add about a third, and the signature and count a little). */
export const fitsLive = (data: unknown): boolean => Math.ceil((JSON.stringify(data).length + 120) * 4 / 3) + 64 <= FRAME_MOST;

/** A piece of a frame on the channel: the frame's fields, a part of its sealed bytes, and which part (`c`: the frame's own number, this piece's, how many). */
type Piece = LiveFrame & { c: [number, number, number] };

const isPiece = (p: Record<string, unknown>): p is Piece => {
  const c = p.c;
  return Array.isArray(c) && c.length === 3 && c.every((x) => Number.isSafeInteger(x) && x >= 0) && c[2] >= 2 && c[2] <= CAPS.pieces && c[1] < c[2] && typeof p.d === 'string' && p.d.length <= CAPS.piece && typeof p.f === 'string' && /^[\w-]{8,64}$/.test(p.f) && Number.isSafeInteger(p.e) && Number.isSafeInteger(p.n) && typeof p.a === 'string' && p.a.length <= 64;
};

/**
 * A table's channel that sends a frame bigger than one message in pieces and puts pieces together again (Libretto's
 * frames, live.ts there). What isn't a piece passes as it is. Pieces are held only so long, so many from a sender at
 * once (by their session, `f`), and so many in a while: more are dropped (the whole frame then never comes, as if
 * the channel lost it: what's numbered is asked for again, an intent sent again).
 */
export function framed(channel: TableChannel, now: () => number = Date.now): TableChannel {
  const held = new Map<string, { from: string; at: number; event: string; first: Piece; got: (string | null)[] }>();
  const times = new Map<string, number[]>();
  const allowed = (from: string) => {
    const t = now();
    const list = (times.get(from) ?? []).filter((x) => t - x < CAPS.window);
    if (list.length >= CAPS.inWindow) return false;
    list.push(t);
    times.set(from, list);
    if (times.size > 500) for (const [k, v] of times) if (!v.some((x) => t - x < CAPS.window)) times.delete(k);
    return true;
  };
  const take = (event: string, p: Piece): ChannelEvent | null => {
    const t = now();
    for (const [k, h] of held) if (t - h.at > CAPS.pieceWait) held.delete(k);
    if (!allowed(p.f)) return null;
    const [id, i, n] = p.c;
    const name = `${event} ${p.f} ${id}`;
    let h = held.get(name);
    if (!h) {
      if (held.size >= CAPS.unfinishedAll || [...held.values()].filter((x) => x.from === p.f).length >= CAPS.unfinished) return null;
      h = { from: p.f, at: t, event, first: p, got: Array.from({ length: n }, () => null) };
      held.set(name, h);
    }
    // (Every piece says the same of its frame; a second copy of a piece isn't taken.)
    if (h.got.length !== n || h.got[i] !== null || p.e !== h.first.e || p.a !== h.first.a || p.n !== h.first.n) return null;
    h.got[i] = p.d;
    if (h.got.some((x) => x === null)) return null;
    held.delete(name);
    const { c: _c, ...frame } = h.first;
    return { event, payload: { ...frame, d: h.got.join('') } };
  };
  return {
    join(heard, status) {
      channel.join((m) => {
        if (m.payload.c === undefined) return heard(m);
        // (Said to be a piece, but not shaped as one: dropped, never passed on as if it were whole.)
        if (!isPiece(m.payload)) return;
        const whole = take(m.event, m.payload);
        if (whole) heard(whole);
      }, status);
    },
    async send(event, payload, key, to) {
      const d = payload.d;
      if (typeof d !== 'string' || d.length <= CAPS.piece) return channel.send(event, payload, key, to);
      const n = Math.ceil(d.length / CAPS.piece);
      if (n > CAPS.pieces) return;
      const id = randomInt(2 ** 31);
      for (let i = 0; i < n; i++) await channel.send(event, { ...payload, d: d.slice(i * CAPS.piece, (i + 1) * CAPS.piece), c: [id, i, n] }, undefined, to);
    },
    leave: () => channel.leave(),
  };
}
