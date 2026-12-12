import React, { useState, useMemo, useRef, useEffect } from 'react'
import { biquadCoeffs, biquadDb, binomialTwoSided, harmanPprOverEar, rigClassOfRig, rigClassOfTarget } from './dsp'
import { calcPreferenceScore } from './Stats'
import { warn } from './log'
import { safeSetItem } from './storage'
export { binomialTwoSided }

function rmsDist(a, b, from = 40, to = 10000) {
  if (!a?.length || !b?.length) return Infinity
  const interp = (pts, f) => {
    if (f <= pts[0][0]) return pts[0][1]
    if (f >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]
    let lo = 0, hi = pts.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (pts[mid][0] < f) lo = mid; else hi = mid
    }
    const [f0, v0] = pts[lo], [f1, v1] = pts[hi]
    if (f1 === f0) return v0 // titik frekuensi berulang → 0/0 = NaN meracun semua jarak & isihan
    return v0 + (v1 - v0) * ((Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0)))
  }
  // align 1kHz
  const off = interp(a, 1000) - interp(b, 1000)
  let sum = 0, n = 0
  for (const [f, v] of a) {
    if (f < from || f > to) continue
    const d = (v - off) - interp(b, f)
    sum += d * d
    n++
  }
  return n ? Math.sqrt(sum / n) : Infinity
}

// ── Find Similar IEMs ──
export function FindSimilar({ curve, models, onLoad }) {
  const [results, setResults] = useState(null)
  const [searching, setSearching] = useState(false)
  const [progress, setProgress] = useState('')
  const [scanSize, setScanSize] = useState(300)
  const cancelRef = useRef(false)

  const find = async () => {
    if (!curve || !window.api) return
    setSearching(true)
    setResults(null)
    cancelRef.current = false
    const pool = models.filter((m) => m.name !== curve.name && (m.rig === curve.rig || curve.rig === 'custom' || curve.rig === 'sim'))
    // Sampel sekata merentasi SELURUH pool — dulu `.slice(0, 400)` hanya mengimbas 400 model pertama (A–D sahaja),
    // jadi "paling serupa" sentiasa berat sebelah ke huruf awal.
    const stride = Math.max(1, pool.length / scanSize)
    const candidates = []
    for (let k = 0; k < scanSize && Math.floor(k * stride) < pool.length; k++) candidates.push(pool[Math.floor(k * stride)])
    const scored = []
    const BATCH = 20
    for (let i = 0; i < candidates.length; i += BATCH) {
      if (cancelRef.current) break
      setProgress(`Scanning ${i}/${candidates.length}…`)
      const batch = candidates.slice(i, i + BATCH)
      const settled = await Promise.allSettled(batch.map((m) => window.api.dbMeasurements(m.name, m.rig, m.source)))
      for (let j = 0; j < settled.length; j++) {
        const res = settled[j]
        if (res.status !== 'fulfilled' || !res.value) continue
        const pts = res.value.AVG || res.value.L || res.value.R
        if (!pts || pts.length < 2) continue
        const dist = rmsDist(curve.points, pts)
        if (Number.isFinite(dist)) scored.push({ model: batch[j], dist })
      }
    }
    scored.sort((a, b) => a.dist - b.dist)
    setResults(scored.slice(0, 8))
    setProgress(cancelRef.current ? `Stopped — ${scored.length} scanned` : `${scored.length} scanned of ${pool.length.toLocaleString()} in database`)
    setSearching(false)
  }

  return (
    <div className="findsimilar">
      <div className="row">
        <button className="primary" onClick={find} disabled={searching || !curve} title={curve ? '' : 'Add a curve first'}>
          {searching ? 'Scanning database…' : '🔍 Find similar'}
        </button>
        {searching
          ? <button onClick={() => { cancelRef.current = true }}>Stop</button>
          : (
            <label className="tb-inline" title="Each model is downloaded once and cached; larger scans take longer">
              Scan <select value={scanSize} onChange={(e) => setScanSize(+e.target.value)} style={{ flex: 'none' }}>
                <option value={150}>150 models</option>
                <option value={300}>300 models</option>
                <option value={800}>800 models</option>
                <option value={2000}>2000 models</option>
              </select>
            </label>
          )}
      </div>
      {progress && <p className="hint" role="status">{progress}</p>}
      {results && results.length > 0 && (
        <ul className="quick-list">
          {results.map((r, i) => (
            <li key={`${r.model.name}|||${r.model.rig}|||${i}`}>
              <button className="model-btn" onClick={() => onLoad(r.model)} title="Add to graph">
                <span className="mname">{r.model.name}</span>
                {r.model.source && <span className="src-badge">{r.model.source}</span>}
                <span className="rms">±{r.dist.toFixed(1)} dB</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {results && results.length === 0 && <p className="hint">No similar models found.</p>}
    </div>
  )
}

// ── Susun pangkalan data ikut sasaran ──
// Muat turun (dan cache) ukuran setiap model dalam sampel, kemudian skor terhadap sasaran terpilih. Skor = padanan RMS;
// untuk rig over-ear dipaparkan juga PPR Harman (model over-ear sahaja). Hanya model dengan kelas rig yang sama dengan target.
// Padanan model ↔ senarai pengguna (koleksi/kegemaran): nama + rig + (source jika ada)
// CATATAN: lengkung yang ditambah ke koleksi dari graf membawa source 'crinacle' (nilai lalai addModel) sedangkan entri
// pangkalan data crinacle tiada source — tanpa normalisasi ini model Crinacle dalam koleksi tak pernah dipadan.
const srcKey = (s) => (!s || s === 'crinacle' ? '' : s)
export const sameEntry = (a, b) => a.name === b.name && a.rig === b.rig && srcKey(a.source) === srcKey(b.source)

export function RankByTarget({ models, target, targetName, onLoad, collection = [], favorites = [] }) {
  const [results, setResults] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [progress, setProgress] = useState('')
  const [scanSize, setScanSize] = useState(300)
  const [scope, setScope] = useState('all') // all | collection | favorites
  const [brandQ, setBrandQ] = useState('')
  const [maxPrice, setMaxPrice] = useState('')
  const [topN, setTopN] = useState(10)
  const cancelRef = useRef(false)

  const run = async () => {
    if (!target || !target.points || !window.api) return
    setScanning(true)
    setResults(null)
    cancelRef.current = false
    const cls = rigClassOfTarget(targetName)
    let pool = models.filter((m) => rigClassOfRig(m.rig) === cls)
    // skop "citarasa": hanya model dalam koleksi / kegemaran anda (harga hanya dari koleksi — pangkalan data tiada harga)
    if (scope === 'collection') pool = pool.filter((m) => collection.some((c) => sameEntry(c, m)))
    else if (scope === 'favorites') pool = pool.filter((m) => favorites.some((f) => sameEntry(f, m)))
    const words = brandQ.toLowerCase().split(/\s+/).filter(Boolean)
    if (words.length) pool = pool.filter((m) => words.every((w) => `${m.name} ${m.brand || ''} ${m.source || ''}`.toLowerCase().includes(w)))
    const priceCap = scope === 'collection' && maxPrice !== '' && Number.isFinite(+maxPrice) ? +maxPrice : null
    if (priceCap !== null) {
      pool = pool.filter((m) => {
        const c = collection.find((x) => sameEntry(x, m))
        return c && Number.isFinite(c.price) && c.price <= priceCap
      })
    }
    if (!pool.length) {
      setResults([])
      setProgress('No models match these filters.')
      setScanning(false)
      return
    }
    const stride = Math.max(1, pool.length / scanSize)
    const candidates = []
    for (let k = 0; k < scanSize && Math.floor(k * stride) < pool.length; k++) candidates.push(pool[Math.floor(k * stride)])
    const scored = []
    const BATCH = 20
    for (let i = 0; i < candidates.length; i += BATCH) {
      if (cancelRef.current) break
      setProgress(`Scoring ${i}/${candidates.length}…`)
      const batch = candidates.slice(i, i + BATCH)
      const settled = await Promise.allSettled(batch.map((m) => window.api.dbMeasurements(m.name, m.rig, m.source)))
      settled.forEach((res, j) => {
        if (res.status !== 'fulfilled' || !res.value) return
        const pts = res.value.AVG || res.value.L || res.value.R
        const r = pts && pts.length > 1 ? calcPreferenceScore(pts, target.points) : null
        if (!r) return
        const ppr = cls === 'over-ear' ? harmanPprOverEar(pts, target.points) : null
        scored.push({ model: batch[j], score: r.score, rms: r.rms, ppr: ppr ? Math.round(ppr.score) : null })
      })
    }
    scored.sort((a, b) => b.score - a.score || a.rms - b.rms)
    setResults(scored.slice(0, topN))
    setProgress(cancelRef.current ? `Stopped — ${scored.length} scored` : `${scored.length} scored of ${pool.length.toLocaleString()} ${cls} models`)
    setScanning(false)
  }

  const exportCsv = async () => {
    if (!results || !results.length || !window.api) return
    const esc = (s) => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s))
    const lines = ['rank,model,source,rig,fit_score,rms_db', ...results.map((r, i) => [i + 1, esc(r.model.name), esc(r.model.source || ''), esc(r.model.rig), r.score, r.rms].join(','))]
    const ok = await window.api.saveText(`ranking-${(targetName || 'target').replace(/[^\w-]+/g, '_')}.csv`, lines.join('\n'))
    if (ok) setProgress('Ranking exported')
  }

  return (
    <div className="rankpanel">
      <div className="row">
        <button className="primary" onClick={run} disabled={scanning || !target} title={target ? '' : 'Choose a target in the toolbar first'}>
          {scanning ? 'Scoring…' : '🏆 Rank vs target'}
        </button>
        {scanning
          ? <button onClick={() => { cancelRef.current = true }}>Stop</button>
          : (
            <label className="tb-inline">Sample
              <select value={scanSize} onChange={(e) => setScanSize(+e.target.value)} style={{ flex: 'none' }}>
                {[150, 300, 800, 2000].map((n) => <option key={n} value={n}>{n} models</option>)}
              </select>
            </label>
          )}
      </div>
      <div className="row coll-filters">
        <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Which models to rank" disabled={scanning}>
          <option value="all">Whole database</option>
          <option value="collection">My collection only</option>
          <option value="favorites">Favorites only</option>
        </select>
        <input type="text" placeholder="brand / name / source…" value={brandQ} onChange={(e) => setBrandQ(e.target.value)} aria-label="Filter models by brand, name or source" disabled={scanning} />
        <input type="number" min="0" placeholder="max price" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} aria-label="Maximum price (collection items only)" disabled={scanning || scope !== 'collection'} title={scope === 'collection' ? 'Uses the price you entered in My Collection' : 'The database has no prices — switch to “My collection only” to filter by the prices you entered'} style={{ width: 90 }} />
        <select value={topN} onChange={(e) => setTopN(+e.target.value)} aria-label="How many results" disabled={scanning}>
          {[10, 25, 50].map((n) => <option key={n} value={n}>Top {n}</option>)}
        </select>
      </div>
      <p className="hint">Tip: use the Target adj sliders (bass / treble) in the toolbar to describe your taste, then rank. The database has no prices — add them to items in My Collection.</p>
      {!target && <p className="hint">Pick a target in the toolbar, then rank models measured on the same rig type.</p>}
      {progress && <p className="hint" role="status">{progress}</p>}
      {results && results.length > 0 && <div className="row"><button onClick={exportCsv}>⬇ Export ranking CSV</button></div>}
      {results && results.length > 0 && (
        <ul className="quick-list">
          {results.map((r, i) => (
            <li key={`${r.model.name}|${r.model.rig}|${i}`}>
              <button className="model-btn" onClick={() => onLoad(r.model)} title="Add to graph">
                <span className="rank-n">{i + 1}</span>
                <span className="mname">{r.model.name}</span>
                {r.model.source && <span className="src-badge">{r.model.source}</span>}
                <span className="rms">{r.score}{r.ppr !== null ? ` · PPR ${r.ppr}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ── Blind test ──
// Mod 1 "EQ vs original" (audio dalam app): dua pilihan rawak ke {asal, EQ} — level-match dipaksa dalam EqPanel,
//   keputusan dikira selepas N percubaan dengan ujian binomial (p-value) supaya "ternyata dengar beza" bukan tekaan.
// Mod 2 "Two IEMs": nama disembunyikan di graf/jadual; dengar pada gear sendiri, pilih, reveal.
const randBit = () => {
  const a = new Uint8Array(1)
  crypto.getRandomValues(a)
  return a[0] & 1
}


const loadHistory = () => {
  try { const h = JSON.parse(localStorage.getItem('blindHistory')); return Array.isArray(h) ? h : [] } catch (e) { warn('blindHistory read', e); return [] }
}

export function BlindTest({ curves, blind, setBlind, hasEq, onGoEq, setMaskNames }) {
  const [mode, setMode] = useState('eq')
  const [n, setN] = useState(8)
  const [history, setHistory] = useState(loadHistory)
  // mod IEM
  const [iem, setIem] = useState(null) // { labels:{A,B}, phase:'test'|'reveal', winner }

  const pushHistory = (entry) => {
    const next = [{ date: new Date().toISOString(), ...entry }, ...history].slice(0, 20)
    setHistory(next)
    safeSetItem('blindHistory', JSON.stringify(next))
  }

  // ── EQ vs original ──
  const eqActive = blind && blind.mode === 'eq'
  const startEq = () => setBlind({ mode: 'eq', n, trial: 1, eqOpt: randBit(), side: 0, picks: [], done: false })
  const stopEq = () => setBlind(null)
  const pickEq = (opt) => {
    const chosenEq = opt === blind.eqOpt
    const picks = [...blind.picks, chosenEq]
    if (picks.length >= blind.n) {
      const k = picks.filter(Boolean).length
      const p = binomialTwoSided(k, blind.n)
      pushHistory({ mode: 'eq', n: blind.n, k, p })
      setBlind({ ...blind, picks, done: true })
    } else {
      setBlind({ ...blind, picks, trial: blind.trial + 1, eqOpt: randBit(), side: 0 })
    }
  }

  // ── Two IEMs ──
  const vis = curves.filter((c) => !c.hidden)
  const startIem = () => {
    if (vis.length < 2) return
    const two = [vis[0], vis[1]]
    const sh = randBit() ? [two[1], two[0]] : two
    setIem({ labels: { A: sh[0].name, B: sh[1].name }, phase: 'test' })
    setMaskNames({ [sh[0].name]: 'Curve A', [sh[1].name]: 'Curve B' })
  }
  const pickIem = (pick) => {
    const winner = iem.labels[pick]
    setIem({ ...iem, phase: 'reveal', winner })
    setMaskNames(null)
    pushHistory({ mode: 'iem', winner, a: iem.labels.A, b: iem.labels.B })
  }
  const resetIem = () => { setIem(null); setMaskNames(null) }

  const last = history.slice(0, 5)

  return (
    <div className="blindtest">
      <div className="seg" role="group" aria-label="Blind test mode">
        <button className={mode === 'eq' ? 'on' : ''} aria-pressed={mode === 'eq'} onClick={() => { setMode('eq'); resetIem() }}>EQ vs original</button>
        <button className={mode === 'iem' ? 'on' : ''} aria-pressed={mode === 'iem'} onClick={() => { setMode('iem'); stopEq() }}>Two IEMs</button>
      </div>

      {mode === 'eq' && !eqActive && (
        <div>
          <p className="hint">Hear your EQ against the original without knowing which is which. Levels are matched automatically, so louder won't win by default. Needs at least one enabled filter.</p>
          <div className="row">
            <label className="tb-inline">Trials
              <select value={n} onChange={(e) => setN(+e.target.value)} style={{ flex: 'none' }}>
                {[5, 8, 10, 12, 16].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
            <button className="primary" onClick={startEq} disabled={!hasEq}>🎧 Start blind test</button>
          </div>
          {!hasEq && <p className="hint">Create an EQ first (EQ tab → AutoEQ).</p>}
        </div>
      )}

      {mode === 'eq' && eqActive && !blind.done && (
        <div>
          <p className="blind-progress" role="status">Trial {blind.trial} of {blind.n}</p>
          <p className="hint">Start playback in the EQ tab (Audition → ▶ Play), flip between the options as often as you like, then pick the one you prefer.</p>
          <div className="row">
            <button className="primary" onClick={onGoEq}>Open EQ tab</button>
          </div>
          <div className="row blind-btns" role="group" aria-label="Listening option">
            {[0, 1].map((s) => (
              <button key={s} className={blind.side === s ? 'primary' : ''} aria-pressed={blind.side === s} onClick={() => setBlind({ ...blind, side: s })}>
                {blind.side === s ? '🔊 ' : ''}Option {s + 1}
              </button>
            ))}
          </div>
          <div className="row blind-btns" role="group" aria-label="Choose preferred option">
            <button onClick={() => pickEq(0)}>I prefer 1</button>
            <button onClick={() => pickEq(1)}>I prefer 2</button>
          </div>
          <button className="back" onClick={stopEq}>Abort test</button>
        </div>
      )}

      {mode === 'eq' && eqActive && blind.done && (() => {
        const k = blind.picks.filter(Boolean).length
        const p = binomialTwoSided(k, blind.n)
        return (
          <div className="reveal-box">
            <p>You preferred the <b>EQ</b> in <b>{k}</b> of {blind.n} trials ({Math.round((k / blind.n) * 100)}%).</p>
            <p className="hint">{p < 0.05
              ? `p = ${p.toFixed(3)} — unlikely to be chance. You can reliably hear a difference${k > blind.n / 2 ? ' and prefer the EQ' : ' and prefer the original'}.`
              : `p = ${p.toFixed(3)} — not distinguishable from guessing at this sample size. Try more trials or a stronger EQ.`}</p>
            <div className="row"><button onClick={startEq}>Test again</button><button onClick={stopEq}>Close</button></div>
          </div>
        )
      })()}

      {mode === 'iem' && !iem && (
        <div>
          <p className="hint">Names are hidden on the graph and tables. Listen to each IEM on your own gear (first 2 visible curves), then pick and reveal.</p>
          <div className="row"><button className="primary" onClick={startIem} disabled={vis.length < 2}>🎧 Start blind test</button></div>
          {vis.length < 2 && <p className="hint">Needs 2 visible curves on the graph.</p>}
        </div>
      )}
      {mode === 'iem' && iem && iem.phase === 'test' && (
        <div>
          <p className="hint">Which sounds better to you?</p>
          <div className="row blind-btns">
            <button className="primary" onClick={() => pickIem('A')}>🎧 I like A</button>
            <button className="primary" onClick={() => pickIem('B')}>🎧 I like B</button>
          </div>
          <button className="back" onClick={resetIem}>Abort test</button>
        </div>
      )}
      {mode === 'iem' && iem && iem.phase === 'reveal' && (
        <div className="reveal-box">
          <p>🏆 Winner: <b>{iem.winner}</b></p>
          <p className="hint">A = {iem.labels.A} · B = {iem.labels.B}</p>
          <button onClick={resetIem}>Test again</button>
        </div>
      )}

      {last.length > 0 && (
        <details className="blind-history">
          <summary>Past results ({history.length})</summary>
          <ul className="quick-list">
            {last.map((h, i) => (
              <li key={i} className="hint">
                {new Date(h.date).toLocaleDateString()} · {h.mode === 'eq' ? `EQ preferred ${h.k}/${h.n} (p=${h.p.toFixed(2)})` : `${h.winner} beat ${h.winner === h.a ? h.b : h.a}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

// ── Unit variance compare: 2 unit IEM sama, tengok beza ──
export function UnitVarianceCompare({ curves }) {
  const [groupA, setGroupA] = useState('')

  // group curves by normalized name (buang rig/source suffix)
  const groups = useMemo(() => {
    const map = new Map()
    for (const c of curves) {
      const base = c.name.replace(/\s*\(.*?\)\s*/g, '').trim()
      if (!map.has(base)) map.set(base, [])
      map.get(base).push(c)
    }
    // hanya groups dengan >1 curve (variance mungkin)
    return [...map.entries()].filter(([, list]) => list.length > 1)
  }, [curves])

  if (!groups.length) {
    return <p className="hint">Load 2+ curves of the same IEM (different sources/units) to compare variance.</p>
  }

  const compare = () => {
    if (!groupA) return
    const list = groups.find(([n]) => n === groupA)?.[1] || []
    const [a, b] = list.slice(0, 2)
    if (!a || !b) return
    // align 1kHz & return band analysis
    const interp = (pts, f) => {
      if (f <= pts[0][0]) return pts[0][1]
      if (f >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]
      let lo = 0, hi = pts.length - 1
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] < f) lo = mid; else hi = mid }
      const [f0, v0] = pts[lo], [f1, v1] = pts[hi]
      if (f1 === f0) return v0
      return v0 + (v1 - v0) * ((Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0)))
    }
    const offA = interp(a.points, 1000)
    const offB = interp(b.points, 1000)
    const bands = [
      ['Sub-bass', 20, 60], ['Bass', 60, 250], ['Mids', 400, 1500],
      ['Ear gain', 2000, 4000], ['Treble', 6000, 12000]
    ]
    const result = bands.map(([name, lo, hi]) => {
      const avg = (pts) => {
        let s = 0, n = 0
        for (const [f, v] of pts) { if (f >= lo && f <= hi) { s += v; n++ } }
        return n ? s / n : 0
      }
      const diff = (avg(b.points) - offB) - (avg(a.points) - offA)
      return { name, diff: Math.round(diff * 10) / 10 }
    })
    return { a, b, result }
  }

  const analysis = compare()

  return (
    <div className="unitvar-compare">
      <h3>Unit Variance Compare</h3>
      <p className="hint">Compare 2 measurements of the same IEM (different units or sources).</p>
      <div className="row">
        <select value={groupA} onChange={(e) => setGroupA(e.target.value)}>
          <option value="">Select IEM group…</option>
          {groups.map(([name, list]) => (
            <option key={name} value={name}>{name} ({list.length} samples)</option>
          ))}
        </select>
      </div>
      {analysis && (
        <table className="manage compare" style={{ marginTop: 8 }}>
          <thead>
            <tr><th>Band</th><th>Δ (A−B)</th></tr>
          </thead>
          <tbody>
            {analysis.result.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                <td className={Math.abs(r.diff) > 2 ? 'neg' : Math.abs(r.diff) > 1 ? 'warn-text' : 'pos'}>
                  {r.diff > 0 ? '+' : ''}{r.diff} dB
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// Unit variance note
export function UnitVarianceNote({ enabled }) {
  if (!enabled) return null
  return (
    <p className="hint">
      Shaded ±2dB band shows typical unit-to-unit variance — your unit may differ by this much.
    </p>
  )
}
