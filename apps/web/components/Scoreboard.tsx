'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PlayerView } from '@cabo/game-engine';

/** Standings for this table, worked out from the round results every player already receives. Lower points are better. */
export function standings(view: PlayerView) {
  const rows = view.players.map((p) => ({ id: p.playerId, name: p.displayName, left: p.hasLeft, wins: 0, points: 0, played: 0, calls: 0, good: 0, scores: [] as (number | null)[] }));
  const by = new Map(rows.map((r) => [r.id, r]));
  for (const h of view.history) {
    for (const r of rows) {
      const sc = h.scores[r.id];
      if (sc === undefined) { r.scores.push(null); continue; }
      r.scores.push(sc); r.points += sc; r.played++;
    }
    for (const id of h.winnerIds) { const r = by.get(id); if (r) r.wins++; }
    if (h.caboCallerId && h.failureReason !== 'CALLER_LEFT') { const r = by.get(h.caboCallerId); if (r) { r.calls++; if (h.caboSucceeded) r.good++; } }
  }
  rows.sort((a, b) => b.wins - a.wins || (a.played ? a.points / a.played : 99) - (b.played ? b.points / b.played : 99) || a.name.localeCompare(b.name));
  return rows;
}

function Board({ view, onClose }: { view: PlayerView; onClose: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const rows = standings(view); const n = view.history.length; const me = view.you.playerId;
  return (
    <div className="fixed inset-0 z-[65] grid place-items-center px-3" style={{ background: 'rgba(8,7,6,.78)' }} onClick={onClose} data-testid="scoreboard">
      <div className="panel-solid p-5 w-full max-w-2xl max-h-[88vh] overflow-auto text-left" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="display text-2xl">Scoreboard</h2>
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>
        <p className="text-sm opacity-60 mt-1">Table {view.gameCode} · {n} {n === 1 ? 'round' : 'rounds'} played · ranked by rounds won, then lowest average score</p>
        {n === 0 ? <p className="mt-5 opacity-70 italic">No finished rounds yet. The standings appear after the first round.</p> : (
          <div className="overflow-x-auto mt-4">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-[.14em]" style={{ color: 'var(--taupe)' }}>
                <th className="py-2 pr-2">#</th><th className="pr-3">Player</th><th className="pr-3 text-right">Won</th><th className="pr-3 text-right">Points</th><th className="pr-3 text-right">Avg</th><th className="pr-3 text-right">Cabo</th>
                {view.history.map((h) => <th key={h.roundNumber} className="pr-2 text-right">R{h.roundNumber}</th>)}
              </tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id} style={{ borderTop: '1px solid rgba(156,139,118,.18)', opacity: r.left ? 0.5 : 1 }}>
                    <td className="py-2 pr-2 opacity-60">{i + 1}</td>
                    <td className="pr-3 font-medium">{r.name}{r.id === me && <em className="opacity-60 font-normal"> (you)</em>}{r.left && <em className="opacity-60 font-normal"> · left</em>}</td>
                    <td className="pr-3 text-right font-semibold">{r.wins}</td>
                    <td className="pr-3 text-right">{r.points}</td>
                    <td className="pr-3 text-right">{r.played ? (r.points / r.played).toFixed(1) : '–'}</td>
                    <td className="pr-3 text-right" title="successful calls / calls">{r.good}/{r.calls}</td>
                    {r.scores.map((sc, j) => <td key={j} className="pr-2 text-right" style={{ color: view.history[j]!.winnerIds.includes(r.id) ? 'var(--gold)' : undefined }}>{sc === null ? '–' : sc}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs opacity-50 mt-3">Gold scores are round wins. Lower points are better. Cabo shows successful calls out of calls made.</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function ScoreboardButton({ view, className = 'btn btn-ghost', label = 'Scoreboard' }: { view: PlayerView; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (<><button className={className} onClick={() => setOpen(true)} data-testid="scoreboard-button">{label}</button>{open && createPortal(<Board view={view} onClose={() => setOpen(false)} />, document.body)}</>);
}
