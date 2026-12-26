import { createServer, type Server as HttpServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { Server, type Socket } from 'socket.io';
import { defaultEnv, type Env } from '@cabo/game-engine';
import { GameManager, realTimers, type Timers } from './manager';
import { NullStore, type Store } from './store';
import { WindowCounter } from './limits';
import { cleanChat, cleanName, isActionId, parseAction } from './validate';

/** Private-network IPv4 addresses of this computer, so friends on the same Wi-Fi know where to connect. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) {
    if (i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)) out.push(i.address);
  }
  return out;
}

export interface Options { port?: number; env?: Env; timers?: Timers; corsOrigin?: string; maxActionsPerSecond?: number; store?: Store;
  /** Public-hosting protections. Defaults suit a small free instance. */
  maxGames?: number; createsPerHourPerIp?: number; socketsPerIp?: number; badJoinsPerMinutePerIp?: number; now?: () => number }

/** The visitor's address. Behind a host's proxy the real client is the LAST x-forwarded-for entry (added by the proxy itself). */
export function clientIp(s: Socket): string {
  const x = s.handshake.headers['x-forwarded-for'];
  const last = (Array.isArray(x) ? x.join(',') : x ?? '').split(',').map((v) => v.trim()).filter(Boolean).pop();
  return last ?? s.handshake.address ?? 'unknown';
}

export function startServer(opts: Options = {}) {
  const http: HttpServer = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (path === '/health') { res.writeHead(200); res.end('ok'); }
    else if (path === '/info') { res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify({ lan: lanAddresses() })); }
    else if (path === '/history') {
      // Public-by-design: only names, scores and outcomes of finished rounds; never cards or tokens.
      (opts.store ?? new NullStore()).recentRounds(50).then(
        (rows) => { res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': opts.corsOrigin ?? process.env.CORS_ORIGIN ?? '*' }); res.end(JSON.stringify(rows)); },
        () => { res.writeHead(500); res.end(); });
    } else { res.writeHead(404); res.end(); }
  });
  const io = new Server(http, { cors: { origin: opts.corsOrigin ?? process.env.CORS_ORIGIN ?? '*' }, maxHttpBufferSize: 10_000 });
  const manager = new GameManager(opts.env ?? defaultEnv(), opts.timers ?? realTimers, {
    send: (sid, ev, payload) => io.to(sid).emit(ev, payload),
  }, opts.store);
  const limit = opts.maxActionsPerSecond ?? 30;
  const maxGames = opts.maxGames ?? 300;
  const maxSocketsPerIp = opts.socketsPerIp ?? 30;
  const creates = new WindowCounter(3_600_000, opts.createsPerHourPerIp ?? 15, opts.now);
  const badJoins = new WindowCounter(60_000, opts.badJoinsPerMinutePerIp ?? 15, opts.now);
  const socketsByIp = new Map<string, number>();
  const sweeper = setInterval(() => { creates.sweep(); badJoins.sweep(); }, 600_000); sweeper.unref();

  io.on('connection', (socket: Socket) => {
    const ip = clientIp(socket);
    const open = (socketsByIp.get(ip) ?? 0) + 1;
    if (open > maxSocketsPerIp) { socket.disconnect(true); return; } // one visitor cannot hold unlimited connections
    socketsByIp.set(ip, open);
    socket.on('disconnect', () => { const n = (socketsByIp.get(ip) ?? 1) - 1; if (n <= 0) socketsByIp.delete(ip); else socketsByIp.set(ip, n); });
    let sess: { code: string; playerId: string } | null = null;
    let windowStart = Date.now(), count = 0;
    const rateLimited = () => {
      const now = Date.now();
      if (now - windowStart >= 1000) { windowStart = now; count = 0; }
      return ++count > limit;
    };
    // One bad request must never crash the process (and with it every table): log it, answer with an error, carry on.
    const safe = (ev: string, fn: (p: unknown, ack: unknown) => void) => (p: unknown, ack: unknown) => {
      try { fn(p, ack); } catch (e) {
        console.error(`[${ev}]`, e instanceof Error ? e.stack : e);
        if (typeof ack === 'function') (ack as (r: unknown) => void)({ ok: false, code: 'INVALID_PAYLOAD' });
      }
    };
    const bind = (s: { code: string; playerId: string }) => { sess = s; };

    socket.on('CREATE_GAME', safe('CREATE_GAME', (p: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
      if (rateLimited()) return reply({ ok: false, code: 'RATE_LIMITED' });
      const name = cleanName((p as { displayName?: unknown } | null)?.displayName);
      if (!name || sess) return reply({ ok: false, code: 'INVALID_PAYLOAD' });
      if (manager.liveGames >= maxGames) return reply({ ok: false, code: 'SERVER_BUSY' });
      if (creates.blocked(ip)) return reply({ ok: false, code: 'RATE_LIMITED' });
      creates.add(ip);
      const r = manager.create(name, socket.id);
      bind(r); reply({ ok: true, ...r });
    }));
    socket.on('JOIN_GAME', safe('JOIN_GAME', (p: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
      if (rateLimited()) return reply({ ok: false, code: 'RATE_LIMITED' });
      const o = p as { code?: unknown; displayName?: unknown } | null;
      const name = cleanName(o?.displayName);
      if (!name || typeof o?.code !== 'string' || o.code.length > 10 || sess) return reply({ ok: false, code: 'INVALID_PAYLOAD' });
      if (badJoins.blocked(ip)) return reply({ ok: false, code: 'RATE_LIMITED' }); // stops table-code guessing
      const r = manager.join(o.code, name, socket.id);
      if (!r.ok && r.code === 'GAME_NOT_FOUND') badJoins.add(ip);
      if (r.ok) bind(r);
      reply(r);
    }));
    socket.on('RECONNECT', safe('RECONNECT', (p: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
      if (rateLimited()) return reply({ ok: false, code: 'RATE_LIMITED' });
      const token = (p as { token?: unknown } | null)?.token;
      const s = typeof token === 'string' ? manager.reconnect(token, socket.id) : null;
      if (!s) return reply({ ok: false, code: 'UNAUTHENTICATED' });
      bind(s); reply({ ok: true, code: s.code, playerId: s.playerId });
    }));
    socket.on('ACTION', safe('ACTION', (p: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
      if (rateLimited()) return reply({ ok: false, code: 'RATE_LIMITED' });
      if (!sess) return reply({ ok: false, code: 'UNAUTHENTICATED' }); // identity only ever comes from the session
      const o = p as { actionId?: unknown; action?: unknown } | null;
      const action = parseAction(o?.action);
      if (!isActionId(o?.actionId) || !action) return reply({ ok: false, code: 'INVALID_PAYLOAD' });
      reply(manager.act(sess, o.actionId as string, action));
    }));
    socket.on('CHAT', safe('CHAT', (p: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (r: unknown) => void) : () => {};
      if (rateLimited()) return reply({ ok: false, code: 'RATE_LIMITED' });
      if (!sess) return reply({ ok: false, code: 'UNAUTHENTICATED' });
      const text = cleanChat((p as { text?: unknown } | null)?.text);
      if (!text) return reply({ ok: false, code: 'INVALID_PAYLOAD' });
      reply(manager.chat(sess, text));
    }));
    socket.on('disconnect', () => { if (sess) manager.disconnect(sess, socket.id); });
  });

  return new Promise<{ io: Server; manager: GameManager; port: number; close(): Promise<void> }>((resolve) => {
    http.listen(opts.port ?? 0, () => {
      const addr = http.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ io, manager, port, close: () => new Promise((r) => { io.close(() => r()); }) });
    });
  });
}
