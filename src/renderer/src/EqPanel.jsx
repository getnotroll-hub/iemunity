import React, { useState, useMemo, useRef, useEffect } from 'react'
import { autoEQ, calcPreamp, eqToText, parseEqText, graphicEqToText, signaturePoints, makePinkNoiseBuffer, SOUND_SIGNATURES } from './dsp'

const MAX_LIVE = 16 // biquad pra-bina — tambah/buang filter semasa main tak perlu restart audio
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const biquadType = (t) => (t === 'LSQ' ? 'lowshelf' : t === 'HSQ' ? 'highshelf' : 'peaking')
const FIELD_LIMITS = { freq: [10, 24000], gain: [-30, 30], q: [0.1, 30] }

// Input nombor yang selamat: teks dipegang setempat supaya menaip "5" (menuju "500") tak di-clamp
// serta-merta; hanya nilai sah & dalam had dihantar ke state. Kosong/NaN TIDAK lagi jadi 0
// (sebelum ini Q=0 atau freq=0 menghasilkan NaN dan graph hilang).
function NumField({ value, onCommit, limits, step, label }) {
  const [text, setText] = useState(String(value))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(String(value))
  }, [value])
  return (
    <input
      type="number"
      step={step}
      value={text}
      aria-label={label}
      title={label}
      onFocus={() => { focused.current = true }}
      onChange={(e) => {
        setText(e.target.value)
        const v = parseFloat(e.target.value)
        if (Number.isFinite(v)) onCommit(clamp(v, limits[0], limits[1]))
      }}
      onBlur={() => {
        focused.current = false
        setText(String(value))
      }}
    />
  )
}

export default function EqPanel({ selectedCurve, onFiltersChange, onSelectCurve, targetPoints, curves = [], deviceConstraints, customTargets = {}, hearingProfile, appFilters, appPreamp, onApplyToDevice }) {
  const [filters, setFilters] = useState([])
  const [preamp, setPreamp] = useState(0)

  // sync dari App state (load preset, share import, device pull) — EqPanel jadi controlled
  useEffect(() => {
    if (appFilters !== undefined) setFilters(appFilters)
  }, [appFilters])
  useEffect(() => {
    if (appPreamp !== undefined) setPreamp(appPreamp)
  }, [appPreamp])
  const [autoOpts, setAutoOpts] = useState({ maxFilters: 8, freqMin: 40, freqMax: 10000, gainMax: 12 })
  const [autoTarget, setAutoTarget] = useState('')
  const [autoBusy, setAutoBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [playing, setPlaying] = useState(false)
  const [source, setSource] = useState('pink')
  const [tone, setTone] = useState(1000)
  const [sweepFrom, setSweepFrom] = useState(100)
  const [sweepTo, setSweepTo] = useState(10000)
  const [volume, setVolume] = useState(0.3) // 0.5 terlalu kuat sebagai default untuk IEM
  const [balance, setBalance] = useState(0)
  const [eqOn, setEqOn] = useState(true)
  const [useHearing, setUseHearing] = useState(false)
  const [trackName, setTrackName] = useState('')
  // A/B mode: null = off, 'A' = EQ bypassed (original), 'B' = EQ active
  const [ab, setAb] = useState(null)
  // effective EQ state: A/B 'A' overrides eqOn
  const eqActive = ab === 'A' ? false : eqOn

  const ctxRef = useRef(null)
  const nodesRef = useRef(null)
  const fileRef = useRef(null) // path track — TIDAK dikosongkan bila Stop
  const fileBufRef = useRef({ path: null, buf: null })
  const pinkBufRef = useRef(null)
  // nilai terkini untuk laluan async (decode fail, setTimeout) — elak stale closure
  const latest = useRef({})
  latest.current = { filters, preamp, eqActive, volume, balance, tone }

  // cleanup audio context bila component unmount
  useEffect(() => {
    return () => {
      if (nodesRef.current) {
        try { nodesRef.current.source.stop() } catch (_) {}
        nodesRef.current = null
      }
      if (ctxRef.current) {
        ctxRef.current.close().catch(() => {})
        ctxRef.current = null
      }
    }
  }, [])

  const targets = useMemo(() => {
    if (!window.api) return []
    return targetPoints ? Object.keys(targetPoints).map((k) => ({ value: k, label: k })) : []
  }, [targetPoints])

  // rig compatibility: 711 targets vs 5128 targets
  const rigOfTarget = (t) => {
    if (!t) return null
    if (/5128|LMG|JM-1/i.test(t)) return '5128'
    if (/oratory|Innerfidelity|Rtings|HMS|GRAS|over-ear/i.test(t)) return 'over-ear'
    return '711'
  }
  const rigOfCurve = (c) => {
    if (!c) return null
    const r = c.rig || ''
    if (/4620|5128/i.test(r)) return '5128'
    if (/GRAS|HMS|over-ear|Headphone|Rtings|Innerfidelity/i.test(r)) return 'over-ear'
    return '711'
  }
  const compat = (targetName) => {
    if (!selectedCurve) return null
    const tRig = rigOfTarget(targetName)
    const cRig = rigOfCurve(selectedCurve)
    if (tRig === cRig) return 'ok'
    if (tRig === 'over-ear' || cRig === 'over-ear') return 'warn'
    return 'mismatch'
  }

  const updateFilters = (nf) => {
    setFilters(nf)
    const pa = calcPreamp(nf)
    setPreamp(pa)
    onFiltersChange(nf, pa, selectedCurve?.name)
  }

  const addFilter = () => {
    updateFilters([...filters, { fid: Date.now() + Math.random(), type: 'PK', freq: 1000, gain: 0, q: 1.41, enabled: true }])
  }

  const editFilter = (i, field, val) => {
    const nf = filters.map((f, j) => (j === i ? { ...f, [field]: val } : f))
    const pa = calcPreamp(nf)
    setFilters(nf)
    setPreamp(pa)
    onFiltersChange(nf, pa, selectedCurve?.name)
  }

  const removeFilter = (i) => updateFilters(filters.filter((_, j) => j !== i))

  const disableAll = () => updateFilters(filters.map((f) => ({ ...f, enabled: false })))

  const runAutoEQ = () => {
    if (autoBusy) return
    if (!selectedCurve) {
      setStatus('Choose a curve first — use "Apply EQ to" above')
      return
    }
    if (!autoTarget) {
      setStatus('Select an AutoEQ target first (dropdown next to ⚡ AutoEQ)')
      return
    }
    // resolve target: preset ("target:..."), signature ("sig:...") atau curve IEM lain ("curve:...")
    let targetPointsList = null
    let targetLabel = autoTarget
    if (autoTarget.startsWith('curve:')) {
      const cname = autoTarget.slice(6)
      const curve = curves.find((c) => c.name === cname)
      if (!curve) { setStatus('Target curve not found'); return }
      targetPointsList = curve.points
      targetLabel = curve.name
    } else if (autoTarget.startsWith('sig:')) {
      const sigName = autoTarget.slice(4)
      targetPointsList = signaturePoints(sigName)
      if (!targetPointsList) { setStatus('Signature not found'); return }
      targetLabel = `${sigName} signature`
    } else if (autoTarget.startsWith('custom:')) {
      const ct = customTargets[autoTarget.slice(7)]
      if (!ct || !ct.points) { setStatus('Custom target not found'); return }
      targetPointsList = ct.points
      targetLabel = ct.name
    } else {
      const t = targetPoints[autoTarget.slice(7)]
      if (!t || !t.points) { setStatus('Target data not found'); return }
      targetPointsList = t.points
      targetLabel = t.name || autoTarget.slice(7) // tanpa prefix "target:" dalam mesej
    }
    const meas = selectedCurve.points
    const curveName = selectedCurve.name
    // AutoEQ ialah kerja CPU segerak — tunjuk "Running…" & beri browser peluang paint dulu
    setAutoBusy(true)
    setStatus('Running AutoEQ…')
    setTimeout(() => {
      try {
        const nf = autoEQ(meas, targetPointsList, { ...autoOpts, hearingProfile: useHearing ? hearingProfile : null })
        updateFilters(nf)
        setStatus(nf.length ? `AutoEQ: ${nf.length} filters — ${curveName} → ${targetLabel}` : `AutoEQ: ${curveName} already matches ${targetLabel} (no filters needed)`)
      } catch (e) {
        setStatus(`AutoEQ failed: ${e.message}`)
      }
      setAutoBusy(false)
    }, 30)
  }

  const exportEq = async () => {
    if (!window.api) return
    if (!filters.length) { setStatus('Nothing to export — add or generate filters first'); return }
    const ok = await window.api.saveText('eq.txt', eqToText(filters, preamp))
    if (ok) setStatus('EQ exported')
  }

  const exportGraphicEq = async () => {
    if (!window.api) return
    if (!filters.length) { setStatus('Nothing to export — add or generate filters first'); return }
    const ok = await window.api.saveText('graphic-eq-wavelet.txt', graphicEqToText(filters, preamp))
    if (ok) setStatus('Wavelet GraphicEQ exported')
  }

  const importEq = async () => {
    if (!window.api) return
    const raw = await window.api.loadPreset()
    if (!raw) return
    try {
      const { filters: f, preamp: pa } = parseEqText(raw)
      if (!f.length) throw new Error('no "Filter N: ON PK Fc … Hz Gain … dB Q …" lines found')
      setFilters(f)
      setPreamp(pa)
      onFiltersChange(f, pa, selectedCurve?.name)
      setStatus(`Imported ${f.length} filters`)
    } catch (e) {
      setStatus(`Import failed: ${e.message}`)
    }
  }

  // ───────── Playback ─────────
  const ensureCtx = () => {
    if (!ctxRef.current) ctxRef.current = new (window.AudioContext || window.webkitAudioContext)()
    return ctxRef.current
  }

  // Tetapkan nilai biquad ikut filters semasa (index-aligned). Dipanggil bila filters/preamp/A-B berubah
  // → EQ boleh didengar LIVE semasa edit / drag node (dulu hanya ambil kesan selepas restart).
  const applyEq = (n) => {
    const ctx = ctxRef.current
    if (!n || !ctx) return
    const { filters: fl, preamp: pa, eqActive: on } = latest.current
    const t = ctx.currentTime
    n.preGain.gain.setTargetAtTime(on ? Math.pow(10, (pa || 0) / 20) : 1, t, 0.015)
    n.bq.forEach((bq, i) => {
      const f = fl[i]
      const active = on && f && f.enabled !== false
      bq.type = f ? biquadType(f.type) : 'peaking'
      bq.frequency.setTargetAtTime(f ? clamp(+f.freq || 1000, 10, 22000) : 1000, t, 0.01)
      bq.Q.setTargetAtTime(f ? clamp(+f.q || 1, 0.1, 30) : 1, t, 0.01)
      bq.gain.setTargetAtTime(active ? clamp(+f.gain || 0, -30, 30) : 0, t, 0.015)
    })
  }

  const applyLevels = (n, fadeIn = false) => {
    const ctx = ctxRef.current
    if (!n || !ctx) return
    const { volume: v, balance: b } = latest.current
    const target = v * (n.kind === 'tone' ? 0.3 : 1)
    n.gain.gain.setTargetAtTime(target, ctx.currentTime, fadeIn ? 0.04 : 0.02)
    n.pan.pan.setTargetAtTime(clamp(b / 50, -1, 1), ctx.currentTime, 0.02)
  }

  useEffect(() => { if (nodesRef.current) applyEq(nodesRef.current) }, [filters, preamp, eqActive])
  useEffect(() => { if (nodesRef.current) applyLevels(nodesRef.current) }, [volume, balance])
  useEffect(() => {
    const n = nodesRef.current
    if (n && n.kind === 'tone' && ctxRef.current) n.source.frequency.setTargetAtTime(tone, ctxRef.current.currentTime, 0.01)
  }, [tone])

  const stopSource = () => {
    const n = nodesRef.current
    nodesRef.current = null
    if (n) {
      try { n.source.stop() } catch (_) {}
      try { n.source.disconnect() } catch (_) {}
    }
  }

  const stopAll = () => {
    stopSource()
    setPlaying(false)
    // fileRef sengaja TIDAK dikosongkan — dulu Stop → Play minta "Load track" semula
  }

  const play = async () => {
    if (playing) { stopAll(); return }
    const ctx = ensureCtx()
    if (ctx.state === 'suspended') await ctx.resume()
    stopSource()
    let src
    if (source === 'tone' || source === 'sweep') {
      const osc = ctx.createOscillator()
      const t0 = ctx.currentTime
      osc.frequency.setValueAtTime(source === 'sweep' ? sweepFrom : latest.current.tone, t0)
      if (source === 'sweep') {
        osc.frequency.exponentialRampToValueAtTime(sweepTo, t0 + 10)
        osc.stop(t0 + 10) // berhenti selepas sweep — jangan bunyi selamanya
      }
      src = osc
    } else if (source === 'file') {
      if (!fileRef.current) { setStatus('Load an audio track first (Load track…)'); return }
      try {
        if (fileBufRef.current.path !== fileRef.current) {
          setStatus('Decoding track…')
          const data = await (await fetch(fileRef.current)).arrayBuffer()
          fileBufRef.current = { path: fileRef.current, buf: await ctx.decodeAudioData(data) }
          setStatus('')
        }
        const bs = ctx.createBufferSource()
        bs.buffer = fileBufRef.current.buf
        bs.loop = true // loop supaya A/B toggle tak hentikan lagu
        src = bs
      } catch (e) {
        setStatus(`Audio load failed: ${e.message}`)
        return
      }
    } else {
      if (!pinkBufRef.current) pinkBufRef.current = makePinkNoiseBuffer(ctx, 4)
      const bs = ctx.createBufferSource()
      bs.buffer = pinkBufRef.current
      bs.loop = true
      src = bs
    }

    // source → preamp → [16 biquad neutral] → master gain → panner → output
    const preGain = ctx.createGain()
    src.connect(preGain)
    const bq = []
    let node = preGain
    for (let i = 0; i < MAX_LIVE; i++) {
      const b = ctx.createBiquadFilter()
      b.type = 'peaking'
      b.gain.value = 0
      node.connect(b)
      node = b
      bq.push(b)
    }
    const gain = ctx.createGain()
    gain.gain.value = 0 // fade-in (applyLevels) — elak bunyi "pop" mengejut pada IEM
    const pan = ctx.createStereoPanner()
    node.connect(gain)
    gain.connect(pan)
    pan.connect(ctx.destination)

    const n = { source: src, kind: source === 'tone' || source === 'sweep' ? 'tone' : source, preGain, bq, gain, pan }
    nodesRef.current = n
    src.onended = () => {
      // abaikan onended dari source lama yang sudah diganti
      if (nodesRef.current === n) { nodesRef.current = null; setPlaying(false) }
    }
    applyEq(n)
    applyLevels(n, true)
    src.start()
    setPlaying(true)
  }

  const loadAudioFile = async () => {
    if (!window.api) return
    const p = await window.api.openAudioFile()
    if (p) {
      fileRef.current = p
      fileBufRef.current = { path: null, buf: null }
      const name = decodeURIComponent(p.split('/').pop())
      setTrackName(name)
      setStatus(`Track loaded: ${name}`)
    }
  }

  const startStopAb = () => {
    if (ab === null) {
      if (source === 'file' && !fileRef.current) {
        setStatus('Load an audio track first (or switch to pink noise/tone)')
        return
      }
      setAb('B')
      if (!playing) play()
    } else {
      setAb(null) // playback berterusan, mode A/B sahaja off
    }
  }

  const enabledCount = filters.filter((f) => f.enabled !== false).length

  return (
    <div className="eqpanel">
      <div className="row eqheader">
        <h3>EQ</h3>
        <label className="chk"><input type="checkbox" checked={eqOn} onChange={(e) => setEqOn(e.target.checked)} /> EQ active</label>
        <span className="preamp" title="Pre-amp calculated to prevent clipping from boosts">Pre-amp {preamp.toFixed(1)} dB</span>
      </div>

      <label className="field-label">
        Apply EQ to
        <select value={selectedCurve?.name || ''} onChange={(e) => onSelectCurve && onSelectCurve(e.target.value)}>
          <option value="">{curves.length ? '— choose a curve —' : '— add a curve from Database first —'}</option>
          {curves.map((c) => <option key={c.id || c.name} value={c.name}>{c.name}</option>)}
        </select>
      </label>

      <div className="row autoeq">
        <select value={autoTarget} onChange={(e) => setAutoTarget(e.target.value)} aria-label="AutoEQ target">
          <option value="">AutoEQ target…</option>
          <optgroup label="IEMs on graph (EQ toward this IEM)">
            {curves.filter((c) => c.name !== selectedCurve?.name).map((c) => (
              <option key={c.id || c.name} value={`curve:${c.name}`}>{c.name} ({c.rig === 'custom' ? 'imported' : c.rig})</option>
            ))}
          </optgroup>
          <optgroup label="Preset targets — 711">
            {targets.filter((t) => rigOfTarget(t.value) === '711').map((t) => (
              <option key={t.value} value={`target:${t.value}`}>{t.label}</option>
            ))}
          </optgroup>
          <optgroup label="Preset targets — 5128">
            {targets.filter((t) => rigOfTarget(t.value) === '5128').map((t) => (
              <option key={t.value} value={`target:${t.value}`}>{t.label}</option>
            ))}
          </optgroup>
          <optgroup label="Preset targets — over-ear">
            {targets.filter((t) => rigOfTarget(t.value) === 'over-ear').map((t) => (
              <option key={t.value} value={`target:${t.value}`}>{t.label}</option>
            ))}
          </optgroup>
          <optgroup label="Sound signatures">
            {Object.keys(SOUND_SIGNATURES).map((s) => (
              <option key={s} value={`sig:${s}`}>{s} — {SOUND_SIGNATURES[s].desc}</option>
            ))}
          </optgroup>
          {Object.keys(customTargets).length > 0 && (
            <optgroup label="Custom targets">
              {Object.values(customTargets).map((t) => (
                <option key={t.name} value={`custom:${t.name}`}>🎯 {t.name}</option>
              ))}
            </optgroup>
          )}
        </select>
        <button onClick={runAutoEQ} className="primary" disabled={autoBusy}>{autoBusy ? 'Running…' : '⚡ AutoEQ'}</button>
        {onApplyToDevice && (
          <button
            onClick={async () => {
              const r = await onApplyToDevice()
              if (r === 'no-device') setStatus('No device connected — connect in Device tab first')
              else if (r === 'ok') setStatus('✓ EQ applied to device')
              else setStatus('Push failed — check Device tab for the error message')
            }}
            title="AutoEQ result → Push directly to device"
          >
            📲 Apply to device
          </button>
        )}
        {hearingProfile && Object.keys(hearingProfile).length > 0 && (
          <label className="chk" title="Weight EQ effort by your hearing test results — skip regions you can't hear">
            <input type="checkbox" checked={useHearing} onChange={(e) => setUseHearing(e.target.checked)} /> 👂
          </label>
        )}
      </div>
      {autoTarget.startsWith('target:') && compat(autoTarget.slice(7)) === 'mismatch' && (
        <p className="warn-msg">⚠ Rig mismatch: {rigOfCurve(selectedCurve)} measurement vs {rigOfTarget(autoTarget.slice(7))} target — ear gain region (2-4kHz) may be off by several dB. Select a target from the same rig for accurate results.</p>
      )}
      {autoTarget.startsWith('target:') && compat(autoTarget.slice(7)) === 'warn' && (
        <p className="warn-msg">⚠ IEM measurement vs headphone target (or vice versa) — results may sound odd.</p>
      )}
      <div className="row autoopts">
        <label>Low cut {autoOpts.freqMin} Hz
          <input type="range" min="40" max="500" value={autoOpts.freqMin} onChange={(e) => setAutoOpts({ ...autoOpts, freqMin: +e.target.value })} />
        </label>
        <label>Max gain ±{autoOpts.gainMax} dB
          <input type="range" min="3" max="15" value={autoOpts.gainMax} onChange={(e) => setAutoOpts({ ...autoOpts, gainMax: +e.target.value })} />
        </label>
        <label>Filters {autoOpts.maxFilters}
          <input type="range" min="3" max="12" value={autoOpts.maxFilters} onChange={(e) => setAutoOpts({ ...autoOpts, maxFilters: +e.target.value })} />
        </label>
      </div>

      <div className="filters">
        {filters.length > 0 && (
          <div className="filter-row filter-head" aria-hidden="true">
            <span style={{ width: 16 }} />
            <span style={{ width: 52 }}>Type</span>
            <span>Freq Hz</span>
            <span>Gain dB</span>
            <span>Q</span>
          </div>
        )}
        {filters.length === 0 && <p className="hint">No filters yet. Pick a target and press ⚡ AutoEQ, add one manually, or right-click the graph to place a node.</p>}
        {filters.map((f, i) => (
          <div className="filter-row" key={f.fid || i}>
            <input type="checkbox" checked={f.enabled !== false} onChange={(e) => editFilter(i, 'enabled', e.target.checked)} aria-label={`Filter ${i + 1} enabled`} />
            <select value={f.type} onChange={(e) => editFilter(i, 'type', e.target.value)} aria-label={`Filter ${i + 1} type`}>
              <option value="PK">PK</option>
              <option value="LSQ">LSQ</option>
              <option value="HSQ">HSQ</option>
            </select>
            <NumField value={f.freq} onCommit={(v) => editFilter(i, 'freq', v)} limits={FIELD_LIMITS.freq} step="10" label={`Filter ${i + 1} frequency (Hz)`} />
            <NumField value={f.gain} onCommit={(v) => editFilter(i, 'gain', v)} limits={FIELD_LIMITS.gain} step="0.5" label={`Filter ${i + 1} gain (dB)`} />
            <NumField value={f.q} onCommit={(v) => editFilter(i, 'q', v)} limits={FIELD_LIMITS.q} step="0.1" label={`Filter ${i + 1} Q`} />
            <button className="rm" onClick={() => removeFilter(i)} aria-label={`Remove filter ${i + 1}`} title="Remove filter">×</button>
          </div>
        ))}
      </div>
      <div className="row">
        <button onClick={addFilter}>+ Add filter</button>
        <button onClick={disableAll} disabled={!enabledCount}>Disable all</button>
      </div>
      <div className="row">
        <button onClick={exportEq}>Export EQ</button>
        <button onClick={exportGraphicEq} title="Single-line GraphicEQ for Wavelet / Equalizer APO">Export Wavelet</button>
        <button onClick={importEq}>Import EQ</button>
      </div>

      {deviceConstraints && filters.length > 0 && (() => {
        const maxG = deviceConstraints.maxGain ?? 12
        const maxF = deviceConstraints.maxFilters ?? 10
        const overGain = filters.filter((f) => f.enabled !== false && Math.abs(f.gain) > maxG)
        const overCount = enabledCount > maxF
        if (!overGain.length && !overCount) return null
        return (
          <p className="warn-msg">
            ⚠ Headroom {deviceConstraints.model || 'device'}: {overCount ? `max ${maxF} bands — reduce filters; ` : ''}
            {overGain.length > 0 ? `${overGain.length} filter(s) exceed ±${maxG}dB (${overGain.map((f) => `${f.gain > 0 ? '+' : ''}${f.gain}dB@${Math.round(f.freq)}Hz`).join(', ')}) — will be clamped on push` : ''}
          </p>
        )
      })()}

      <div className="playback">
        <h3>Audition</h3>
        <div className="row">
          <select value={source} onChange={(e) => { stopAll(); setSource(e.target.value) }} aria-label="Audio source">
            <option value="pink">Pink noise</option>
            <option value="tone">Tone</option>
            <option value="sweep">Sweep</option>
            <option value="file">Audio file</option>
          </select>
          <button className="primary" onClick={play}>{playing ? '■ Stop' : '▶ Play'}</button>
          <button
            className={ab === 'B' ? 'primary' : ''}
            onClick={startStopAb}
            title="Compare original (A) and EQ'd (B) while playing"
          >
            {ab === null ? 'A/B compare' : '■ Stop A/B'}
          </button>
          {ab !== null && (
            <button className="primary" onClick={() => setAb(ab === 'A' ? 'B' : 'A')} title="Toggle between original (A) and EQ'd (B)">
              {ab === 'A' ? '▶ A: Original' : '▶ B: With EQ'}
            </button>
          )}
        </div>
        <p className="hint">Start with the volume low — EQ boosts and pink noise can be louder than they look. Edits to filters are heard live while playing.</p>
        {source === 'tone' && (
          <div className="row">
            <label>Tone {tone} Hz
              <input type="range" min="20" max="20000" value={tone} onChange={(e) => setTone(+e.target.value)} />
            </label>
          </div>
        )}
        {source === 'sweep' && (
          <div className="row">
            <label>From {sweepFrom} Hz
              <input type="range" min="20" max="5000" value={sweepFrom} onChange={(e) => setSweepFrom(+e.target.value)} />
            </label>
            <label>To {sweepTo} Hz
              <input type="range" min="1000" max="20000" value={sweepTo} onChange={(e) => setSweepTo(+e.target.value)} />
            </label>
          </div>
        )}
        {source === 'file' && (
          <div className="row">
            <button onClick={loadAudioFile}>Load track…</button>
            <span className="hint">{trackName || 'No track'}</span>
          </div>
        )}
        <div className="row">
          <label>Volume
            <input type="range" min="0" max="1" step="0.01" value={volume} onChange={(e) => setVolume(+e.target.value)} />
          </label>
          <label>Balance L/R
            <input type="range" min="-50" max="50" value={balance} onChange={(e) => setBalance(+e.target.value)} />
          </label>
        </div>
      </div>
      {status && <p className="status" role="status">{status}</p>}
    </div>
  )
}
