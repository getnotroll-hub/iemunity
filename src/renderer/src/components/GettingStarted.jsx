import React from 'react'

// Panduan kali pertama: tiga langkah, boleh ditutup. Langkah ditanda siap daripada keadaan app, bukan klik.
export function guideSteps(curves, filters) {
  return [
    { id: 'db', title: 'Pick your IEM', action: 'Browse database', done: curves.length > 0 },
    { id: 'eq', title: 'Make an EQ with AutoEQ', action: 'Open EQ', done: filters.some((f) => f.enabled !== false) },
    { id: 'tools', title: 'Use it: Equalizer APO, dongle or export', action: 'Open Tools', done: false }
  ]
}

export default function GettingStarted({ curves, filters, onGo, onClose }) {
  return (
    <div className="guide" role="region" aria-label="Getting started">
      <ol>
        {guideSteps(curves, filters).map((s, i) => (
          <li key={s.id} className={s.done ? 'done' : ''}>
            <span className="guide-n" aria-hidden="true">{s.done ? '✓' : i + 1}</span>
            <span>{s.title}</span>
            <button className="mini-btn" onClick={() => onGo(s.id)}>{s.action}</button>
          </li>
        ))}
      </ol>
      <button className="guide-close" onClick={onClose} aria-label="Close the guide" title="Close the guide">×</button>
    </div>
  )
}
