import React from 'react'
import { applyFiltersToPoints, harmanPprOverEar, inEarPpr, rigClassOfRig, sideOf } from './dsp'

// RMS deviation dari target + score 0-100 (macam squig.link style)
export function calcPreferenceScore(points, targetPoints) {
  if (!points || !targetPoints || points.length < 2 || targetPoints.length < 2) return null
  const interp = (pts, f) => {
    if (f <= pts[0][0]) return pts[0][1]
    if (f >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]
    let lo = 0
    let hi = pts.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (pts[mid][0] < f) lo = mid
      else hi = mid
    }
    const [f0, v0] = pts[lo]
    const [f1, v1] = pts[hi]
    if (f1 === f0) return v0
  const t = (Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0))
    return v0 + t * (v1 - v0)
  }
  // align at 500Hz (mid anchor)
  const offset = interp(points, 500) - interp(targetPoints, 500)
  let sumSq = 0
  let n = 0
  let worst = { f: 0, d: 0 }
  for (const [f, v] of points) {
    if (f < 40 || f > 10000) continue
    const d = v - offset - interp(targetPoints, f)
    sumSq += d * d
    n++
    if (Math.abs(d) > Math.abs(worst.d)) worst = { f, d }
  }
  if (!n) return null
  const rms = Math.sqrt(sumSq / n)
  const score = Math.max(0, Math.min(100, Math.round(100 - rms * 8)))
  return { rms: Math.round(rms * 10) / 10, score, worst }
}

// Amp power calculator
export function ampPower({ impedance, sensitivity, targetSpl }) {
  // sensitivity dB/mW (typical IEM ~105-110, headphone ~95-100)
  const z = Math.max(1, impedance || 16)
  const sens = sensitivity || 105
  const spl = targetSpl || 110
  const mwNeeded = Math.pow(10, (spl - sens) / 10)
  const volts = Math.sqrt((mwNeeded / 1000) * z)
  const dbu = 20 * Math.log10(volts / 0.7746)
  return {
    mw: Math.round(mwNeeded * 100) / 100,
    volts: Math.round(volts * 1000) / 1000,
    dbu: Math.round(dbu * 10) / 10
  }
}

// Titik lengkung selepas EQ-nya sendiri; tanpa penapis aktif, ukuran asal dipulangkan
export function pointsWithEq(c) {
  const active = (c.eqFilters || []).filter((f) => f.enabled !== false)
  return active.length ? applyFiltersToPoints(c.points, active, 48000, sideOf(c)) : c.points
}

// Skor satu lengkung sebelum dan selepas EQ-nya sendiri (null = tiada EQ aktif / PPR tak berkenaan)
export function curveScores(c, targetName, targetPoints) {
  const before = calcPreferenceScore(c.points, targetPoints)
  if (!before) return null
  const withEq = pointsWithEq(c)
  const eqPoints = withEq === c.points ? null : withEq
  // PPR: over-ear ikut model 2013; IEM hanya bila inEarPpr membenarkan (rig 711 + Harman in-ear 2019)
  const over = rigClassOfRig(c.rig) === 'over-ear'
  const rate = (pts) => {
    if (!over) return inEarPpr(pts, c.rig, targetName, targetPoints)
    const r = harmanPprOverEar(pts, targetPoints)
    return r ? Math.round(r.score) : null
  }
  const ppr = rate(c.points)
  return {
    before,
    after: eqPoints ? calcPreferenceScore(eqPoints, targetPoints) : null,
    ppr: ppr === null ? null : { before: ppr, after: eqPoints ? rate(eqPoints) : null, over }
  }
}

export function ScorePanel({ curves, targets, selectedTarget }) {
  const target = targets[selectedTarget]
  if (!target || !curves.length) return null
  const rows = curves.map((c) => ({ c, s: curveScores(c, selectedTarget, target.points) })).filter((r) => r.s)
  const hasEq = rows.some((r) => r.s.after)
  return (
    <div className="scorepanel">
      <h3 title="Fit score: 100 minus 8 per dB of RMS error between 40 Hz and 10 kHz after aligning at 500 Hz. It is a quick match indicator, not the Harman preference rating.">Fit vs {selectedTarget}</h3>
      {hasEq && <p className="hint">Without EQ → with EQ</p>}
      {rows.map(({ c, s }) => {
        const r = s.after || s.before
        const tone = r.score >= 85 ? 'good' : r.score >= 70 ? 'mid' : 'low'
        return (
          <div className="score-row" key={c.id || c.name}>
            <span className="swatch" style={{ background: c.color }} />
            <span className="cname" title={c.name}>{c.name}</span>
            {s.after && <span className="score-before" title="Without EQ">{s.before.score} →</span>}
            <span className={`score ${tone}`} aria-label={s.after ? `Score ${r.score} out of 100 with EQ, ${s.before.score} without` : `Score ${r.score} out of 100`}>{r.score}</span>
            <span className="rms" title={`RMS deviation, worst ±${r.worst.d.toFixed(1)}dB @ ${Math.round(r.worst.f)}Hz`}>±{r.rms} dB</span>
            {s.ppr && (
              <span className="ppr" title={s.ppr.over
                ? 'Harman predicted preference rating (Olive 2013, over-ear model). Meaningful against a Harman over-ear target only.'
                : 'Harman predicted preference rating (in-ear model). A prediction of average listener preference from the measurement, not of yours. Ignores Target adj.'}>
                PPR {s.ppr.after !== null ? `${s.ppr.before} → ${s.ppr.after}` : s.ppr.before}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}

// Band analysis untuk comparison table
export function bandLevels(points) {
  if (!points || points.length < 2) return { subBass: 0, bass: 0, mids: 0, earGain: 0, treble: 0 }
  const interp = (pts, f) => {
    if (f <= pts[0][0]) return pts[0][1]
    if (f >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]
    let lo = 0
    let hi = pts.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (pts[mid][0] < f) lo = mid
      else hi = mid
    }
    const [f0, v0] = pts[lo]
    const [f1, v1] = pts[hi]
    if (f1 === f0) return v0
  const t = (Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0))
    return v0 + t * (v1 - v0)
  }
  const anchor = interp(points, 1000)
  const band = (lo, hi) => {
    let sum = 0
    let n = 0
    for (const [f, v] of points) {
      if (f >= lo && f <= hi) { sum += v; n++ }
    }
    return n ? sum / n - anchor : 0
  }
  return {
    subBass: band(20, 60),
    bass: band(60, 250),
    mids: band(400, 1500),
    earGain: interp(points, 3000) - anchor,
    treble: band(6000, 12000)
  }
}

export function CompareTable({ curves }) {
  if (!curves.length) return null
  return (
    <table className="manage compare">
      <thead>
        <tr><th scope="col">Curve</th><th scope="col" title="20–60 Hz vs 1 kHz">Sub-Bass</th><th scope="col" title="60–250 Hz">Bass</th><th scope="col" title="400–1500 Hz">Mids</th><th scope="col" title="3 kHz vs 1 kHz">Ear Gain</th><th scope="col" title="6–12 kHz">Treble</th></tr>
      </thead>
      <tbody>
        {curves.map((c) => {
          const b = bandLevels(c.points)
          const fmt = (v) => (
            <span className={v > 3 ? 'pos' : v < -3 ? 'neg' : ''}>
              {v > 0 ? '+' : ''}{v.toFixed(1)}
            </span>
          )
          return (
            <tr key={c.id || c.name}>
              <td className="cname" style={{ maxWidth: 180 }} title={c.name}>
                <span className="swatch" style={{ background: c.color }} /> {c.name}
              </td>
              <td>{fmt(b.subBass)}</td>
              <td>{fmt(b.bass)}</td>
              <td>{fmt(b.mids)}</td>
              <td>{fmt(b.earGain)}</td>
              <td>{fmt(b.treble)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// ── Perbezaan vs target mengikut band (heatmap) — bukan hanya satu skor ──
const DEV_BANDS = [[40, 63], [63, 100], [100, 160], [160, 250], [250, 400], [400, 630], [630, 1000], [1000, 1600], [1600, 2500], [2500, 4000], [4000, 6300], [6300, 10000]]
const fmtHz = (f) => (f >= 1000 ? `${+(f / 1000).toFixed(1)}k` : String(f))

function interpPts(pts, f) {
  if (f <= pts[0][0]) return pts[0][1]
  if (f >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]
  let lo = 0
  let hi = pts.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (pts[mid][0] < f) lo = mid
    else hi = mid
  }
  const [f0, v0] = pts[lo]
  const [f1, v1] = pts[hi]
  if (f1 === f0) return v0
  return v0 + ((Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0))) * (v1 - v0)
}

export function deviationByBand(points, targetPoints) {
  if (!points || !targetPoints || points.length < 2 || targetPoints.length < 2) return null
  const offset = interpPts(points, 500) - interpPts(targetPoints, 500) // sama anchor dengan skor
  return DEV_BANDS.map(([lo, hi]) => {
    let sum = 0
    let n = 0
    for (const [f, v] of points) {
      if (f >= lo && f < hi) { sum += v - offset - interpPts(targetPoints, f); n++ }
    }
    return n ? sum / n : null
  })
}

// Ringkasan bahasa biasa: 12 band deviasi → 5 kawasan + frasa. BUKAN rating keutamaan (model in-ear tak dilaksanakan) —
// hanya "di mana dan berapa jauh" lengkung menyimpang dari sasaran, supaya heatmap mudah difahami sepintas lalu.
const REGIONS = [
  { name: 'Bass', from: 0, to: 3, plus: 'extra bass', minus: 'light bass' },
  { name: 'Low-mids', from: 4, to: 5, plus: 'warm / thick lower mids', minus: 'thin lower mids' },
  { name: 'Mids', from: 6, to: 7, plus: 'forward mids', minus: 'recessed mids' },
  { name: 'Presence', from: 8, to: 9, plus: 'forward, possibly shouty upper mids', minus: 'laid-back vocals' },
  { name: 'Treble', from: 10, to: 11, plus: 'bright treble', minus: 'dark / rolled-off treble' }
]
export function describeDeviation(dev) {
  if (!Array.isArray(dev)) return null
  const regions = REGIONS.map((r) => {
    const vals = dev.slice(r.from, r.to + 1).filter((v) => v !== null && Number.isFinite(v))
    return { name: r.name, dev: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, plus: r.plus, minus: r.minus }
  })
  const known = regions.filter((r) => r.dev !== null)
  if (!known.length) return null
  const worst = Math.max(...known.map((r) => Math.abs(r.dev)))
  const label = worst < 1.5 ? 'Very close to target' : worst < 3 ? 'Close to target' : worst < 5 ? 'Noticeably different' : 'Far from target'
  const notes = known.filter((r) => Math.abs(r.dev) >= 2).sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev))
    .map((r) => `${r.name} ${r.dev > 0 ? '+' : '−'}${Math.abs(r.dev).toFixed(1)} dB (${r.dev > 0 ? r.plus : r.minus})`)
  return { label, regions, notes, worst: Math.round(worst * 10) / 10 }
}

export function DeviationPanel({ curves, targetPoints, targetName }) {
  if (!targetPoints || !curves.length) return null
  const rows = curves.map((c) => {
    const points = pointsWithEq(c)
    return { c, dev: deviationByBand(points, targetPoints), eq: points !== c.points }
  }).filter((r) => r.dev)
  if (!rows.length) return null
  return (
    <div className="scorepanel devpanel">
      <h3>Deviation from {targetName} by band</h3>
      {rows.some((r) => r.eq) && <p className="hint">With your EQ applied</p>}
      <div className="dev-grid" role="table" aria-label="Deviation from target by frequency band, in dB">
        <div className="dev-row dev-head" role="row">
          <span className="dev-name" role="columnheader" />
          {DEV_BANDS.map(([lo, hi]) => <span key={lo} role="columnheader" title={`${lo}–${hi} Hz`}>{fmtHz(lo)}</span>)}
        </div>
        {rows.map(({ c, dev }) => (
          <div className="dev-row" role="row" key={c.id || c.name}>
            <span className="dev-name" role="rowheader" title={c.name}><span className="swatch" style={{ background: c.color }} />{c.name}</span>
            {dev.map((d, i) => {
              if (d === null) return <span key={i} className="dev-cell" role="cell">—</span>
              const a = Math.min(1, Math.abs(d) / 6) * 0.8
              const bg = d >= 0 ? `rgba(229,115,115,${a.toFixed(2)})` : `rgba(79,150,247,${a.toFixed(2)})`
              return (
                <span key={i} className="dev-cell" role="cell" style={{ background: bg }}
                  title={`${DEV_BANDS[i][0]}–${DEV_BANDS[i][1]} Hz: ${d > 0 ? 'above' : 'below'} target by ${Math.abs(d).toFixed(1)} dB`}>
                  {d > 0 ? '+' : ''}{d.toFixed(1)}
                </span>
              )
            })}
          </div>
        ))}
      </div>
      <p className="hint"><span className="dev-key dev-hot" /> above target (too much) · <span className="dev-key dev-cold" /> below target (too little) · aligned at 500 Hz, intensity saturates at ±6 dB</p>
      <ul className="dev-summary" aria-label="Plain-language summary per curve">
        {rows.map(({ c, dev }) => {
          const s = describeDeviation(dev)
          if (!s) return null
          return (
            <li key={c.id || c.name}>
              <span className="swatch" style={{ background: c.color }} /> <strong>{c.name}</strong> — {s.label}{s.notes.length ? `: ${s.notes.join('; ')}` : ''}
            </li>
          )
        })}
      </ul>
      <p className="hint">This summary describes <em>where</em> a curve departs from the target. It is not a preference rating.</p>
    </div>
  )
}

// Cadangan tag bunyi automatik dari profil band (relatif 1 kHz)
export function suggestTags(points) {
  const b = bandLevels(points)
  const tags = []
  const lowAvg = (b.subBass + b.bass) / 2
  if (Math.abs(b.subBass) < 2.5 && Math.abs(b.bass) < 2.5 && Math.abs(b.mids) < 2.5 && Math.abs(b.earGain - 6) < 3 && Math.abs(b.treble) < 4) tags.push('Neutral')
  if (lowAvg > 4) tags.push('Bassy')
  else if (lowAvg > 2) tags.push('Warm')
  if (b.treble > 3) tags.push('Bright')
  if (lowAvg > 2.5 && b.treble > 2 && b.mids < 0.5) tags.push('V-shape')
  if (b.earGain > 9 || b.mids > 2.5) tags.push('Vocal-forward')
  if (b.earGain < 3 && b.treble < -2) tags.push('Dark')
  return tags
}

export function AmpCalc({ curves }) {
  const [z, setZ] = React.useState(32)
  const [sens, setSens] = React.useState(105)
  const [spl, setSpl] = React.useState(110)
  const r = ampPower({ impedance: z, sensitivity: sens, targetSpl: spl })
  // common IEM/headphone impedance + sensitivity lookups
  const LOOKUP = {
    'Tangzu Wan\'er': { z: 32, sens: 108 },
    'Tangzu Zetian Wu': { z: 16, sens: 108 },
    'Sennheiser HD 800': { z: 300, sens: 96 },
    'Sennheiser HD 600': { z: 300, sens: 97 },
    'Beyerdynamic DT 770 Pro': { z: 250, sens: 96 },
    'Moondrop Aria': { z: 32, sens: 104 },
    'Moondrop Blessing 2': { z: 22, sens: 117 },
    'Truthear x Crinacle Zero': { z: 23, sens: 112 },
    '7Hz Salnotes Zero': { z: 23, sens: 108 },
    'Simgot EA500': { z: 21, sens: 123 },
    'Moondrop Kato': { z: 32, sens: 123 },
    'Sony WF-1000XM4': { z: 16, sens: 105 },
    'FiiO FH3': { z: 20, sens: 112 }
  }
  const match = curves?.find((c) => {
    const n = c.name.toLowerCase()
    return Object.keys(LOOKUP).some((k) => n.includes(k.toLowerCase()))
  })
  return (
    <div className="ampcalc">
      {match && (
        <button className="model-btn" onClick={() => {
          const lk = Object.keys(LOOKUP).find((k) => match.name.toLowerCase().includes(k.toLowerCase()))
          setZ(LOOKUP[lk].z)
          setSens(LOOKUP[lk].sens)
        }}>
          🔌 Load specs from "{match.name}" ({Object.keys(LOOKUP).find((k) => match.name.toLowerCase().includes(k.toLowerCase()))})
        </button>
      )}
      <div className="row">
        <label>Imp: <input type="number" min="1" value={z} onChange={(e) => setZ(+e.target.value)} style={{ width: 64 }} /> Ω</label>
        <label>Sens: <input type="number" value={sens} onChange={(e) => setSens(+e.target.value)} style={{ width: 64 }} /> dB/mW</label>
        <label>SPL: <input type="number" value={spl} onChange={(e) => setSpl(+e.target.value)} style={{ width: 64 }} /> dB</label>
      </div>
      <p className="hint">Required: <b>{r.mw} mW</b> @ {z}Ω = {r.volts} V ({r.dbu} dBu)</p>
      <p className="hint">Rule of thumb: amp should have ≥{Math.ceil(r.mw * 5)} mW headroom (5×)</p>
    </div>
  )
}
