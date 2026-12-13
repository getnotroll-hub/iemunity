import React, { useMemo, useState } from 'react'
import { compareEq, describeSync } from '../eqCompare'

// Banding dua keadaan EQ: A (preset/profil/EQ dari peranti) vs B (EQ semasa). Graf kecil SVG + jadual penapis sebelah-menyebelah.
const W = 320
const H = 120
const PAD = { l: 28, r: 6, t: 8, b: 16 }
const X = (f) => PAD.l + ((Math.log10(f) - Math.log10(20)) / (Math.log10(20000) - Math.log10(20))) * (W - PAD.l - PAD.r)

function MiniChart({ cmp }) {
  const all = [...cmp.aDb, ...cmp.bDb]
  const max = Math.max(3, Math.ceil(Math.max(...all)))
  const min = Math.min(-3, Math.floor(Math.min(...all)))
  const Y = (v) => PAD.t + ((max - v) / (max - min)) * (H - PAD.t - PAD.b)
  const path = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${X(cmp.grid[i]).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')
  const ticks = [100, 1000, 10000]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="eq-compare-chart" role="img" aria-label="EQ response of A and B in dB over frequency">
      <line x1={PAD.l} x2={W - PAD.r} y1={Y(0)} y2={Y(0)} stroke="currentColor" strokeOpacity="0.3" />
      {ticks.map((f) => (
        <g key={f}>
          <line x1={X(f)} x2={X(f)} y1={PAD.t} y2={H - PAD.b} stroke="currentColor" strokeOpacity="0.12" />
          <text x={X(f)} y={H - 4} fontSize="9" textAnchor="middle" fill="currentColor" fillOpacity="0.6">{f >= 1000 ? `${f / 1000}k` : f}</text>
        </g>
      ))}
      <text x={PAD.l - 3} y={Y(max) + 8} fontSize="9" textAnchor="end" fill="currentColor" fillOpacity="0.6">{max}</text>
      <text x={PAD.l - 3} y={Y(min)} fontSize="9" textAnchor="end" fill="currentColor" fillOpacity="0.6">{min}</text>
      <path d={path(cmp.aDb)} fill="none" stroke="#ffb74d" strokeWidth="1.8" />
      <path d={path(cmp.bDb)} fill="none" stroke="#4fc3f7" strokeWidth="1.8" strokeDasharray="5 3" />
    </svg>
  )
}

const fmt = (f) => (f ? `${f.type} ${Math.round(f.freq)} Hz ${['LP', 'HP', 'NO'].includes(f.type) ? '' : `${f.gain > 0 ? '+' : ''}${(+f.gain).toFixed(1)} dB `}Q ${(+f.q).toFixed(2)}${f.ch ? ` · ${f.ch}` : ''}` : '—')

// sources = [{ id, label, filters, preamp }] — pilihan untuk A. current = { filters, preamp } = B.
export default function EqCompare({ sources, current }) {
  const [id, setId] = useState('')
  const src = sources.find((s) => s.id === id) || null
  const cmp = useMemo(() => (src ? compareEq({ filters: src.filters, preamp: src.preamp }, current) : null), [src, current])
  return (
    <div className="eq-compare">
      <div className="row">
        <label className="tb-inline">A
          <select value={id} onChange={(e) => setId(e.target.value)} aria-label="EQ to compare against">
            <option value="">— choose a preset, profile or device EQ —</option>
            {sources.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <span className="hint" style={{ margin: 0 }}>vs B = your current EQ</span>
      </div>
      {!sources.length && <p className="hint">Save an EQ preset, create a profile, or pull from your dongle — then compare it with what you are editing now.</p>}
      {cmp && (
        <>
          <MiniChart cmp={cmp} />
          <p className="hint"><span style={{ color: '#ffb74d' }}>━ A</span> · <span style={{ color: '#4fc3f7' }}>╌ B (current)</span> · pre-amp included</p>
          <p className="hint" role="status">
            {cmp.sameResponse ? 'Same overall response.' : `Largest difference ${Math.abs(cmp.maxDiff).toFixed(1)} dB (RMS ${cmp.rmsDiff.toFixed(1)} dB).`}
            {' '}Pre-amp: A {(src.preamp || 0).toFixed(1)} dB · B {(current.preamp || 0).toFixed(1)} dB.
          </p>
          <table className="manage compare">
            <thead><tr><th scope="col">#</th><th scope="col">A</th><th scope="col">B (current)</th></tr></thead>
            <tbody>
              {cmp.rows.map((r) => (
                <tr key={r.i} className={r.same ? '' : 'eqsel'}>
                  <td>{r.i + 1}</td><td>{fmt(r.a)}</td><td>{fmt(r.b)}</td>
                </tr>
              ))}
              {!cmp.rows.length && <tr><td colSpan={3}>Both EQs are empty.</td></tr>}
            </tbody>
          </table>
          <p className="hint">{describeSync(cmp)}</p>
        </>
      )}
    </div>
  )
}
