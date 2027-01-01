/**
 * wire.ts — the cloud in memory (fakeServer.ts) over HTTP, for the
 * end-to-end tests: two copies of Ballad on one computer, a GM's and a
 * player's, talk through a small server the test starts (serveFakeCloud),
 * speaking only what the table needs: its calls (POST /call: its files, and each
 * person's own records and files, phase 5, too), and its
 * channel (GET /listen, as server-sent events, on the topics it names; POST
 * /say, on the topic it names). A copy of Ballad
 * uses it only when it isn't a release build and BALLAD_TABLE_SERVER names
 * it (main/table/online.ts); nothing on it is real, and nothing leaves the
 * computer.
 *
 * Bytes go as {"$b": base64}.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fromBase64, toBase64 } from '../../../shared/cloud/seal';
import type { FakeTableCloud } from './fakeServer';
import { RateLimited } from './live';
import { CloudError, type ChannelEvent, type TableChannel, type TableServer } from './server';

const out = (v: unknown): unknown => (v instanceof Uint8Array ? { $b: toBase64(v) } : Array.isArray(v) ? v.map(out) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)])) : v);
const back = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(back);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.$b === 'string' && Object.keys(o).length === 1) return fromBase64(o.$b);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, back(x)]));
  }
  return v;
};

const CALLS = ['spaces', 'createSpace', 'deleteSpace', 'keys', 'members', 'createInvite', 'deleteInvite', 'invites', 'peekInvite', 'acceptInvite', 'sayHello', 'admit', 'removeMember', 'setCoGmRemoves', 'rotateKey', 'putRecords', 'pullRecords', 'referee', 'takeTable', 'setCoGm', 'time', 'putFile', 'getFile', 'deleteFiles', 'deletesFiles', 'files', 'room', 'pushOwn', 'pullOwn', 'putOwnFile', 'getOwnFile', 'deleteOwnFiles', 'trashOwnFiles', 'ownFileRestored', 'trashedFile', 'ownFiles', 'storage', 'trash', 'keepPreview', 'setKeep', 'emptyTrash', 'askRestore', 'cancelRestore', 'takeRestores', 'leaveRestores', 'projects', 'createProject', 'setProjectCard', 'deleteProject', 'projectRooms', 'pullProject', 'pushProject', 'putProjectFile', 'getProjectFile', 'projectFiles', 'trashProjectFiles', 'deleteProjectFiles', 'tidyProject'] as const;

/** Serves a cloud in memory on 127.0.0.1 (a free port): its address, and how to stop it. */
export function serveFakeCloud(cloud: FakeTableCloud): Promise<{ url: string; close: () => Promise<void> }> {
  const open = new Set<http.ServerResponse>();
  // (As Realtime does: a copy of Ballad that's gone is gone from the list, however it went.)
  cloud.rolls = true;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const user = url.searchParams.get('user') ?? '';
    if (req.method === 'GET' && url.pathname === '/listen') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(': listening\n\n');
      // (Each copy of Ballad's channel is a connection of its own: what it says reaches the same person's other computer, never itself.)
      const hears = (url.searchParams.get('hears') ?? '').split(',');
      const channel = cloud.channelAs(user, url.searchParams.get('space') ?? '', url.searchParams.get('conn') || `${user} http`, { mine: hears.includes('mine'), gm: hears.includes('gm'), as: url.searchParams.get('as') || undefined });
      channel.join((m) => res.write(`data: ${JSON.stringify(m)}\n\n`), (live) => res.write(`data: ${JSON.stringify({ event: '$status', payload: { live } })}\n\n`));
      open.add(res);
      req.on('close', () => {
        channel.leave();
        open.delete(res);
      });
      return;
    }
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      void (async () => {
        try {
          const said = JSON.parse(body || '{}') as { call?: string; args?: unknown[]; space?: string; event?: string; payload?: Record<string, unknown>; to?: string };
          if (url.pathname === '/say') {
            // (What's said goes to the others on the channel, as the cloud's channel would pass it.)
            const ch = cloud.channelAs(user, said.space ?? '', `say ${url.searchParams.get('conn') || `${user} http`}`);
            const limited = await ch.send(said.event ?? '', said.payload ?? {}, undefined, typeof said.to === 'string' ? said.to : undefined).then(
              () => false,
              (e: unknown) => e instanceof RateLimited,
            );
            ch.leave();
            res.writeHead(200, { 'content-type': 'application/json' }).end(limited ? '{"ok":false,"why":"rate"}' : '{"ok":true}');
            return;
          }
          if (url.pathname !== '/call' || !CALLS.includes(said.call as (typeof CALLS)[number])) throw new CloudError('other', 'No such call');
          const fn = cloud.as(user)[said.call as (typeof CALLS)[number]] as (...a: unknown[]) => Promise<unknown>;
          const value = await fn(...(back(said.args ?? []) as unknown[]));
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, value: out(value ?? null) }));
        } catch (e) {
          const why = e instanceof CloudError ? e.why : 'other';
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, why, message: String((e as Error).message ?? e) }));
        }
      })();
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () =>
          new Promise<void>((done) => {
            for (const res of open) res.end();
            server.close(() => done());
          }),
      }),
    ),
  );
}

/** The table's server, as one person reaches a cloud served by serveFakeCloud. */
export function httpTableServer(base: string, me: string): TableServer {
  const ask = async (call: string, args: unknown[]): Promise<unknown> => {
    let res: Response;
    try {
      res = await fetch(`${base}/call?user=${encodeURIComponent(me)}`, { method: 'POST', body: JSON.stringify({ call, args: out(args) }) });
    } catch (e) {
      throw new CloudError('offline', String(e));
    }
    const said = (await res.json()) as { ok: boolean; value?: unknown; why?: string; message?: string };
    if (!said.ok) throw new CloudError((said.why ?? 'other') as never, said.message ?? 'failed');
    return back(said.value);
  };
  const server = Object.fromEntries(CALLS.map((c) => [c, (...args: unknown[]) => ask(c, args)])) as unknown as TableServer;
  return {
    ...server,
    me,
    channel: (space, hears = {}) => {
      let stop: AbortController | null = null;
      const conn = encodeURIComponent(`${me} ${Math.random().toString(36).slice(2)}`);
      const channel: TableChannel = {
        join(heard, status) {
          stop = new AbortController();
          const signal = stop.signal;
          void (async () => {
            try {
              const res = await fetch(`${base}/listen?user=${encodeURIComponent(me)}&space=${encodeURIComponent(space)}&conn=${conn}&hears=${[hears.mine ? 'mine' : '', hears.gm ? 'gm' : ''].filter(Boolean).join(',')}${hears.as ? `&as=${encodeURIComponent(hears.as)}` : ''}`, { signal });
              const reader = res.body!.getReader();
              const text = new TextDecoder();
              let buffer = '';
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += text.decode(value, { stream: true });
                let at: number;
                while ((at = buffer.indexOf('\n\n')) >= 0) {
                  const chunk = buffer.slice(0, at);
                  buffer = buffer.slice(at + 2);
                  if (!chunk.startsWith('data: ')) continue;
                  const m = JSON.parse(chunk.slice(6)) as ChannelEvent;
                  if (m.event === '$status') status?.(Boolean(m.payload.live));
                  else heard(m);
                }
              }
            } catch {
              // (Left, or the server stopped.)
            }
            status?.(false);
          })();
        },
        async send(event, payload, _key, to) {
          const said = await fetch(`${base}/say?user=${encodeURIComponent(me)}&conn=${conn}`, { method: 'POST', body: JSON.stringify({ space, event, payload, ...(to ? { to } : {}) }) })
            .then((r) => r.json() as Promise<{ ok?: boolean; why?: string }>)
            .catch(() => null);
          if (said && !said.ok && said.why === 'rate') throw new RateLimited();
        },
        leave() {
          stop?.abort();
          stop = null;
        },
      };
      return channel;
    },
  };
}
