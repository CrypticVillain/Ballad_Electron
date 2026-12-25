import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksSecret, parseEnv, recommend, runBursts, type MeasurePayload, type SendResult, type Transport } from '../../../../../../scripts/measure-realtime.mjs';

/** Time that moves only when the measuring sleeps, running what's due on the way (so a run takes no real time). */
function fakeClock() {
  let t = 0;
  const timers: { due: number; fn: () => void }[] = [];
  return {
    now: () => t,
    after: (ms: number, fn: () => void) => timers.push({ due: t + ms, fn }),
    sleep: async (ms: number) => {
      const until = t + ms;
      for (;;) {
        timers.sort((a, b) => a.due - b.due);
        const next = timers[0];
        if (!next || next.due > until) break;
        timers.shift();
        t = next.due;
        next.fn();
      }
      t = until;
    },
  };
}

/** A stand-in for Realtime: `perSecond` messages in any second (more are rate errors), larger than `most` bytes acked but never heard, heard after `latency` ms. */
function standIn(clock: ReturnType<typeof fakeClock>, { perSecond, most, latency = 40 }: { perSecond: number; most: number; latency?: number }): Transport {
  const sentAt: number[] = [];
  const listeners: ((p: unknown) => void)[] = [];
  return {
    onMessage: (cb) => listeners.push(cb),
    send: async (payload: MeasurePayload): Promise<SendResult> => {
      const now = clock.now();
      while (sentAt.length && sentAt[0]! <= now - 1000) sentAt.shift();
      if (sentAt.length >= perSecond) return 'rate';
      sentAt.push(now);
      if (JSON.stringify(payload).length > most) return 'ok';
      clock.after(latency, () => listeners.forEach((cb) => cb(payload)));
      return 'ok';
    },
  };
}

const KB = 1024;

test('the measuring finds the stand-in’s rate and size, and suggests caps from them', async () => {
  const clock = fakeClock();
  const started = Date.now();
  const results = await runBursts(standIn(clock, { perSecond: 50, most: 200 * KB }), {}, clock);
  assert.ok(Date.now() - started < 5000, 'fake time: no real waiting');

  const rates = results.filter((r) => r.kind === 'rate');
  assert.deepEqual(
    rates.map((r) => r.rate),
    [5, 10, 20, 40, 80],
    'stops rising after the first rate that fails',
  );
  assert.equal(rates.at(-1)!.rateErrors > 0, true);
  assert.equal(rates[3]!.received, rates[3]!.sent, 'everything at 40 a second is heard');
  const sizes = results.filter((r) => r.kind === 'size');
  assert.deepEqual(
    sizes.map((r) => r.bytes / KB),
    [16, 64, 128, 256],
    'stops rising after the first size not heard',
  );
  assert.equal(sizes.at(-1)!.received, 0);
  assert.ok(clock.now() >= 8 * 5000, 'waits between steps');

  const { sustained, biggest, caps } = recommend(results);
  assert.equal(sustained, 40);
  assert.equal(biggest, 128 * KB);
  assert.deepEqual(caps, { piece: 32 * KB, perSecond: 20, burst: 40 });
});

test('the rate found is never above what the stand-in allows, whatever its limit', async () => {
  const rates = [3, 5, 8, 10, 15, 20, 30, 40, 60, 80, 120, 160, 240];
  for (const perSecond of [4, 7, 12, 33, 59, 100, 200]) {
    const clock = fakeClock();
    const results = await runBursts(standIn(clock, { perSecond, most: 1024 * KB, latency: 120 }), { rates, sizes: [16] }, clock);
    const { sustained } = recommend(results);
    const best = Math.max(...rates.filter((r) => r <= perSecond));
    assert.equal(sustained, best, `limit ${perSecond}`);
    assert.ok(sustained! <= perSecond);
  }
});

test('a big project: piece at most 256 KB, and the current 64 KB fits a 256 KB limit', async () => {
  let clock = fakeClock();
  const r0 = await runBursts(standIn(clock, { perSecond: 500, most: 3000 * KB }), { rates: [100], sizes: [512, 1024, 2048] }, clock);
  // (On a plan that allows 500 a second: half of what was measured. On the Free plan's 100, a fifth of the plan's.)
  assert.deepEqual(recommend(r0, undefined, 500), { sustained: 100, biggest: 2048 * KB, caps: { piece: 256 * KB, perSecond: 50, burst: 100 } });
  assert.deepEqual(recommend(r0), { sustained: 100, biggest: 2048 * KB, caps: { piece: 256 * KB, perSecond: 20, burst: 40 } });
  clock = fakeClock();
  const r = recommend(await runBursts(standIn(clock, { perSecond: 500, most: 256 * KB + 100 }), { rates: [10], sizes: [64, 256, 512] }, clock));
  assert.equal(r.biggest, 256 * KB);
  assert.equal(r.caps.piece, 64 * KB);
});

test('nothing passing suggests nothing', async () => {
  const clock = fakeClock();
  const r = recommend(await runBursts(standIn(clock, { perSecond: 2, most: 1 * KB }), { rates: [5], sizes: [16] }, clock));
  assert.deepEqual(r, { sustained: null, biggest: null, caps: { piece: null, perSecond: null, burst: null } });
});

test('the project comes from KEY=VALUE lines, and a secret key is told apart', () => {
  assert.deepEqual(
    parseEnv(
      '# the suite\n\nMAIN_VITE_SUPABASE_URL=https://abc.supabase.co\r\nexport MAIN_VITE_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_x"\nOTHER=a # note\nQ=\'#kept\'\nnot a line\n',
    ),
    { MAIN_VITE_SUPABASE_URL: 'https://abc.supabase.co', MAIN_VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', OTHER: 'a', Q: '#kept' },
  );
  const jwt = (claims: object) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  assert.equal(looksSecret('sb_secret_abc'), true);
  assert.equal(looksSecret(jwt({ role: 'service_role' })), true);
  assert.equal(looksSecret(jwt({ role: 'anon' })), false);
  assert.equal(looksSecret('sb_publishable_abc'), false);
  assert.equal(looksSecret(''), false);
  assert.equal(looksSecret('a.b.c'), false);
});
