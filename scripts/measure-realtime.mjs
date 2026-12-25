#!/usr/bin/env node
/**
 * measure-realtime.mjs — what the suite's Supabase project's Realtime allows, measured, so the shared table's caps
 * (apps/desktop/src/main/table/cloud/live.ts CAPS: piece, perSecond, burst) can be set from it
 * (docs/shared-table.md, Going live). What it measures is what one computer may send, which on the suite's project is
 * more than its plan allows every app together for long (phase 10: the Free plan, 100 messages a second), so what it
 * suggests for perSecond is kept within the plan too (--plan-rate). Run it after the migration is pushed:
 *
 *   node scripts/measure-realtime.mjs [--rates 5,10,20] [--sizes 16,64] [--seconds 3]
 *
 * It reads the project from apps/desktop/.env.local (MAIN_VITE_SUPABASE_URL, MAIN_VITE_SUPABASE_PUBLISHABLE_KEY; set in
 * the environment, those take their place), never a secret key. It signs in a test account with an emailed code, only
 * to measure: it opens two connections to a private channel only that account may use (`ballad-measure:<its id>`),
 * sends test bytes from one and counts what the other hears, at rising rates and then rising sizes, and signs out.
 * Nothing else is read or written.
 *
 * The measuring is in the exported functions below, which take a small transport instead of Supabase, so they're
 * tested without a network (apps/desktop/src/main/table/cloud/measure.test.ts).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = path.join(ROOT, 'apps', 'desktop', '.env.local');

/**
 * What the project's Supabase plan allows in Realtime messages a second, for every app of the suite together (the
 * Free plan: 100; a paid plan allows more). `--plan-rate` says otherwise.
 */
export const PLAN_RATE = 100;

export const DEFAULT_PLAN = {
  /** Messages a second, each for `seconds`, with `ratePayload` bytes in each. */
  rates: [5, 10, 20, 40, 80, 160],
  seconds: 3,
  ratePayload: 1024,
  /** Message sizes in KB, `sizeCount` of each, `sizeRate` a second. */
  sizes: [16, 64, 128, 256, 512, 1024],
  sizeCount: 3,
  sizeRate: 1,
  /** Waited between steps, so the project's limits reset. */
  pause: 5000,
  /** The longest wait, after the last send of a step, for the listener to hear the rest. */
  settle: 3000,
  /** A step passes with at least this share heard, and no rate errors. */
  delivered: 0.98,
};

/** KEY=VALUE lines (as in .env files): comments, blank lines, `export ` and quotes allowed. */
export function parseEnv(text) {
  const env = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][\w.]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2];
    const quoted = /^(['"])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, '').trim();
    env[m[1]] = value;
  }
  return env;
}

/** Whether a key is a secret one (it would get past Row Level Security): `sb_secret_…`, or a JWT for service_role. */
export function looksSecret(key) {
  const k = String(key ?? '').trim();
  if (/^sb_secret_/i.test(k)) return true;
  const parts = k.split('.');
  if (parts.length !== 3) return false;
  try {
    const claims = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return claims?.role === 'service_role';
  } catch {
    return false;
  }
}

const passes = (step, share) => step.sent > 0 && step.rateErrors === 0 && step.received / step.sent >= share;

/**
 * Runs the plan's steps on the transport, rates first, then sizes; each dimension stops rising after a step with rate
 * errors or less than `plan.delivered` heard.
 *
 * transport: { send(payload) → Promise<'ok'|'rate'|'error'|'timeout'>, onMessage(cb(payload)), ready?() → Promise<void>,
 *              notices?() → number of rate or limit notices from the server since last asked }
 * clock:     { now() → ms, sleep(ms) → Promise<void>, log?(step) }
 */
export async function runBursts(transport, plan = {}, clock = {}) {
  const p = { ...DEFAULT_PLAN, ...plan };
  const now = clock.now ?? (() => Date.now());
  const sleep = clock.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const heard = new Map();
  transport.onMessage((payload) => {
    const id = payload && typeof payload === 'object' ? payload.s : undefined;
    if (typeof id === 'string') heard.set(id, (heard.get(id) ?? 0) + 1);
  });

  const results = [];
  let n = 0;
  const step = async (kind, { rate, bytes, count }) => {
    const id = `${kind}-${++n}-${Math.random().toString(36).slice(2, 8)}`;
    const pad = 'x'.repeat(bytes);
    await transport.ready?.();
    transport.notices?.();
    const started = now();
    const sends = [];
    for (let i = 0; i < count; i++) {
      const due = started + (i * 1000) / rate;
      const wait = due - now();
      if (wait > 0) await sleep(wait);
      sends.push(transport.send({ s: id, i, pad }).catch(() => 'error'));
    }
    const answers = await Promise.all(sends);
    const ok = answers.filter((a) => a === 'ok').length;
    const settleUntil = now() + p.settle;
    while ((heard.get(id) ?? 0) < ok && now() < settleUntil) await sleep(50);
    const notices = transport.notices?.() ?? 0;
    const result = {
      kind,
      rate,
      bytes,
      sent: count,
      ok,
      errors: answers.filter((a) => a === 'error').length,
      timeouts: answers.filter((a) => a === 'timeout').length,
      rateErrors: answers.filter((a) => a === 'rate').length + notices,
      received: heard.get(id) ?? 0,
      ms: now() - started,
    };
    results.push(result);
    clock.log?.(result);
    return result;
  };

  let first = true;
  const pause = async () => {
    if (!first) await sleep(p.pause);
    first = false;
  };
  for (const rate of p.rates) {
    await pause();
    const r = await step('rate', { rate, bytes: p.ratePayload, count: Math.max(1, Math.round(rate * p.seconds)) });
    if (!passes(r, p.delivered)) break;
  }
  for (const kb of p.sizes) {
    await pause();
    const r = await step('size', { rate: p.sizeRate, bytes: kb * 1024, count: p.sizeCount });
    if (!passes(r, p.delivered)) break;
  }
  return results;
}

/**
 * What the results allow: `sustained` (messages a second, the highest rate step passed), `biggest` (bytes, the
 * largest size step passed), and the caps for live.ts: `piece` (bytes: the largest power of two KB at most a third of
 * `biggest`, at most 256 KB), `perSecond` (half of `sustained`: everyone at a table hears each message, and the GM and
 * players share the project's rate; and never more than a fifth of what the project's plan allows all of its apps
 * together, `planRate`: one computer measured alone isn't refused at rates the plan doesn't allow a whole project
 * for long) and `burst` (twice `perSecond`). Null where nothing passed.
 */
export function recommend(results, share = DEFAULT_PLAN.delivered, planRate = PLAN_RATE) {
  const passed = results.filter((r) => passes(r, share));
  const rates = passed.filter((r) => r.kind === 'rate').map((r) => r.rate);
  const sizes = passed.filter((r) => r.kind === 'size').map((r) => r.bytes);
  const sustained = rates.length ? Math.max(...rates) : null;
  const biggest = sizes.length ? Math.max(...sizes) : null;
  let piece = null;
  if (biggest !== null && biggest >= 3 * 1024) {
    piece = 2 ** Math.floor(Math.log2(Math.min(biggest / 3, 256 * 1024) / 1024)) * 1024;
  }
  const perSecond = sustained !== null ? Math.max(1, Math.min(Math.floor(sustained * 0.5), Math.floor(planRate / 5))) : null;
  const burst = perSecond !== null ? 2 * perSecond : null;
  return { sustained, biggest, caps: { piece, perSecond, burst } };
}

const USAGE = `Usage: node scripts/measure-realtime.mjs [--rates 5,10,20] [--sizes 16,64] [--seconds 3]

Measures what the Supabase project's Realtime allows (messages a second, message size), so the shared table's caps
in apps/desktop/src/main/table/cloud/live.ts can be set from it (docs/shared-table.md, Going live).

Reads MAIN_VITE_SUPABASE_URL and MAIN_VITE_SUPABASE_PUBLISHABLE_KEY from apps/desktop/.env.local (the environment's
take their place). Never a secret key. Signs in a test account with an emailed code, only to measure: it sends nothing
but test bytes on a private channel of that account's own, then signs out.

  --rates    messages a second to try, in order (default ${DEFAULT_PLAN.rates.join(',')})
  --sizes    message sizes in KB to try, in order (default ${DEFAULT_PLAN.sizes.join(',')})
  --seconds  how long each rate is held (default ${DEFAULT_PLAN.seconds})
  --plan-rate  messages a second the project's plan allows all its apps together (default ${PLAN_RATE}: the Free plan);
             perSecond is never suggested above a fifth of it
  --help     this`;

function parseArgs(argv) {
  const plan = {};
  let planRate = PLAN_RATE;
  const list = (v, name) => {
    const xs = String(v ?? '').split(',').map((s) => Number(s.trim()));
    if (!xs.length || xs.some((x) => !Number.isFinite(x) || x <= 0)) throw new Error(`${name} takes positive numbers, separated by commas`);
    return xs;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') return { help: true };
    else if (a === '--rates') plan.rates = list(argv[++i], '--rates');
    else if (a === '--sizes') plan.sizes = list(argv[++i], '--sizes');
    else if (a === '--seconds') [plan.seconds] = list(argv[++i], '--seconds');
    else if (a === '--plan-rate') [planRate] = list(argv[++i], '--plan-rate');
    else throw new Error(`Unknown option: ${a}`);
  }
  return { plan, planRate };
}

const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;

async function main() {
  const { help, plan, planRate } = parseArgs(process.argv.slice(2));
  if (help) {
    console.log(USAGE);
    return 0;
  }

  let fileEnv = {};
  try {
    fileEnv = parseEnv(readFileSync(ENV_FILE, 'utf8'));
  } catch {
    // No .env.local: the environment may name the project.
  }
  const pick = (name) => (process.env[name] ?? fileEnv[name] ?? '').trim();
  const url = pick('MAIN_VITE_SUPABASE_URL').replace(/\/+$/, '');
  const key = pick('MAIN_VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!url || !key) throw new Error(`No project: set MAIN_VITE_SUPABASE_URL and MAIN_VITE_SUPABASE_PUBLISHABLE_KEY in ${path.relative(ROOT, ENV_FILE)} (see .env.example).`);
  if (looksSecret(key)) throw new Error('That key is a secret key. Use the publishable key (Project Settings → API); a secret key gets past Row Level Security.');
  const { protocol, hostname } = new URL(url);
  if (!(protocol === 'https:' || (protocol === 'http:' && (hostname === '127.0.0.1' || hostname === 'localhost')))) throw new Error('The project address must be https (or a local Supabase).');

  console.log(`Measuring Realtime on ${hostname}.`);
  console.log('This signs in a test account only to measure: it sends nothing but test bytes, on a private channel of');
  console.log("that account's own, reads nothing else, and signs out at the end.\n");

  const { createClient } = await import('@supabase/supabase-js');
  const readline = await import('node:readline/promises');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
  const sender = createClient(url, key, { auth });
  const channels = [];
  let signedIn = false;
  try {
    const email = (await rl.question('Test account email: ')).trim();
    const sent = await sender.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (sent.error) throw new Error(`Couldn't send the code: ${sent.error.message}`);
    const token = (await rl.question('The code from the email: ')).trim();
    const verified = await sender.auth.verifyOtp({ email, token, type: 'email' });
    if (verified.error || !verified.data.session) throw new Error(`Couldn't sign in: ${verified.error?.message ?? 'no session'}`);
    signedIn = true;
    rl.close();
    const session = verified.data.session;
    const topic = `ballad-measure:${session.user.id}`;
    // The listener is its own connection with the same session (it never refreshes it: the run is minutes long).
    const listener = createClient(url, key, { accessToken: async () => session.access_token });

    let notices = 0;
    const notice = (what) => {
      const text = typeof what === 'string' ? what : JSON.stringify(what ?? '');
      if (/rate|limit|too many/i.test(text)) notices++;
    };
    const open = async (client) => {
      await client.realtime.setAuth();
      const channel = client.channel(topic, { config: { private: true, broadcast: { self: false, ack: true } } });
      channels.push([client, channel]);
      channel.on('system', {}, (m) => notice(m));
      return channel;
    };
    const joined = (channel) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`Couldn't join ${topic} (is migration 0038 pushed, and Realtime's private channels on?)`)), 15_000);
        channel.subscribe((status, err) => {
          if (err) notice(err.message);
          if (status === 'SUBSCRIBED') {
            clearTimeout(t);
            resolve();
          }
        });
      });
    const hear = await open(listener);
    const say = await open(sender);
    const heardCbs = [];
    hear.on('broadcast', { event: 'measure' }, (m) => heardCbs.forEach((cb) => cb(m.payload)));
    await Promise.all([joined(hear), joined(say)]);

    const waitJoined = async () => {
      for (let i = 0; i < 150 && (say.state !== 'joined' || hear.state !== 'joined'); i++) await new Promise((r) => setTimeout(r, 100));
    };
    const transport = {
      ready: waitJoined,
      notices: () => {
        const n = notices;
        notices = 0;
        return n;
      },
      onMessage: (cb) => heardCbs.push(cb),
      send: async (payload) => {
        if (say.state !== 'joined') return 'error'; // not the REST fallback: that isn't what's measured
        const before = notices;
        const r = await say.send({ type: 'broadcast', event: 'measure', payload });
        if (r === 'ok') return 'ok';
        if (r === 'timed out') return 'timeout';
        if (notices > before || /rate|limit/i.test(String(r))) return 'rate';
        return 'error';
      },
    };

    console.log('step       sent   acked  heard  errors  rate  timeouts  time');
    const results = await runBursts(transport, plan, {
      log: (r) => {
        const label = r.kind === 'rate' ? `${r.rate}/s` : kb(r.bytes);
        console.log(`${r.kind.padEnd(5)} ${label.padStart(7)} ${String(r.sent).padStart(5)} ${String(r.ok).padStart(6)} ${String(r.received).padStart(6)} ${String(r.errors).padStart(7)} ${String(r.rateErrors).padStart(5)} ${String(r.timeouts).padStart(9)}  ${(r.ms / 1000).toFixed(1)} s`);
      },
    });
    const { sustained, biggest, caps } = recommend(results, undefined, planRate);

    console.log('');
    console.log(sustained !== null ? `Sustained: ${sustained} messages a second (the highest rate with 98% heard and no rate errors).` : 'Sustained: none of the rates passed (98% heard, no rate errors).');
    console.log(biggest !== null ? `Largest message heard: ${kb(biggest)}.` : 'Largest message heard: none of the sizes passed.');
    if (sustained === null || biggest === null || caps.piece === null) {
      console.log('\nNot enough passed to suggest caps: try smaller --rates or --sizes.');
      return 1;
    }
    const current = 32 * 1024;
    console.log('');
    console.log(
      caps.piece >= current
        ? `piece: the current ${kb(current)} fits (at most a third of the largest heard is ${kb(caps.piece)}${caps.piece > current ? '; it could go up to that' : ''}).`
        : `piece: the current ${kb(current)} is too big for this project; use ${kb(caps.piece)}.`,
    );
    if (sustained * 0.5 > caps.perSecond) console.log(`\nperSecond: the project's plan allows ${planRate} messages a second for all its apps together, so one computer keeps to a fifth of that, whatever it measured alone.`);
    console.log('\nFor CAPS in apps/desktop/src/main/table/cloud/live.ts (coalesce stays as it is; inWindow stays above burst + 5 x perSecond):\n');
    console.log(`  piece: ${caps.piece / 1024} * 1024,`);
    console.log(`  perSecond: ${caps.perSecond},`);
    console.log(`  burst: ${caps.burst},`);
    console.log(
      `\nAnd in docs/shared-table.md, Going live: "Measured ${new Date().toISOString().slice(0, 10)} (scripts/measure-realtime.mjs): ${sustained} messages a second sustained, messages up to ${kb(biggest)}; so piece ${kb(caps.piece)}, perSecond ${caps.perSecond} and burst ${caps.burst}."`,
    );
    return 0;
  } finally {
    rl.close();
    for (const [client, channel] of channels) await client.removeChannel(channel).catch(() => {});
    if (signedIn) await sender.auth.signOut({ scope: 'local' }).catch(() => {});
  }
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (direct) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(`\n${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}
