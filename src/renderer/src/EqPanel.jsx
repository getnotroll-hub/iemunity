import React, { useState, useMemo, useRef, useEffect } from 'react'
import workletUrl from './eq-worklet.js?url'
import Card from './components/Card'
import { parseAnyEq } from './eqImport'
import { matchChannelFilters, replaceTagged } from './channelMatch'
import { rigClassOfTarget, autoEQ, calcPreamp, eqToText, graphicEqToText, signaturePoints, makePinkNoiseBuffer, eqPeakBoostDb, eqMeanDb, rigOffsetDb, eqCascadeCoeffs, GAINLESS_TYPES, SOUND_SIGNATURES, hasChannelFilters, channelOf } from './dsp'

const MAX_LIVE = 16 // biquad pra-bina — tambah/buang filter semasa main tak perlu restart audio
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
// Fallback sahaja (BiquadFilterNode): Q shelf diabaikan oleh Web Audio, jadi bunyi shelf tak sepadan dengan graf.
const biquadType = (t) => ({ LSQ: 'lowshelf', HSQ: 'highshelf', LP: 'lowpass', HP: 'highpass', NO: 'notch' }[t] || 'peaking')

// Enjin EQ utama: AudioWorklet yang menjalankan biquad RBJ yang SAMA dengan dsp.js (koefisien dikira di thread utama
// pada kadar sampel konteks) — supaya apa yang didengar = lengkung pada graf, termasuk shelf berasaskan Q dan LP/HP/notch.
// (kod worklet ada dalam eq-worklet.js — fail sebenar, bukan Blob, supaya CSP boleh melarang script blob:)
const workletLoads = new WeakMap()
const ensureWorklet = (ctx) => {
  if (!ctx.audioWorklet) return Promise.reject(new Error('AudioWorklet unavailable'))
  if (!workletLoads.has(ctx)) workletLoads.set(ctx, ctx.audioWorklet.addModule(workletUrl))
  return workletLoads.get(ctx)
}
const NO_CHANNELS = 'This format cannot hold separate left and right filters — export for Equalizer APO, or set the filters to L+R'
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

export default function EqPanel({ selectedCurve, onFiltersChange, onSelectCurve, targetPoints, curves = [], deviceConstraints, customTargets = {}, hearingProfile, appFilters, appPreamp, onApplyToDevice, onUndo, onRedo, canUndo, canRedo, preampOverride, onPreampOverride, blind, rigCompTable = null }) {
  const [filters, setFilters] = useState([])
  // preamp dimiliki App (boleh di-override manual) — tiada salinan setempat yang boleh tak segerak
  const preamp = appPreamp ?? 0

  // sync dari App state (load preset, share import, device pull, undo/redo) — EqPanel jadi controlled
  useEffect(() => {
    if (appFilters !== undefined) setFilters(appFilters)
  }, [appFilters])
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
  const [trackPeak, setTrackPeak] = useState(null) // dBFS puncak fail audio (untuk ramalan clipping)
  const [analyzing, setAnalyzing] = useState(false)
  const [levelMatch, setLevelMatch] = useState(true)
  const [useDeviceLimits, setUseDeviceLimits] = useState(true)
  // Bila dongle disambung, jadikan bilangan filter AutoEQ lalai = bilangan band dongle (dulu kekal 8 walaupun dongle ada 10 —
  // had dongle hanya dipakai sebagai SILING melalui Math.min, tidak pernah menaikkan slider). Pengguna masih boleh menurunkannya.
  useEffect(() => {
    const n = deviceConstraints && deviceConstraints.maxFilters
    if (useDeviceLimits && Number.isFinite(n) && n > 0) setAutoOpts((o) => (o.maxFilters === Math.min(12, n) ? o : { ...o, maxFilters: Math.min(12, n) }))
  }, [deviceConstraints?.model, deviceConstraints?.maxFilters, useDeviceLimits])
  const [rigComp, setRigComp] = useState(false)
  // A/B mode: null = off, 'A' = EQ bypassed (original), 'B' = EQ active
  const [ab, setAb] = useState(null)
  // Blind test (mod EQ vs asal): pilihan tersembunyi menentukan sama ada EQ aktif; level-match dipaksa
  const blindEq = blind && blind.mode === 'eq' && !blind.done ? blind.side === blind.eqOpt : null
  const blindRunning = blindEq !== null
  // effective EQ state: blind > A/B 'A' > eqOn
  const eqActive = blindRunning ? blindEq : ab === 'A' ? false : eqOn

  const ctxRef = useRef(null)
  const nodesRef = useRef(null)
  const fileRef = useRef(null) // path track — TIDAK dikosongkan bila Stop
  const fileBufRef = useRef({ path: null, buf: null })
  const pinkBufRef = useRef(null)
  // nilai terkini untuk laluan async (decode fail, setTimeout) — elak stale closure
  const latest = useRef({})
  latest.current = { filters, preamp, eqActive, volume, balance, tone, levelMatch: levelMatch || blindRunning }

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
  const rigOfTarget = (t) => (t ? rigClassOfTarget(t) : null) // satu peraturan untuk ranking dan AutoEQ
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
    onFiltersChange(nf, calcPreamp(nf), selectedCurve?.name) // App menggunakan override manual kalau ada
  }

  const addFilter = () => {
    updateFilters([...filters, { fid: Date.now() + Math.random(), type: 'PK', freq: 1000, gain: 0, q: 1.41, enabled: true }])
  }

  const editFilter = (i, field, val) => {
    const nf = filters.map((f, j) => (j === i ? { ...f, [field]: val } : f))
    setFilters(nf)
    onFiltersChange(nf, calcPreamp(nf), selectedCurve?.name, `edit-${i}-${field}`) // kunci: gabung ketukan berturut jadi satu langkah undo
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
    let meas = selectedCurve.points
    // Kompensasi rig (anggaran kasar): ungkapkan ukuran dalam rig yang sama dengan target
    if (rigComp && autoTarget.startsWith('target:')) {
      const cRig = rigOfCurve(selectedCurve)
      const tRig = rigOfTarget(autoTarget.slice(7))
      if (cRig !== tRig) meas = meas.map(([f, v]) => [f, v + rigOffsetDb(cRig, tRig, f, rigCompTable)])
    }
    const curveName = selectedCurve.name
    // AutoEQ ialah kerja CPU segerak — tunjuk "Running…" & beri browser peluang paint dulu
    setAutoBusy(true)
    setStatus('Running AutoEQ…')
    setTimeout(() => {
      try {
        // AutoEQ sedar-device: hormati had peranti yang disambung SEBELUM menjana (dulu hanya amaran selepas siap)
        const opts = { ...autoOpts, hearingProfile: useHearing ? hearingProfile : null }
        if (deviceConstraints && useDeviceLimits) {
          opts.maxFilters = Math.min(opts.maxFilters, deviceConstraints.maxFilters ?? opts.maxFilters)
          opts.gainMax = Math.min(opts.gainMax, deviceConstraints.maxGain ?? opts.gainMax)
          opts.allowLS = !!deviceConstraints.supportsLS
          opts.allowHS = deviceConstraints.supportsHS !== undefined ? !!deviceConstraints.supportsHS : !!deviceConstraints.supportsLS
        }
        const nf = autoEQ(meas, targetPointsList, opts)
        updateFilters([...nf, ...filters.filter((f) => channelOf(f))]) // pembetulan per telinga dikekalkan
        const lim = deviceConstraints && useDeviceLimits ? ` (fit to ${deviceConstraints.model || 'device'})` : ''
        setStatus(nf.length ? `AutoEQ: ${nf.length} filters — ${curveName} → ${targetLabel}${lim}` : `AutoEQ: ${curveName} already matches ${targetLabel} (no filters needed)`)
      } catch (e) {
        setStatus(`AutoEQ failed: ${e.message}`)
      }
      setAutoBusy(false)
    }, 30)
  }

  const matchLR = () => {
    const ch = selectedCurve?.channels || {}
    if (!ch.L || !ch.R) { setStatus('This curve has no separate left and right measurements'); return }
    const nf = matchChannelFilters(ch.L, ch.R)
    updateFilters(replaceTagged(filters, 'match', nf))
    setStatus(nf.length ? `Added ${nf.length} left / right matching filters` : 'Left and right already match closely — no filters needed')
  }

  const exportEq = async () => {
    if (!window.api) return
    if (!filters.length) { setStatus('Nothing to export — add or generate filters first'); return }
    if (hasChannelFilters(filters)) { setStatus(NO_CHANNELS); return }
    const ok = await window.api.saveText('eq.txt', eqToText(filters, preamp))
    if (ok) setStatus('EQ exported')
  }

  const exportGraphicEq = async () => {
    if (!window.api) return
    if (!filters.length) { setStatus('Nothing to export — add or generate filters first'); return }
    if (hasChannelFilters(filters)) { setStatus(NO_CHANNELS); return }
    const ok = await window.api.saveText('graphic-eq-wavelet.txt', graphicEqToText(filters, preamp))
    if (ok) setStatus('Wavelet GraphicEQ exported')
  }

  const importEq = async () => {
    if (!window.api) return
    let raw
    try { raw = await window.api.loadPreset() } catch (e) { setStatus(`Import failed: ${e.message}`); return }
    if (!raw) return
    try {
      // semua format: AutoEq/Poweramp/APO config.txt/GraphicEQ/JSON (lihat eqImport.js)
      const r = parseAnyEq(raw)
      if (!r.filters.length) throw new Error(r.note)
      setFilters(r.filters)
      onFiltersChange(r.filters, r.preamp, selectedCurve?.name, null, { absolutePreamp: true }) // pre-amp fail import dipakai tepat (bukan ditimpa override manual)
      setStatus(`Imported ${r.note}`)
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
    const { filters: fl, preamp: pa, eqActive: on, levelMatch: lm } = latest.current
    const t = ctx.currentTime
    // LEVEL-MATCH: versi EQ dipotong pre-amp jadi lebih perlahan → "kalah" dalam A/B. Versi bypass kini
    // diselaraskan ke purata aras EQ (100Hz–8kHz) supaya perbandingan adil.
    const bypassGain = lm ? Math.pow(10, eqMeanDb(fl, pa) / 20) : 1
    n.preGain.gain.setTargetAtTime(on ? Math.pow(10, (pa || 0) / 20) : bypassGain, t, 0.015)
    if (n.worklet) {
      // bypass sebenar bila EQ off: tiada seksyen → isyarat melalui tanpa diubah
      const sides = hasChannelFilters(fl)
      n.worklet.port.postMessage({
        coeffs: on ? eqCascadeCoeffs(fl, ctx.sampleRate, sides ? 'L' : undefined) : [],
        right: on && sides ? eqCascadeCoeffs(fl, ctx.sampleRate, 'R') : null
      })
      return
    }
    n.bq.forEach((bq, i) => {
      const f = fl[i]
      const active = on && f && f.enabled !== false && !channelOf(f) // enjin asas tiada saluran berasingan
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

  useEffect(() => { if (nodesRef.current) applyEq(nodesRef.current) }, [filters, preamp, eqActive, levelMatch, blindRunning])
  useEffect(() => { if (nodesRef.current) applyLevels(nodesRef.current) }, [volume, balance])
  useEffect(() => {
    const n = nodesRef.current
    if (n && n.kind === 'tone' && ctxRef.current) n.source.frequency.setTargetAtTime(tone, ctxRef.current.currentTime, 0.01)
  }, [tone])

  // dekod fail audio sekali (cache) — dikongsi oleh Play dan analisis clipping
  const getFileBuffer = async (ctx) => {
    if (fileBufRef.current.path !== fileRef.current) {
      setStatus('Decoding track…')
      const data = await (await fetch(fileRef.current)).arrayBuffer()
      fileBufRef.current = { path: fileRef.current, buf: await ctx.decodeAudioData(data) }
      setStatus('')
    }
    return fileBufRef.current.buf
  }

  // Aras puncak sampel trek (dBFS) → ramalan sama ada EQ akan clip
  const analyzeTrack = async () => {
    if (!fileRef.current) { setStatus('Load an audio track first'); return }
    setAnalyzing(true)
    try {
      const buf = await getFileBuffer(ensureCtx())
      let peak = 0
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c)
        for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a }
      }
      setTrackPeak(peak > 0 ? 20 * Math.log10(peak) : -120)
    } catch (e) {
      setStatus(`Could not analyze track: ${e.message}`)
    }
    setAnalyzing(false)
  }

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

  // memulakan audio ialah async (worklet, dekod fail) — tanpa kunci, klik kedua memulakan bunyi yang tak boleh dihentikan
  const starting = useRef(false)
  const play = async () => {
    if (starting.current) return
    if (playing) { stopAll(); return }
    starting.current = true
    try { await startPlayback() } finally { starting.current = false }
  }

  const startPlayback = async () => {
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
        const buf = await getFileBuffer(ctx)
        const bs = ctx.createBufferSource()
        bs.buffer = buf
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

    // source → preamp → [AudioWorklet EQ  (fallback: 16 BiquadFilterNode)] → master gain → panner → output
    const preGain = ctx.createGain()
    src.connect(preGain)
    const bq = []
    let node = preGain
    let worklet = null
    try {
      await ensureWorklet(ctx)
      worklet = new AudioWorkletNode(ctx, 'iemunity-eq', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] })
      node.connect(worklet)
      node = worklet
    } catch (e) {
      console.warn('AudioWorklet EQ unavailable, falling back to BiquadFilterNode:', e && e.message)
      for (let i = 0; i < MAX_LIVE; i++) {
        const b = ctx.createBiquadFilter()
        b.type = 'peaking'
        b.gain.value = 0
        node.connect(b)
        node = b
        bq.push(b)
      }
      setStatus(hasChannelFilters(latest.current.filters) ? 'Using the basic audio engine — separate left and right filters are not played' : 'Using the basic audio engine — shelf filters may sound slightly different from the graph')
    }
    const gain = ctx.createGain()
    gain.gain.value = 0 // fade-in (applyLevels) — elak bunyi "pop" mengejut pada IEM
    const pan = ctx.createStereoPanner()
    node.connect(gain)
    gain.connect(pan)
    pan.connect(ctx.destination)

    const n = { source: src, kind: source === 'tone' || source === 'sweep' ? 'tone' : source, preGain, bq, worklet, gain, pan }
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
      setTrackPeak(null)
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
      <Card
        title="EQ"
        actions={(
          <>
            <label className="chk"><input type="checkbox" checked={eqOn} disabled={blindRunning} onChange={(e) => setEqOn(e.target.checked)} /> EQ active</label>
            <span className="undo-group" role="group" aria-label="History">
              <button onClick={onUndo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
              <button onClick={onRedo} disabled={!canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">↷</button>
            </span>
          </>
        )}
      >
      <div className="row preamp-row">
        <label className="tb-inline" title="Negative pre-amp prevents clipping when filters boost. Auto = just enough to cancel the biggest boost.">
          Pre-amp
          <NumField value={+preamp.toFixed(1)} onCommit={(v) => onPreampOverride && onPreampOverride(v)} limits={[-30, 10]} step="0.5" label="Pre-amp (dB)" /> dB
        </label>
        {preampOverride !== null && preampOverride !== undefined
          ? <button className="mini-btn" onClick={() => onPreampOverride(null)} title="Go back to the automatic value">Manual · use auto ({calcPreamp(filters).toFixed(1)})</button>
          : <span className="hint" style={{ margin: 0 }}>auto</span>}
      </div>

      <label className="field-label">
        Apply EQ to
        <select value={selectedCurve?.name || ''} onChange={(e) => onSelectCurve && onSelectCurve(e.target.value)}>
          <option value="">{curves.length ? '— choose a curve —' : '— add a curve from Database first —'}</option>
          {curves.map((c) => <option key={c.id || c.name} value={c.name}>{c.name}</option>)}
        </select>
      </label>
      </Card>

      <Card title="AutoEQ">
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
        <div className="warn-msg">
          ⚠ Rig mismatch: {rigOfCurve(selectedCurve)} measurement vs {rigOfTarget(autoTarget.slice(7))} target — the 2–5 kHz and 7–10 kHz regions can read several dB differently between rigs. Prefer a target from the same rig.
          <label className="chk" style={{ display: 'flex', marginTop: 4 }} title={rigCompTable ? `Uses your own calibration "${rigCompTable.name}" (Library → Rig compensation).` : 'Shifts the measurement by a rough generic 5128↔711 offset before running AutoEQ. Verify by ear.'}>
            <input type="checkbox" checked={rigComp} onChange={(e) => setRigComp(e.target.checked)} /> Compensate the rig difference ({rigCompTable ? `your calibration "${rigCompTable.name}"` : 'rough estimate, ≈ ±4 dB at most'})
          </label>
        </div>
      )}
      {autoTarget.startsWith('target:') && compat(autoTarget.slice(7)) === 'warn' && (
        <p className="warn-msg">⚠ IEM measurement vs headphone target (or vice versa) — results may sound odd.</p>
      )}
      <div className="row autoopts">
        <label>Low cut {autoOpts.freqMin} Hz
          <input type="range" min="40" max="500" value={autoOpts.freqMin} onChange={(e) => setAutoOpts({ ...autoOpts, freqMin: +e.target.value })} />
        </label>
        <label>High cut {autoOpts.freqMax} Hz
          <input type="range" min="2000" max="20000" step="500" aria-label="AutoEQ high cut" value={autoOpts.freqMax} onChange={(e) => setAutoOpts({ ...autoOpts, freqMax: +e.target.value })} />
        </label>
        <label>Max gain ±{autoOpts.gainMax} dB
          <input type="range" min="3" max="15" value={autoOpts.gainMax} onChange={(e) => setAutoOpts({ ...autoOpts, gainMax: +e.target.value })} />
        </label>
        <label>Filters {autoOpts.maxFilters}
          <input type="range" min="3" max="12" value={autoOpts.maxFilters} onChange={(e) => setAutoOpts({ ...autoOpts, maxFilters: +e.target.value })} />
        </label>
      </div>

      <div className="row">
        <button onClick={matchLR} disabled={!selectedCurve?.channels?.L || !selectedCurve?.channels?.R} title="Adds separate left and right filters so both sides of this measurement sound the same">⚖ Match left / right</button>
      </div>
      <p className="hint">Left / right filters work with Equalizer APO and audition here; a dongle cannot hold them.</p>

      {deviceConstraints && (
        <label className="chk" style={{ marginTop: 6 }} title="AutoEQ stays within the connected device's band count, gain range and filter types">
          <input type="checkbox" checked={useDeviceLimits} onChange={(e) => setUseDeviceLimits(e.target.checked)} />
          Fit AutoEQ to {deviceConstraints.model || 'device'}: ≤{deviceConstraints.maxFilters ?? '?'} filters, ±{deviceConstraints.maxGain ?? '?'} dB{deviceConstraints.supportsLS ? '' : ', peaking only'}
        </label>
      )}
      </Card>

      <Card title="Filters">
      <div className="filters">
        {filters.length > 0 && (
          <div className="filter-row filter-head" aria-hidden="true">
            <span style={{ width: 16 }} />
            <span style={{ width: 52 }}>Type</span>
            <span>Freq Hz</span>
            <span>Gain dB</span>
            <span>Q</span>
            <span style={{ width: 46 }}>Side</span>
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
              <option value="LP" title="Low-pass">LP</option>
              <option value="HP" title="High-pass">HP</option>
              <option value="NO" title="Notch">NO</option>
            </select>
            <NumField value={f.freq} onCommit={(v) => editFilter(i, 'freq', v)} limits={FIELD_LIMITS.freq} step="10" label={`Filter ${i + 1} frequency (Hz)`} />
            {GAINLESS_TYPES.includes(f.type)
              ? <span className="gain-na" title="Low-pass, high-pass and notch filters have no gain setting">—</span>
              : <NumField value={f.gain} onCommit={(v) => editFilter(i, 'gain', v)} limits={FIELD_LIMITS.gain} step="0.5" label={`Filter ${i + 1} gain (dB)`} />}
            <NumField value={f.q} onCommit={(v) => editFilter(i, 'q', v)} limits={FIELD_LIMITS.q} step="0.1" label={`Filter ${i + 1} Q`} />
            <select className="ch-select" value={channelOf(f) || ''} onChange={(e) => editFilter(i, 'ch', e.target.value || undefined)} aria-label={`Filter ${i + 1} ear`} title="Both ears, or only left / right">
              <option value="">L+R</option>
              <option value="L">L</option>
              <option value="R">R</option>
            </select>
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
      </Card>

      {filters.some((f) => f.enabled !== false) && (() => {
        // Headroom: perbandingan pre-amp auto (selamat) vs semasa, + ramalan clipping untuk fail audio
        const peak = eqPeakBoostDb(filters)
        const auto = calcPreamp(filters)
        const row = (label, pa) => {
          const net = peak + pa // boost bersih selepas pre-amp (kes terburuk di frekuensi puncak)
          const pred = trackPeak === null ? null : trackPeak + net
          return (
            <tr key={label}>
              <td>{label}</td>
              <td>{pa.toFixed(1)} dB</td>
              <td className={net > 0.05 ? 'neg' : 'pos'}>{net > 0.05 ? `+${net.toFixed(1)}` : net.toFixed(1)} dB</td>
              <td className={pred !== null && pred > 0 ? 'neg' : ''}>{pred === null ? '—' : `${pred.toFixed(1)} dBFS${pred > 0 ? ' ⚠ clips' : ''}`}</td>
            </tr>
          )
        }
        return (
          <Card title="Headroom" className="headroom">
            <table className="manage compare" aria-label="Pre-amp and clipping comparison">
              <thead><tr><th scope="col">Pre-amp</th><th scope="col">Value</th><th scope="col" title="Largest remaining boost at the filter peak">Net boost</th><th scope="col" title="Track peak + net boost, worst case">Predicted peak</th></tr></thead>
              <tbody>
                {row('Auto (safe)', auto)}
                {Math.abs(preamp - auto) > 0.05 && row('Current', preamp)}
                {row('None (0 dB)', 0)}
              </tbody>
            </table>
            <div className="row">
              <button className="mini-btn" onClick={analyzeTrack} disabled={analyzing || !fileRef.current} title={fileRef.current ? 'Measure the loaded track’s peak level' : 'Load an audio file in Audition first'}>
                {analyzing ? 'Analyzing…' : trackPeak === null ? 'Check clipping on loaded track' : `Track peak ${trackPeak.toFixed(1)} dBFS — re-check`}
              </button>
            </div>
            <p className="hint">Worst case assumes the track is at its peak level exactly where the EQ boosts most.</p>
          </Card>
        )
      })()}

      {deviceConstraints && filters.length > 0 && (() => {
        const maxG = deviceConstraints.maxGain ?? 12
        const maxF = deviceConstraints.maxFilters ?? 10
        const overGain = filters.filter((f) => f.enabled !== false && Math.abs(f.gain) > maxG)
        const overCount = enabledCount > maxF
        if (!overGain.length && !overCount) return null
        return (
          <p className="warn-msg">
            ⚠ Headroom {deviceConstraints.model || 'device'}: {overCount ? `max ${maxF} bands — reduce filters; ` : ''}
            {overGain.length > 0 ? `${overGain.length} filter(s) exceed ±${maxG}dB (${overGain.map((f) => `${f.gain > 0 ? '+' : ''}${f.gain}dB@${Math.round(f.freq)}Hz`).join(', ')}) — Push will be refused until you lower them` : ''}
          </p>
        )
      })()}

      <Card title="Audition" className="playback">
        <div className="row">
          <select value={source} onChange={(e) => { stopAll(); setSource(e.target.value) }} aria-label="Audio source">
            <option value="pink">Pink noise</option>
            <option value="tone">Tone</option>
            <option value="sweep">Sweep</option>
            <option value="file">Audio file</option>
          </select>
          <button className="primary" onClick={play}>{playing ? '■ Stop' : '▶ Play'}</button>
          {!blindRunning && (
            <button
              className={ab === 'B' ? 'primary' : ''}
              onClick={startStopAb}
              title="Compare original (A) and EQ'd (B) while playing"
            >
              {ab === null ? 'A/B compare' : '■ Stop A/B'}
            </button>
          )}
          {!blindRunning && ab !== null && (
            <button className="primary" onClick={() => setAb(ab === 'A' ? 'B' : 'A')} title="Toggle between original (A) and EQ'd (B)">
              {ab === 'A' ? '▶ A: Original' : '▶ B: With EQ'}
            </button>
          )}
        </div>
        {blindRunning
          ? <p className="warn-msg" role="status">Blind test running — switch “Option 1 / 2” in Tools → Blind A/B. Levels are matched automatically.</p>
          : (
            <label className="chk" style={{ marginTop: 6 }} title="Raises or lowers the bypassed (A) signal to the average level of the EQ'd (B) signal, so the louder one doesn't sound better">
              <input type="checkbox" checked={levelMatch} onChange={(e) => setLevelMatch(e.target.checked)} /> Level-match A/B ({eqMeanDb(filters, preamp) >= 0 ? '+' : ''}{eqMeanDb(filters, preamp).toFixed(1)} dB)
            </label>
          )}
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
      </Card>
      {status && <p className="status" role="status">{status}</p>}
    </div>
  )
}
