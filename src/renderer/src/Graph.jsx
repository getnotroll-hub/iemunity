import React, { useMemo, useRef, useState, useCallback, useEffect } from 'react'

const W = 1300
const H = 700
const M = { top: 24, right: 50, bottom: 52, left: 74 }
const PW = W - M.left - M.right
const PH = H - M.top - M.bottom
const LOG_MIN = Math.log10(20)
const LOG_MAX = Math.log10(20000)

// Warna SVG dikira di JS (bukan CSS var) — PNG export serialize SVG ke imej, jadi nilai mesti konkrit.
const PALETTE = {
  dark: { bg: '#14161a', grid: '#2a2e35', gridMinor: '#1e2126', zero: '#4a4f58', text: '#9aa0aa', band: '#6f7580', bandFill: 'rgba(255,255,255,0.018)', cursor: '#6b717b', tipBg: 'rgba(29,32,38,0.94)', tipBorder: '#3a3e45', tipText: '#cdd2da', nodeStroke: '#14161a', target: '#f5f5f5', diff: '#ffd54f', eq: '#ffd54f', eqDrag: '#ffb74d' },
  light: { bg: '#fafbfc', grid: '#d3d8de', gridMinor: '#e7eaee', zero: '#98a0ab', text: '#4d545e', band: '#7a808a', bandFill: 'rgba(0,0,0,0.03)', cursor: '#8a909a', tipBg: 'rgba(255,255,255,0.95)', tipBorder: '#c5cad1', tipText: '#2a2d33', nodeStroke: '#fafbfc', target: '#2a2d33', diff: '#9a6b00', eq: '#a87400', eqDrag: '#c25e00' }
}

// gelapkan warna pastel untuk latar cerah (kuning/hijau muda hampir tak nampak atas putih)
function shade(hex, amt) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const ch = (v) => Math.round(v * (1 - amt)).toString(16).padStart(2, '0')
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`
}

export function smoothPoints(points, octaves) {
  if (octaves <= 0 || !octaves) return points
  const sorted = [...points].sort((a, b) => a[0] - b[0])
  const halfLife = Math.pow(2, octaves / 2)
  return sorted.map(([f, _], i) => {
    let sum = 0
    let wsum = 0
    for (let j = i; j < sorted.length; j++) {
      const [f2, v2] = sorted[j]
      if (f2 / f > halfLife) break
      const w = Math.exp(-Math.abs(Math.log2(f2 / f)) / octaves)
      sum += v2 * w
      wsum += w
    }
    for (let j = i - 1; j >= 0; j--) {
      const [f2, v2] = sorted[j]
      if (f / f2 > halfLife) break
      const w = Math.exp(-Math.abs(Math.log2(f2 / f)) / octaves)
      sum += v2 * w
      wsum += w
    }
    return [f, sum / wsum]
  })
}

// Anjakan paras sesuatu lengkung. Normalize dimatikan = tiada anjakan (dulu nilai "to" tetap dipakai, sasaran pula tidak)
export function curveOffset(points, { normalize, normFreq, normDb }) {
  return normalize ? (normDb || 0) - interp(points, normFreq) : 0
}

export function tiltPoints(points, tiltDbPerOct) {
  if (!tiltDbPerOct) return points
  return points.map(([f, v]) => [f, v + tiltDbPerOct * Math.log2(f / 1000)])
}

export function adjustPoints(points, { tilt = 0, earGain = 0, bass = 0, treble = 0 }) {
  return points.map(([f, v]) => {
    // tilt: dB per octave dari 1kHz (positif = bright)
    let nv = v + tilt * Math.log2(f / 1000)
    // ear gain: gaussian boost centered at 3kHz
    nv += earGain * Math.exp(-Math.pow((Math.log(f / 3000)) / 0.35, 2))
    // bass: shelf — penuh di sub-bass (≤50Hz), fade ke 0 pada ~400Hz
    if (f <= 50) nv += bass
    else if (f < 400) nv += bass * Math.max(0, 1 - Math.log(f / 50) / Math.log(400 / 50))
    // treble: shelf — 0 pada 6kHz ke bawah, naik ke penuh di 12kHz+
    if (f >= 12000) nv += treble
    else if (f > 4000) nv += treble * (Math.log(f / 4000) / Math.log(3))
    return [f, nv]
  })
}

export function toPath(points, xScale, yScale) {
  return points.map(([f, v], i) => `${i === 0 ? 'M' : 'L'}${xScale(f).toFixed(2)},${yScale(v).toFixed(2)}`).join(' ')
}

function interp(points, f) {
  if (f <= points[0][0]) return points[0][1]
  if (f >= points[points.length - 1][0]) return points[points.length - 1][1]
  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid][0] < f) lo = mid
    else hi = mid
  }
  const [f0, v0] = points[lo]
  const [f1, v1] = points[hi]
  if (f1 === f0) return v0  // elak div-by-zero bila freq duplicate
  const t = (Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0))
  return v0 + t * (v1 - v0)
}

const X_TICKS = [20, 30, 40, 50, 60, 80, 100, 150, 200, 300, 400, 500, 600, 800, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 20000]

const BANDS = [
  { name: 'Sub-Bass', from: 20, to: 60 },
  { name: 'Bass', from: 60, to: 250 },
  { name: 'Low Mids', from: 250, to: 500 },
  { name: 'Mids', from: 500, to: 2000 },
  { name: 'Upper Mids', from: 2000, to: 4000 },
  { name: 'Lower Treble', from: 4000, to: 6000 },
  { name: 'Treble', from: 6000, to: 10000 },
  { name: 'Air', from: 10000, to: 20000 }
]

export default function Graph({ theme = 'dark', curves, target, targetAdj, bounds, xDomain, setXDomain, yDomain, setYDomain, smoothing, normalize, normFreq, normDb, showLabels, inspector, showBands, diff, eqFilters, onEqFilterChange, unitVariance, onContextAction, editPoints, onEditPointChange }) {
  const P = PALETTE[theme === 'light' ? 'light' : 'dark']
  const strokeOf = (c) => (theme === 'light' ? shade(c, 0.28) : c)
  const [ctxMenu, setCtxMenu] = useState(null)
  const [draggingFilter, setDraggingFilter] = useState(null)
  const [panning, setPanning] = useState(false)
  const svgRef = useRef(null)
  const [hover, setHover] = useState(null)
  const dragRef = useRef(null)
  const filterDragRef = useRef(null)
  const editDragRef = useRef(null) // seret titik editor target (menegak sahaja)
  const [draggingEdit, setDraggingEdit] = useState(null)

  // Lengkung editor target: interpolasi log-frekuensi antara titik kawalan + sedikit pelicinan
  const editCurve = useMemo(() => {
    if (!editPoints || editPoints.length < 2) return null
    const dense = []
    for (let i = 0; i <= 160; i++) {
      const f = 20 * Math.pow(1000, i / 160)
      dense.push([f, interp(editPoints, f)])
    }
    return smoothPoints(dense, 0.12)
  }, [editPoints])

  // EQ filter nodes (draggable) — hanya bila ada filters
  const eqNodes = useMemo(() => {
    if (!eqFilters || !eqFilters.length) return []
    return eqFilters
      .map((f, i) => ({ ...f, idx: i }))
      .filter((f) => f.enabled !== false)
  }, [eqFilters])

  const [x0, x1] = xDomain
  const [y0, y1] = yDomain
  const dom = useRef({})
  dom.current = { x0, x1, y0, y1, setXDomain, setYDomain }
  const xScale = useCallback((f) => M.left + ((Math.log10(f) - Math.log10(x0)) / (Math.log10(x1) - Math.log10(x0))) * PW, [x0, x1])
  const yScale = useCallback((v) => M.top + ((y1 - v) / (y1 - y0)) * PH, [y0, y1])

  // Koordinat skrin → unit viewBox melalui matriks CTM sebenar SVG.
  // Dulu: (clientX - rect.left) / rect.width * W — SALAH bila SVG di-letterbox (max-height: 60vh
  // menjadikan kandungan lebih sempit daripada elemen) → kursor/inspector/drag node tersasar sehingga puluhan px.
  const toSvg = (clientX, clientY) => {
    const svg = svgRef.current
    const ctm = svg && svg.getScreenCTM()
    if (!ctm) return null
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const p = pt.matrixTransform(ctm.inverse())
    return { x: p.x, y: p.y }
  }

  const processed = useMemo(() => {
    const list = []
    for (const c of curves) {
      if (c.hidden || !c.points || c.points.length < 2) continue
      let pts = smoothing > 0 ? smoothPoints(c.points, smoothing) : [...c.points]
      // offset dikira pada processed points (smoothed kalau ada) — konsisten dengan target
      const off = curveOffset(pts, { normalize, normFreq, normDb })
      pts = pts.map(([f, v]) => [f, v + off])
      let before = null
      if (c.eqFilters && c.eqFilters.length) {
        before = pts.filter(([f]) => f >= x0 * 0.98 && f <= x1 * 1.02)
        pts = pts.map(([f, v]) => [f, v + (c._eqDbAt ? c._eqDbAt(f) : 0)])
      }
      list.push({ ...c, before, display: pts.filter(([f]) => f >= x0 * 0.98 && f <= x1 * 1.02) })
    }
    if (target && target.points && target.points.length) {
      let tpts = smoothing > 0 ? smoothPoints(target.points, smoothing) : [...target.points]
      if (targetAdj) tpts = adjustPoints(tpts, targetAdj)
      // normalize offset dikira SEBELUM map (elak mutation race)
      const tOffset = normalize ? (normDb || 0) - interp(tpts, normFreq) : 0
      tpts = tpts.map(([f, v]) => [f, v + tOffset])
      list.push({ ...target, name: target.name, display: tpts.filter(([f]) => f >= x0 * 0.98 && f <= x1 * 1.02), isTarget: true })
    }
    return list
  }, [curves, target, targetAdj, smoothing, normalize, normFreq, normDb, x0, x1])

  const xTicks = useMemo(() => X_TICKS.filter((f) => f >= x0 && f <= x1), [x0, x1])
  const yTicks = useMemo(() => {
    // langkah "cantik" (1/2/5/10/20) supaya ≤ ~12 garisan — dulu tetap 5 dB → 21 label bertindih pada ±50 dB
    const span = y1 - y0
    const step = [1, 2, 5, 10, 20, 50].find((s) => span / s <= 12) || 50
    const out = []
    for (let v = Math.ceil(y0 / step) * step; v <= y1 + 1e-9; v += step) out.push(Math.round(v * 100) / 100)
    return out
  }, [y0, y1])

  // wheel zoom — didaftar SEKALI, baca domain terkini melalui ref
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (e) => {
      e.preventDefault()
      const { x0, x1, y0, y1, setXDomain, setYDomain } = dom.current
      const p = toSvg(e.clientX, e.clientY)
      if (!p) return
      const fracX = Math.min(1, Math.max(0, (p.x - M.left) / PW))
      const lf = Math.log10(x0) + fracX * (Math.log10(x1) - Math.log10(x0))
      const factor = e.deltaY > 0 ? 1.2 : 1 / 1.2
      let nx0 = Math.pow(10, lf - (lf - Math.log10(x0)) * factor)
      let nx1 = Math.pow(10, lf + (Math.log10(x1) - lf) * factor)
      nx0 = Math.max(20, nx0)
      nx1 = Math.min(20000, nx1)
      if (nx1 / nx0 < 1.05 || nx1 / nx0 > 1000.5) return
      const fracY = Math.min(1, Math.max(0, (p.y - M.top) / PH))
      const vy = y1 - fracY * (y1 - y0) // titik di bawah kursor (y membesar ke bawah)
      const ny0 = vy - (vy - y0) * factor
      const ny1 = vy + (y1 - vy) * factor
      if (ny1 - ny0 > 2 && ny1 - ny0 < 120) setYDomain([ny0, ny1])
      setXDomain([nx0, nx1])
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  // Esc menutup menu klik-kanan
  useEffect(() => {
    if (!ctxMenu) return
    const onKey = (e) => { if (e.key === 'Escape') setCtxMenu(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ctxMenu])

  const onMouseDown = (e) => {
    if (ctxMenu) {
      // click di luar menu tutup dia
      if (!e.target.closest('.ctx-menu')) setCtxMenu(null)
      return
    }
    if (e.button === 0) {
      const p = toSvg(e.clientX, e.clientY)
      if (p) dragRef.current = { sx: p.x, sy: p.y, x0, x1, y0, y1, started: false }
    }
  }

  const onFilterNodeDown = (e, idx) => {
    e.preventDefault()  // elak browser drag-selection (semua graph jadi highlight biru)
    e.stopPropagation()
    if (e.button !== 0) return
    filterDragRef.current = { idx, moved: false }
    setDraggingFilter(idx)
  }

  const onMouseMove = (e) => {
    if (ctxMenu) return // menu terbuka — biarkan klik
    const p = toSvg(e.clientX, e.clientY)
    if (!p) return
    const px = p.x
    const py = p.y

    // Editor target: titik kawalan diseret menegak (frekuensi tetap)
    if (editDragRef.current !== null) {
      const db = Math.round(Math.min(30, Math.max(-30, y0 + ((M.top + PH - py) / PH) * (y1 - y0))) * 10) / 10
      if (onEditPointChange) onEditPointChange(editDragRef.current, db)
      return
    }

    // EQ filter node drag — freq = X axis, gain = Y axis
    if (filterDragRef.current) {
      const { idx } = filterDragRef.current
      filterDragRef.current.moved = true
      if (px >= M.left && px <= M.left + PW && py >= M.top && py <= M.top + PH) {
        const lf = Math.log10(x0) + ((px - M.left) / PW) * (Math.log10(x1) - Math.log10(x0))
        const freq = Math.round(Math.min(20000, Math.max(20, Math.pow(10, lf))))
        const gain = Math.round(Math.min(24, Math.max(-24, y0 + ((M.top + PH - py) / PH) * (y1 - y0))) * 10) / 10
        if (onEqFilterChange) onEqFilterChange(idx, { freq, gain })
      }
      return
    }

    const d = dragRef.current
    if (d) {
      const dxs = px - d.sx
      const dys = py - d.sy
      if (!d.started && Math.abs(dxs) < 3 && Math.abs(dys) < 3) return
      if (!d.started) { d.started = true; setPanning(true); setHover(null) }
      // pan dalam ruang log, kekal lebar tetingkap bila sampai hujung (dulu "memampat" julat di 20Hz/20kHz)
      const span = Math.log10(d.x1) - Math.log10(d.x0)
      const df = (dxs / PW) * span
      let l0 = Math.log10(d.x0) - df
      let l1 = Math.log10(d.x1) - df
      if (l0 < LOG_MIN) { l0 = LOG_MIN; l1 = Math.min(LOG_MAX, l0 + span) }
      if (l1 > LOG_MAX) { l1 = LOG_MAX; l0 = Math.max(LOG_MIN, l1 - span) }
      const dv = (dys / PH) * (d.y1 - d.y0)
      setXDomain([Math.pow(10, l0), Math.pow(10, l1)])
      setYDomain([d.y0 + dv, d.y1 + dv])
      return
    }
    if (px < M.left || px > M.left + PW || py < M.top || py > M.top + PH) {
      setHover(null)
      return
    }
    const lf = Math.log10(x0) + ((px - M.left) / PW) * (Math.log10(x1) - Math.log10(x0))
    const f = Math.pow(10, lf)
    const readings = processed.map((c) => {
      const db = interp(c.display.length > 1 ? c.display : c.points, f)
      return { name: c.name, color: c.isTarget ? P.target : strokeOf(c.color), db, isTarget: c.isTarget }
    })
    setHover({ px, f, readings })
  }

  const endDrag = () => {
    dragRef.current = null
    filterDragRef.current = null
    editDragRef.current = null
    setDraggingEdit(null)
    setDraggingFilter(null)
    setPanning(false)
  }
  const onMouseUp = endDrag
  const onMouseLeave = () => {
    setHover(null)
    endDrag()
  }

  const onContextMenu = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const svg = svgRef.current
    const p = toSvg(e.clientX, e.clientY)
    if (!svg || !p) return
    const px = p.x
    const py = p.y
    if (px < M.left || px > M.left + PW || py < M.top || py > M.top + PH) return
    const lf = Math.log10(x0) + ((px - M.left) / PW) * (Math.log10(x1) - Math.log10(x0))
    const f = Math.pow(10, lf)
    const db = y0 + ((M.top + PH - py) / PH) * (y1 - y0)
    // clamp supaya menu tak keluar skrin (menu ~210px lebar, ~170px tinggi)
    const rect = svg.getBoundingClientRect()
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width - 215))
    const y = Math.max(0, Math.min(e.clientY - rect.top, rect.height - 175))
    setCtxMenu({ x, y, freq: f, db })
  }

  const ctxAction = (action) => {
    if (!ctxMenu || !onContextAction) return
    onContextAction(action, ctxMenu.freq, ctxMenu.db)
    setCtxMenu(null)
  }

  const dashArray = (style) => {
    switch (style) {
      case 'dashed': return '8 5'
      case 'dotted': return '2 4'
      case 'dashdot': return '10 4 2 4'
      default: return undefined
    }
  }

  const boundsPath = useMemo(() => {
    if (!bounds || !target) return null
    let tpts = smoothPoints(target.points, smoothing || 0)
    // apply target adjustments supaya bounds ikut target yang adjusted
    if (targetAdj) tpts = adjustPoints(tpts, targetAdj)
    // bounds mesti ikut offset normalisasi yang sama dengan garis target (dulu tak — jalur tersasar bila normalize ON)
    const tOffset = normalize ? (normDb || 0) - interp(tpts, normFreq) : 0
    const upper = []
    const lower = []
    for (const [f, v] of tpts) {
      if (f < x0 || f > x1) continue
      const width = bounds(f)
      upper.push([f, v + tOffset + width])
      lower.push([f, v + tOffset - width])
    }
    if (!upper.length) return null
    const up = toPath(upper, xScale, yScale)
    const lowRev = toPath([...lower].reverse(), xScale, yScale)
    return `${up} ${lowRev.replace(/^M/, 'L')} Z`
  }, [bounds, target, smoothing, targetAdj, normalize, normFreq, normDb, x0, x1, xScale, yScale])

  // Label hujung garis: elak bertindih — susun ikut y dan tolak ke bawah minimum 14px
  const labelPos = useMemo(() => {
    const items = []
    processed.forEach((c, i) => {
      const last = c.display[c.display.length - 1]
      if (last) items.push({ i, y: yScale(last[1]) + 4, x: Math.min(xScale(last[0]) + 6, M.left + PW - 10) })
    })
    items.sort((a, b) => a.y - b.y)
    for (let k = 1; k < items.length; k++) {
      if (items[k].y - items[k - 1].y < 14) items[k].y = items[k - 1].y + 14
    }
    const out = {}
    for (const it of items) out[it.i] = { x: it.x, y: Math.min(it.y, M.top + PH - 2) }
    return out
  }, [processed, xScale, yScale])

  const visibleCount = processed.filter((c) => !c.isTarget).length
  const clipId = 'plot-clip'

  return (
    <div style={{ position: 'relative' }}>
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`Frequency response graph, ${visibleCount} curve${visibleCount === 1 ? '' : 's'}${target ? ` and target ${target.name}` : ''}. Scroll to zoom, drag to pan, right-click for options.`}
      style={{ width: '100%', maxWidth: '100%', height: 'auto', maxHeight: 'calc(60vh)', cursor: panning ? 'grabbing' : 'crosshair', display: 'block', background: P.bg, borderRadius: '8px' }}
      onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp} onMouseLeave={onMouseLeave} onContextMenu={onContextMenu}
      onDoubleClick={() => { setXDomain([20, 20000]); setYDomain([-15, 15]) }}
      className="graph-svg">
      <defs>
        <clipPath id={clipId}><rect x={M.left} y={M.top} width={PW} height={PH} /></clipPath>
      </defs>
      {/* band regions & labels */}
      {showBands && BANDS.map((b, i) => {
        const bx0 = xScale(Math.max(b.from, x0))
        const bx1 = xScale(Math.min(b.to, x1))
        if (bx1 <= bx0) return null
        return (
          <g key={b.name}>
            <rect x={bx0} y={M.top} width={bx1 - bx0} height={PH} fill={i % 2 === 0 ? P.bandFill : 'transparent'} />
            <line x1={bx0} y1={M.top} x2={bx0} y2={M.top + PH} stroke={P.gridMinor} strokeWidth={0.6} />
            {bx1 - bx0 > 46 && <text x={(bx0 + bx1) / 2} y={M.top - 7} fill={P.band} fontSize={11} textAnchor="middle">{b.name}</text>}
          </g>
        )
      })}

      {xTicks.map((f) => (
        <g key={f}>
          <line x1={xScale(f)} y1={M.top} x2={xScale(f)} y2={M.top + PH} stroke={P.grid} strokeWidth={f === 1000 ? 1.5 : 0.5} />
          <text x={xScale(f)} y={M.top + PH + 22} fill={P.text} fontSize={14} textAnchor="middle">{f >= 1000 ? `${f / 1000}k` : f}</text>
        </g>
      ))}
      {yTicks.map((v) => (
        <g key={v}>
          <line x1={M.left} y1={yScale(v)} x2={M.left + PW} y2={yScale(v)} stroke={Math.abs(v) < 0.01 ? P.zero : P.gridMinor} strokeWidth={Math.abs(v) < 0.01 ? 1 : 0.6} />
          <text x={M.left - 10} y={yScale(v) + 5} fill={P.text} fontSize={14} textAnchor="end">{Math.round(v)}</text>
        </g>
      ))}
      <text x={M.left + PW / 2} y={H - 10} fill={P.text} fontSize={14} textAnchor="middle">Frequency (Hz)</text>
      <text x={20} y={M.top + PH / 2} fill={P.text} fontSize={14} textAnchor="middle" transform={`rotate(-90 20 ${M.top + PH / 2})`}>Level (dB)</text>

      <g clipPath={`url(#${clipId})`}>
        {boundsPath && <path d={boundsPath} fill="rgba(79,150,247,0.10)" stroke="rgba(79,150,247,0.35)" strokeWidth={1} />}

        {/* lengkung sebelum EQ: tersembunyi di skrin, dipaparkan hanya dalam Kad EQ */}
        {processed.filter((c) => c.before).map((c) => (
          <path key={`pre-${c.name}`} className="pre-eq" data-curve={c.name} display="none" d={toPath(c.before, xScale, yScale)} fill="none"
            stroke={strokeOf(c.color || '#8a8f98')} strokeWidth={2} strokeDasharray="3 4" opacity={0.6} />
        ))}

        {processed.map((c, i) => (
          <path key={c.name + i} d={toPath(c.display, xScale, yScale)} fill="none"
            stroke={c.isTarget ? P.target : strokeOf(c.color || '#8a8f98')} strokeWidth={c.weight || 2.2} strokeDasharray={c.isTarget ? '6 4' : dashArray(c.dash)} strokeLinejoin="round" strokeLinecap="round" opacity={c.isTarget ? 0.85 : 1} />
        ))}

        {/* unit variance band ±2dB */}
        {unitVariance && processed.filter((c) => !c.isTarget && !c.hidden).map((c, i) => {
          const upper = c.display.map(([f, v]) => [f, v + 2])
          const lower = c.display.map(([f, v]) => [f, v - 2]).reverse()
          if (!upper.length) return null
          const d = `${toPath(upper, xScale, yScale)} ${toPath(lower, xScale, yScale).replace(/^M/, 'L')} Z`
          return <path key={`uv${i}`} d={d} fill={strokeOf(c.color) + '22'} stroke="none" />
        })}

        {/* diff curve (A−B) */}
        {diff && diff.length > 0 && (
          <path d={toPath(diff.filter(([f]) => f >= x0 * 0.98 && f <= x1 * 1.02), xScale, yScale)} fill="none" stroke={P.diff} strokeWidth={1.8} strokeDasharray="4 3" strokeLinejoin="round" opacity={0.9} />
        )}
      </g>

      {showLabels && processed.map((c, i) => {
        const pos = labelPos[i]
        if (!pos) return null
        return (
          <text key={`lbl${i}`} x={pos.x} y={pos.y} fill={c.isTarget ? P.target : strokeOf(c.color)} fontSize={13} textAnchor="end" fontWeight="600" style={{ paintOrder: 'stroke', stroke: P.bg, strokeWidth: 3, strokeLinejoin: 'round' }}>
            {c.name.length > 22 ? c.name.slice(0, 22) + '…' : c.name}
          </text>
        )
      })}

      {/* Editor target: lengkung + titik kawalan yang boleh diseret menegak */}
      {editCurve && (
        <g clipPath={`url(#${clipId})`}>
          <path d={toPath(editCurve.filter(([f]) => f >= x0 * 0.98 && f <= x1 * 1.02), xScale, yScale)} fill="none" stroke="#4fc3f7" style={{ stroke: "var(--accent, #4fc3f7)" }} strokeWidth={2.4} strokeDasharray="7 4" strokeLinecap="round" />
        </g>
      )}
      {editPoints && editPoints.map(([f, db], i) => {
        if (f < x0 || f > x1) return null
        const cy = Math.min(M.top + PH, Math.max(M.top, yScale(db)))
        const active = draggingEdit === i
        return (
          <g key={`te${i}`} className="edit-node" style={{ cursor: 'ns-resize' }}
            tabIndex={0} role="slider" aria-label={`Target point at ${Math.round(f)} Hz`} aria-valuemin={-30} aria-valuemax={30} aria-valuenow={db}
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); if (e.button === 0) { editDragRef.current = i; setDraggingEdit(i) } }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 2 : 0.5
              if (e.key === 'ArrowUp') { e.preventDefault(); onEditPointChange && onEditPointChange(i, Math.round((db + step) * 10) / 10) }
              else if (e.key === 'ArrowDown') { e.preventDefault(); onEditPointChange && onEditPointChange(i, Math.round((db - step) * 10) / 10) }
            }}>
            <title>{`${Math.round(f)} Hz · ${db > 0 ? '+' : ''}${(+db).toFixed(1)} dB — drag up/down, or use arrow keys`}</title>
            <rect x={xScale(f) - 6} y={cy - 6} width={12} height={12} rx={3} fill="#4fc3f7" style={{ fill: "var(--accent, #4fc3f7)" }} fillOpacity={active ? 0.95 : 0.75} stroke={P.nodeStroke} strokeWidth={2} />
          </g>
        )
      })}

      {/* EQ filter nodes — draggable (freq=X, gain=Y), double-click delete; fokus papan kekunci: anak panah = laras, Delete = buang */}
      {eqNodes.map((f) => {
        if (f.freq < x0 || f.freq > x1) return null
        const isDragging = draggingFilter === f.idx
        const nx = xScale(f.freq)
        const ny = Math.min(M.top + PH, Math.max(M.top, yScale(Math.min(y1, Math.max(y0, f.gain)))))
        const onNodeKey = (e) => {
          if (!onEqFilterChange) return
          const big = e.shiftKey
          if (e.key === 'ArrowLeft') { e.preventDefault(); onEqFilterChange(f.idx, { freq: Math.max(20, Math.round(f.freq / (big ? 1.2 : 1.04))) }) }
          else if (e.key === 'ArrowRight') { e.preventDefault(); onEqFilterChange(f.idx, { freq: Math.min(20000, Math.round(f.freq * (big ? 1.2 : 1.04))) }) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); onEqFilterChange(f.idx, { gain: Math.min(24, Math.round((f.gain + (big ? 2 : 0.5)) * 10) / 10) }) }
          else if (e.key === 'ArrowDown') { e.preventDefault(); onEqFilterChange(f.idx, { gain: Math.max(-24, Math.round((f.gain - (big ? 2 : 0.5)) * 10) / 10) }) }
          else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onEqFilterChange(f.idx, null) }
        }
        return (
          <g key={`eq${f.idx}`} className="eq-node" tabIndex={0} role="slider" aria-label={`EQ filter ${f.idx + 1}: ${f.type} ${Math.round(f.freq)} Hz`} aria-valuetext={`${(+f.gain).toFixed(1)} dB`} onKeyDown={onNodeKey}
            onMouseDown={(e) => onFilterNodeDown(e, f.idx)} onDoubleClick={(e) => { e.stopPropagation(); onEqFilterChange && onEqFilterChange(f.idx, null) }} style={{ cursor: isDragging ? 'grabbing' : 'grab' }}>
            <title>{`${f.type} ${Math.round(f.freq)} Hz · ${f.gain > 0 ? '+' : ''}${(+f.gain).toFixed(1)} dB · Q ${(+f.q).toFixed(2)} — drag to adjust, double-click to remove`}</title>
            <circle cx={nx} cy={ny} r={isDragging ? 16 : 14} fill={P.eq} fillOpacity={0.14} stroke="none" />
            <circle cx={nx} cy={ny} r={7} fill={isDragging ? P.eqDrag : P.eq} stroke={P.nodeStroke} strokeWidth={isDragging ? 2.5 : 2} />
            <text x={nx} y={ny - 12} fill={isDragging ? P.eqDrag : P.eq} fontSize={11} textAnchor="middle" fontWeight="700" style={{ pointerEvents: 'none' }}>
              {f.gain > 0 ? '+' : ''}{(+f.gain).toFixed(1)}{f.ch ? ` ${f.ch}` : ''}
            </text>
          </g>
        )
      })}

      {inspector && hover && (
        <g style={{ pointerEvents: 'none' }}>
          <line x1={hover.px} y1={M.top} x2={hover.px} y2={M.top + PH} stroke={P.cursor} strokeWidth={0.8} strokeDasharray="4 4" />
          {hover.readings.map((r, i) => (
            <circle key={i} cx={hover.px} cy={Math.min(M.top + PH, Math.max(M.top, yScale(r.db)))} r={4} fill={r.color} stroke={P.nodeStroke} strokeWidth={1.5} />
          ))}
          <g>
            <rect x={hover.px > W / 2 ? Math.max(M.left, hover.px - 12 - 288) : Math.min(hover.px + 12, W - 300)} y={M.top + 8} width={288} height={Math.min(36 + hover.readings.length * 20, 300)} fill={P.tipBg} stroke={P.tipBorder} rx={6} />
            <text x={(hover.px > W / 2 ? Math.max(M.left, hover.px - 12 - 288) : Math.min(hover.px + 12, W - 300)) + 12} y={M.top + 30} fill={P.tipText} fontSize={14} fontWeight="bold">{Math.round(hover.f)} Hz</text>
            {hover.readings.slice(0, 13).map((r, i) => (
              <text key={i} x={(hover.px > W / 2 ? Math.max(M.left, hover.px - 12 - 288) : Math.min(hover.px + 12, W - 300)) + 12} y={M.top + 52 + i * 20} fill={r.color} fontSize={13}>
                {r.name.length > 26 ? r.name.slice(0, 26) + '…' : r.name}: {r.db.toFixed(1)} dB
              </text>
            ))}
          </g>
        </g>
      )}
    </svg>
    {ctxMenu && (
      <div
        className="ctx-menu"
        role="menu"
        style={{ position: 'absolute', left: ctxMenu.x, top: ctxMenu.y, zIndex: 500 }}
        onMouseDown={(e) => e.stopPropagation()}
        onMouseUp={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <p className="ctx-info">{Math.round(ctxMenu.freq)} Hz · {ctxMenu.db.toFixed(1)} dB</p>
        <button role="menuitem" onClick={() => ctxAction('addFilter')}>+ Add filter here</button>
        <button role="menuitem" onClick={() => ctxAction('setTarget')}>🎯 Set as custom target</button>
        <button role="menuitem" onClick={() => ctxAction('pinTop')}>📌 Pin first curve</button>
        <button role="menuitem" onClick={() => setCtxMenu(null)}>Close</button>
      </div>
    )}
    </div>
  )
}
