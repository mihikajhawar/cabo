import { afterEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { startServer } from '../src/server';
import { WindowCounter } from '../src/limits';

type Srv = Awaited<ReturnType<typeof startServer>>;
let srv: Srv | undefined; let socks: Socket[] = [];
afterEach(async () => { socks.forEach((s) => s.close()); socks = []; await srv?.close(); srv = undefined; });
const sock = (port: number, headers: Record<string, string> = {}) => {
  const s = connect(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true, extraHeaders: headers }); socks.push(s); return s;
};
const ready = (s: Socket) => new Promise<void>((r) => (s.connected ? r() : s.once('connect', () => r())));
const emit = (s: Socket, ev: string, p: unknown) => new Promise<any>((r) => s.emit(ev, p, r));
const create = async (port: number, name = 'A', headers = {}) => { const s = sock(port, headers); await ready(s); return emit(s, 'CREATE_GAME', { displayName: name }); };

describe('WindowCounter', () => {
  it('blocks at the limit and forgets old events', () => {
    let t = 0; const c = new WindowCounter(1000, 2, () => t);
    expect(c.blocked('k')).toBe(false); c.add('k'); c.add('k');
    expect(c.blocked('k')).toBe(true); expect(c.blocked('other')).toBe(false);
    t = 1001; expect(c.blocked('k')).toBe(false); c.sweep(); expect(c.size).toBe(0);
  });
});

describe('public-hosting protections', () => {
  it('caps the number of live games', async () => {
    srv = await startServer({ port: 0, maxGames: 2, createsPerHourPerIp: 99 });
    expect((await create(srv.port)).ok).toBe(true);
    expect((await create(srv.port)).ok).toBe(true);
    expect(await create(srv.port)).toMatchObject({ ok: false, code: 'SERVER_BUSY' });
  });
  it('limits tables created per visitor, but different visitors are independent', async () => {
    srv = await startServer({ port: 0, createsPerHourPerIp: 2 });
    const a = { 'x-forwarded-for': '9.9.9.9' }, b = { 'x-forwarded-for': '8.8.8.8' };
    expect((await create(srv.port, 'A', a)).ok).toBe(true);
    expect((await create(srv.port, 'A', a)).ok).toBe(true);
    expect(await create(srv.port, 'A', a)).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
    expect((await create(srv.port, 'B', b)).ok).toBe(true);
  });
  it('uses the proxy-added (last) address, so a forged first entry does not help', async () => {
    srv = await startServer({ port: 0, createsPerHourPerIp: 1 });
    expect((await create(srv.port, 'A', { 'x-forwarded-for': '1.1.1.1, 7.7.7.7' })).ok).toBe(true);
    expect(await create(srv.port, 'A', { 'x-forwarded-for': '2.2.2.2, 7.7.7.7' })).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });
  it('throttles table-code guessing', async () => {
    srv = await startServer({ port: 0, badJoinsPerMinutePerIp: 3 });
    const s = sock(srv.port); await ready(s);
    for (let i = 0; i < 3; i++) expect(await emit(s, 'JOIN_GAME', { code: 'ZZZZ' + i, displayName: 'x' })).toMatchObject({ code: 'GAME_NOT_FOUND' });
    expect(await emit(s, 'JOIN_GAME', { code: 'ZZZZ9', displayName: 'x' })).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });
  it('limits simultaneous connections per visitor and frees them on disconnect', async () => {
    srv = await startServer({ port: 0, socketsPerIp: 2 });
    const a = sock(srv.port), b = sock(srv.port), c = sock(srv.port);
    await ready(a); await ready(b);
    await new Promise<void>((r) => c.once('disconnect', () => r()));
    expect(c.connected).toBe(false);
    a.close(); await new Promise((r) => setTimeout(r, 80));
    const d = sock(srv.port); await ready(d); expect(d.connected).toBe(true);
  });
});
