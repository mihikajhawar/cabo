import { afterEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { startServer } from '../src/server';
import { cleanChat } from '../src/validate';

type Srv = Awaited<ReturnType<typeof startServer>>;
let srv: Srv | undefined; let socks: Socket[] = [];
afterEach(async () => { socks.forEach((s) => s.close()); socks = []; await srv?.close(); srv = undefined; });
class C {
  s: Socket; msgs: any[] = []; history: any[] | null = null; code = '';
  constructor(port: number) {
    this.s = connect(`http://localhost:${port}`, { transports: ['websocket'], forceNew: true }); socks.push(this.s);
    this.s.on('CHAT_MSG', (m) => this.msgs.push(m)); this.s.on('CHAT_HISTORY', (h) => { this.history = h; });
  }
  ready() { return new Promise<void>((r) => (this.s.connected ? r() : this.s.once('connect', () => r()))); }
  emit(ev: string, p: unknown) { return new Promise<any>((r) => this.s.emit(ev, p, r)); }
  async create(n: string) { await this.ready(); const r = await this.emit('CREATE_GAME', { displayName: n }); this.code = r.code; return r; }
  async join(code: string, n: string) { await this.ready(); return this.emit('JOIN_GAME', { code, displayName: n }); }
  say(text: unknown) { return this.emit('CHAT', { text }); }
}
const settle = () => new Promise((r) => setTimeout(r, 60));

describe('cleanChat', () => {
  it('strips control/direction characters, collapses spaces, caps at 200, rejects empty and non-strings', () => {
    expect(cleanChat('  hi \n\t there\u0000 \u202e ')).toBe('hi there');
    expect(cleanChat('x'.repeat(500))!.length).toBe(200);
    expect(cleanChat('   ')).toBeNull(); expect(cleanChat(42)).toBeNull(); expect(cleanChat('a'.repeat(5000))).toBeNull();
    expect(cleanChat('<b>bold</b>')).toBe('<b>bold</b>'); // kept as plain text; the page never renders it as HTML
  });
});

describe('table chat', () => {
  it('delivers to everyone at the table with the sender name taken from the server', async () => {
    srv = await startServer({ port: 0 });
    const a = new C(srv.port), b = new C(srv.port);
    await a.create('Alice'); await b.join(a.code, 'Bob');
    expect(await a.say('hello table')).toEqual({ ok: true }); await settle();
    for (const c of [a, b]) expect(c.msgs).toMatchObject([{ name: 'Alice', text: 'hello table' }]);
  });
  it('a late joiner or a reconnecting player gets the recent history', async () => {
    srv = await startServer({ port: 0 });
    const a = new C(srv.port), b = new C(srv.port);
    await a.create('Alice'); await a.say('one'); await a.say('two');
    await b.join(a.code, 'Bob'); await settle();
    expect(b.history!.map((m) => m.text)).toEqual(['one', 'two']);
  });
  it('tables are separate: a message never reaches another table', async () => {
    srv = await startServer({ port: 0 });
    const a = new C(srv.port), x = new C(srv.port);
    await a.create('Alice'); await x.create('Xena');
    await a.say('private to my table'); await settle();
    expect(x.msgs).toHaveLength(0);
  });
  it('rejects empty text, and anyone not in a game', async () => {
    srv = await startServer({ port: 0 });
    const a = new C(srv.port), stranger = new C(srv.port);
    await a.create('Alice'); await stranger.ready();
    expect(await a.say('   ')).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });
    expect(await stranger.say('hi')).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
  });
  it('limits flooding to 5 messages per 10 seconds per player', async () => {
    srv = await startServer({ port: 0 });
    const a = new C(srv.port); await a.create('Alice');
    for (let i = 0; i < 5; i++) expect((await a.say('m' + i)).ok).toBe(true);
    expect(await a.say('too fast')).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });
  it('a player who left can no longer chat', async () => {
    srv = await startServer({ port: 0 });
    const a = new C(srv.port), b = new C(srv.port);
    await a.create('Alice'); const rb = await b.join(a.code, 'Bob');
    await b.emit('ACTION', { actionId: 'leave-action-1', action: { type: 'LEAVE_GAME' } });
    expect(rb.ok).toBe(true);
    expect(await b.say('still here?')).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
  });
});
