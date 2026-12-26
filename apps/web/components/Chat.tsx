'use client';
import { useEffect, useRef, useState } from 'react';
import type { ChatMsg } from '../lib/useGame';

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** The conversation itself: messages (plain text) and a box to write in. Used in the lobby and in the table drawer. */
export function ChatBody({ chat, me, send, height = 'h-64', autoFocus = false }: { chat: ChatMsg[]; me: string; send: (t: string) => Promise<boolean>; height?: string; autoFocus?: boolean }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [chat.length]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); const t = text.trim(); if (!t || busy) return;
    setBusy(true); const ok = await send(t); setBusy(false); if (ok) setText('');
  };
  return (
    <div>
      <div className={`${height} overflow-y-auto pr-1 space-y-2`} data-testid="chat-log" aria-live="polite">
        {chat.length === 0 && <p className="text-sm opacity-50 italic">No messages yet. Say hello.</p>}
        {chat.map((m) => (
          <div key={m.id} className={m.playerId === me ? 'text-right' : ''}>
            <div className="text-[11px] uppercase tracking-[.12em]" style={{ color: 'var(--taupe)' }}>{m.playerId === me ? 'You' : m.name} · {time(m.at)}</div>
            <div className="inline-block max-w-[85%] text-left px-3 py-1.5 rounded-md text-[15px] break-words" style={{ background: m.playerId === me ? 'rgba(112,44,53,.55)' : 'rgba(240,229,207,.08)', border: '1px solid rgba(156,139,118,.2)' }}>{m.text}</div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="mt-3 flex gap-2">
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="Write a message…" aria-label="Chat message" autoFocus={autoFocus} data-testid="chat-input" />
        <button className="btn btn-primary" disabled={busy || !text.trim()} data-testid="chat-send">Send</button>
      </form>
    </div>
  );
}

/** Table: a button with an unread badge that opens a drawer. */
export function ChatDrawer({ chat, me, send }: { chat: ChatMsg[]; me: string; send: (t: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const last = chat.length ? chat[chat.length - 1]!.id : 0;
  useEffect(() => { if (open) setSeen(last); }, [open, last]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  const unread = open ? 0 : chat.filter((m) => m.id > seen && m.playerId !== me).length;
  return (
    <>
      <button className="btn btn-ghost relative" onClick={() => setOpen((o) => !o)} data-testid="chat-button" aria-expanded={open}>
        Chat{unread > 0 && <span className="ml-2 inline-grid place-items-center min-w-[20px] h-5 px-1 rounded-full text-[11px]" style={{ background: 'var(--burgundy)', color: 'var(--ivory)' }} data-testid="chat-unread">{unread}</span>}
      </button>
      {open && (
        <div className="fixed z-[55] bottom-3 right-3 left-3 sm:left-auto sm:w-[360px] panel-solid p-4" data-testid="chat-drawer">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xs uppercase tracking-[.18em]" style={{ color: 'var(--taupe)' }}>Table chat</h2>
            <button className="btn btn-ghost" onClick={() => setOpen(false)} aria-label="Close chat">Close</button>
          </div>
          <ChatBody chat={chat} me={me} send={send} height="h-56 sm:h-72" autoFocus />
        </div>
      )}
    </>
  );
}
