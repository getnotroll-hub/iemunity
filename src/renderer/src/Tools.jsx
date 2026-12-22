import React, { useState, useRef, useCallback } from 'react'
import { graphicEqToText, eqToAutoEqParametric, eqToSquigParametric, eqToEqualizerApo, hasChannelFilters } from './dsp'
import { parseAnyEq } from './eqImport'
import { buildFirTaps, encodeWavFloat32, firConfigLine, FIR_RATE } from './firExport'
import { hearingBalanceFilters } from './channelMatch'

const NO_CHANNELS = 'This format cannot hold separate left and right filters — export for Equalizer APO, or set the filters to L+R'

// ── Universal EQ format export/import ──
// Squig.link / AutoEq / Wavelet / Peace format (.parametric / txt)

// (fungsi eksport format dipindah ke dsp.js supaya boleh diuji unit)
export { eqToSquigParametric, eqToEqualizerApo }

export function UniversalEqPanel({ filters, preamp, onFiltersFromDevice }) {
  const [msg, setMsg] = useState('')
  const exportUniversal = async () => {
    if (!window.api) return
    if (hasChannelFilters(filters)) { setMsg(NO_CHANNELS); return }
    const txt = eqToSquigParametric(filters, preamp)
    await window.api.saveText('eq.parametric', txt)
  }

  // Import: AutoEq / Poweramp / Neutron / squig.link / Equalizer APO config.txt / GraphicEQ (Wavelet, JamesDSP) / JSON IEMunity
  const importUniversal = async () => {
    if (!window.api) return
    let raw
    try { raw = await window.api.loadPreset() } catch (e) { setMsg(`Import failed: ${e.message}`); return }
    if (!raw) return
    try {
      const r = parseAnyEq(raw)
      if (!r.filters.length) { setMsg(r.note); return }
      onFiltersFromDevice(r.filters, r.preamp)
      setMsg(`Imported ${r.note}`)
    } catch (e) {
      setMsg(`Import failed: ${e.message}`)
    }
  }

  return (
    <>
      <div className="row">
        <button onClick={exportUniversal}>⬇ Export universal EQ (.parametric)</button>
        <button onClick={importUniversal}>⬆ Import EQ file…</button>
      </div>
      <p className="hint">Import reads AutoEq, Poweramp, Neutron, squig.link, Equalizer APO <code>config.txt</code>, Wavelet / JamesDSP <code>GraphicEQ</code> (fitted to filters) and IEMunity JSON.</p>
      {msg && <p className="hint" role="status">{msg}</p>}
    </>
  )
}

// ── Equalizer APO export: config.txt untuk PC-wide EQ ──
// APO filter type names: PK (peaking), LSC (low shelf), HSC (high shelf)
// NOT "LSQ"/"HSQ" — APO akan baca sebagai PK (default) kalau nama salah

export function ApoExport({ filters, preamp }) {
  const [firMsg, setFirMsg] = useState('')
  // FIR (fasa linear): WAV impulse response yang dimuatkan oleh `Convolution:` dalam config.txt Equalizer APO
  const exportFir = async () => {
    if (!window.api?.saveBinary) return
    const active = filters.filter((f) => f.enabled !== false)
    if (!active.length) { setFirMsg('Create some EQ filters first'); return }
    if (hasChannelFilters(active)) { setFirMsg(NO_CHANNELS); return }
    const taps = buildFirTaps(filters, preamp, { taps: 4096 })
    const wav = encodeWavFloat32(taps, FIR_RATE)
    const name = 'iemunity-fir.wav'
    let ok = false
    try { ok = await window.api.saveBinary(name, wav) } catch (e) { setFirMsg(`Could not save the file: ${e.message}`); return }
    if (ok) setFirMsg(`Saved ${name}. Put it in the Equalizer APO config folder, then add the line “${firConfigLine(name)}” to config.txt (instead of, or in addition to, the Include line). Linear-phase, ${taps.length} taps, 48 kHz.`)
  }
  const exportApo = async () => {
    if (!window.api) return
    const active = filters.filter((f) => f.enabled !== false)
    if (!active.length) { alert('No active EQ filters to export'); return }
    const txt = eqToEqualizerApo(filters, preamp)
    let ok = false
    try { ok = await window.api.saveText('config.txt', txt) } catch (e) { alert(`Could not save the file: ${e.message}`); return }
    if (ok) alert(
      `config.txt exported — ${active.length} filters\n\n` +
      `HOW TO USE:\n` +
      `1. Install Equalizer APO (free): sourceforge.net/projects/equalizerapo\n` +
      `2. Restart PC after install\n` +
      `3. Open "Configuration Editor" → File → Open → select this config.txt\n\n` +
      `Now ALL PC audio (Spotify, YouTube, games) uses your EQ.`
    )
  }

  return (
    <>
      <div className="row">
        <button onClick={exportApo}>🖥 Export Equalizer APO (PC-wide EQ)</button>
        <button onClick={exportFir} title="Linear-phase FIR (WAV) — same response, no phase shift. Load it with a Convolution line in config.txt">🌊 Export linear-phase FIR (WAV)</button>
      </div>
      {firMsg && <p className="hint" role="status">{firMsg}</p>}
    </>
  )
}

// ── Equalizer APO: terapkan terus (tanpa salin fail manual) ──
export function ApoApply({ filters, preamp }) {
  const [info, setInfo] = useState(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState(false)
  const active = filters.filter((f) => f.enabled !== false)

  const detect = () => {
    if (!window.api?.apoDetect) return
    window.api.apoDetect().then(setInfo).catch((e) => setMsg(e.message))
  }
  React.useEffect(detect, [])

  const apply = async (quiet) => {
    if (!window.api?.apoApply) return
    setBusy(true)
    try {
      await window.api.apoApply(eqToEqualizerApo(filters, preamp))
      if (!quiet) setMsg('Applied — all PC audio now uses this EQ')
      detect()
    } catch (e) {
      setMsg(e.message)
      setLive(false)
    }
    setBusy(false)
  }
  const off = async () => {
    setBusy(true)
    try { await window.api.apoDisable(); setMsg('EQ switched off in Equalizer APO'); setLive(false); detect() } catch (e) { setMsg(e.message) }
    setBusy(false)
  }

  // sinkron langsung: tulis semula 0.7s selepas edit terakhir
  React.useEffect(() => {
    if (!live) return undefined // semua penapis dimatikan pun mesti ditulis — kalau tidak APO kekal dengan EQ lama
    const t = setTimeout(() => apply(true), 700)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, filters, preamp])

  if (!info) return null
  if (!info.found) return <p className="hint">{info.reason}. Install Equalizer APO to apply EQ system-wide with one click.</p>
  return (
    <div className="apoapply">
      <p className="hint">Found at <code>{info.dir}</code>{info.active ? ' · EQ currently on' : ''}.</p>
      <div className="row">
        <button className="primary" disabled={busy || !active.length} onClick={() => apply(false)} title={active.length ? '' : 'Create some EQ filters first'}>⚡ Apply to Equalizer APO</button>
        <button disabled={busy || !info.active} onClick={off}>Turn off</button>
      </div>
      <label className="chk" style={{ marginTop: 6 }}>
        <input type="checkbox" checked={live} disabled={!active.length && !live} onChange={(e) => setLive(e.target.checked)} /> Keep in sync while I edit
      </label>
      {msg && <p className="hint" role="status">{msg}</p>}
    </div>
  )
}

// ── Eksport satu-klik: semua format pemain/EQ popular ──
export function buildProfiles(filters, preamp) {
  const active = filters.filter((f) => f.enabled !== false)
  return [
    { id: 'autoeq', file: 'ParametricEQ.txt', label: 'AutoEQ · Poweramp · Neutron', hint: 'Parametric text (PK/LSC/HSC)', text: eqToAutoEqParametric(filters, preamp) },
    { id: 'graphic', file: 'GraphicEQ.txt', label: 'Wavelet · JamesDSP (Android)', hint: 'GraphicEQ, 127 bands', text: graphicEqToText(filters, preamp) },
    { id: 'apo', file: 'config.txt', label: 'Equalizer APO · Peace (Windows)', hint: 'PC-wide EQ config', text: eqToEqualizerApo(filters, preamp) },
    { id: 'squig', file: 'squig.link-parametric.txt', label: 'squig.link / universal', hint: 'Parametric text (LSQ/HSQ)', text: eqToSquigParametric(filters, preamp) },
    { id: 'json', file: 'filters.json', label: 'IEMunity JSON', hint: 'Filters + pre-amp', text: JSON.stringify({ preamp, filters: active.map(({ type, freq, gain, q, ch }) => ({ type, freq, gain, q, ch })) }, null, 2) }
  ]
}

export function ExportProfiles({ filters, preamp, curveName }) {
  const [msg, setMsg] = useState('')
  const active = filters.filter((f) => f.enabled !== false)
  // format tanpa saluran dikeluarkan daripada senarai bila EQ ada filter per telinga (bukan dibuang senyap)
  const split = hasChannelFilters(filters)
  const profiles = buildProfiles(filters, preamp).filter((p) => !split || p.id === 'apo' || p.id === 'json')
  const base = (curveName || 'EQ').replace(/[<>:"/\\|?*]/g, '_')

  const saveAll = async () => {
    if (!window.api?.saveFiles) return
    let r
    try { r = await window.api.saveFiles(`${base} EQ`, profiles.map((p) => ({ name: p.file, text: p.text }))) } catch (e) { setMsg(`Could not save the files: ${e.message}`); return }
    setMsg(r ? `Saved ${r.count} profiles to ${r.dir}` : '')
  }
  const saveOne = async (p) => {
    if (!window.api) return
    const ok = await window.api.saveText(`${base} - ${p.file}`, p.text)
    if (ok) setMsg(`Saved ${p.file}`)
  }

  return (
    <div className="exportprofiles">
      <div className="row">
        <button className="primary" onClick={saveAll} disabled={!active.length} title={active.length ? '' : 'Create some EQ filters first'}>⬇ Export all formats to folder…</button>
      </div>
      {split && <p className="hint">Only formats that keep separate left and right filters are listed.</p>}
      <ul className="quick-list">
        {profiles.map((p) => (
          <li key={p.id} className="export-item">
            <span className="mname" title={p.hint}>{p.label}<span className="export-hint"> — {p.hint}</span></span>
            <button className="mini-btn" disabled={!active.length} onClick={() => saveOne(p)}>Save</button>
          </li>
        ))}
      </ul>
      {msg && <p className="hint" role="status">{msg}</p>}
    </div>
  )
}

// ── Crossover simulation: gabung 2 IEM (sub-bass dari A, sisanya dari B) ──
export function CrossoverSim({ curves, onResult }) {
  const [lowSrc, setLowSrc] = useState('')
  const [highSrc, setHighSrc] = useState('')
  const [xoFreq, setXoFreq] = useState(400)

  const simulate = () => {
    const a = curves.find((c) => c.name === lowSrc)
    const b = curves.find((c) => c.name === highSrc)
    if (!a || !b || a === b) return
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
    // align B ke A @ 1kHz, lepas tu blend dengan lowpass/highpass slope (4th order = 24dB/oct)
    const align = interp(a.points, 1000) - interp(b.points, 1000)
    const slope = 4 // octaves
    const points = a.points.map(([f, v]) => {
      const oct = Math.log2(f / xoFreq)
      const lowWeight = 1 / (1 + Math.pow(10, oct * slope / 2))   // lowpass gain
      const bv = interp(b.points, f) + align
      return [f, v * lowWeight + bv * (1 - lowWeight)]
    })
    onResult({ name: `XO: ${lowSrc} sub + ${highSrc}`, points })
  }

  return (
    <div className="crossover">
      <p className="hint">Blend sub-bass from one IEM with the rest of another IEM's tuning.</p>
      <div className="row">
        <select aria-label="Low/bass source" value={lowSrc} onChange={(e) => setLowSrc(e.target.value)}>
          <option value="">Low/bass source…</option>
          {curves.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </select>
      </div>
      <div className="row">
        <select aria-label="High/mids source" value={highSrc} onChange={(e) => setHighSrc(e.target.value)}>
          <option value="">High/mids source…</option>
          {curves.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </select>
      </div>
      <div className="row">
        <label>Crossover @ {xoFreq}Hz
          <input type="range" min="80" max="2000" step="20" value={xoFreq} onChange={(e) => setXoFreq(+e.target.value)} />
        </label>
        <button className="primary" onClick={simulate} disabled={!lowSrc || !highSrc || lowSrc === highSrc}>Simulate</button>
      </div>
    </div>
  )
}

// ── Hearing test: sweep tone, user tekan bila tak dengar → save profile ──
export function HearingTest({ onProfileSave, ears = {}, onEarsChange, onBalance }) {
  const [ear, setEar] = useState('both') // both | L | R
  const panRef = useRef(null)
  const [running, setRunning] = useState(false)
  const [freq, setFreq] = useState(1000)
  // level in dB attenuation: 0 = reference (kuat), -60 = sangat senyap
  const [levelDb, setLevelDb] = useState(-20)
  const [thresholds, setThresholds] = useState({})
  const ctxRef = useRef(null)
  const oscRef = useRef(null)
  const gainRef = useRef(null)

  const REF_GAIN = 0.5
  const gainFromDb = (db) => REF_GAIN * Math.pow(10, db / 20)

  const stopTone = () => {
    if (oscRef.current) {
      try { oscRef.current.stop() } catch (_) {}
      oscRef.current = null
      gainRef.current = null
    }
    setRunning(false)
  }

  const playTone = () => {
    stopTone()
    const ctx = ctxRef.current || new (window.AudioContext || window.webkitAudioContext)()
    ctxRef.current = ctx
    if (ctx.state === 'suspended') ctx.resume()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    gain.gain.value = gainFromDb(levelDb)
    osc.frequency.value = freq
    const pan = ctx.createStereoPanner()
    pan.pan.value = panOf(ear)
    panRef.current = pan
    osc.connect(gain)
    gain.connect(pan)
    pan.connect(ctx.destination)
    osc.start()
    oscRef.current = osc
    gainRef.current = gain
    setRunning(true)
  }

  const panOf = (e) => (e === 'L' ? -1 : e === 'R' ? 1 : 0)
  const setEarLive = (e) => {
    setEar(e)
    if (panRef.current) panRef.current.pan.value = panOf(e)
  }
  const markEar = () => {
    const band = nearestBand(freq)
    onEarsChange({ ...ears, [ear]: { ...ears[ear], [band]: levelDb } })
  }
  const balance = hearingBalanceFilters(ears)

  const setFreqLive = (f) => {
    setFreq(f)
    if (oscRef.current) oscRef.current.frequency.value = f
  }

  const setLevelLive = (db) => {
    setLevelDb(db)
    if (gainRef.current) gainRef.current.gain.value = gainFromDb(db)
  }

  const markThreshold = (band, level) => {
    setThresholds((t) => ({ ...t, [band]: level }))
  }

  // snap freq ke band terdekat supaya profile keys match band buttons
  const nearestBand = (f) => {
    return bands.reduce((a, b) => Math.abs(b - f) < Math.abs(a - f) ? b : a)
  }

  const saveProfile = () => {
    onProfileSave(thresholds)
    stopTone()
  }

  const bands = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

  return (
    <div className="hearing">
      <p className="hint">Play tone → lower the level until just audible → "Mark". Test each band (click band buttons). Use headphones at moderate volume in a quiet room.</p>
      <div className="row">
        <button className="primary" onClick={running ? stopTone : playTone}>{running ? '■ Stop' : '▶ Test tone'}</button>
        <label>Freq: {Math.round(freq)}Hz
          <input type="range" min="20" max="18000" value={freq} onChange={(e) => setFreqLive(+e.target.value)} />
        </label>
        <label>Level: {levelDb === 0 ? '0 dB (max)' : `${levelDb} dB`}
          <input type="range" min="-100" max="0" step="1" value={levelDb} onChange={(e) => setLevelLive(+e.target.value)} />
        </label>
      </div>
      <label className="tb-inline">Ear
        <select aria-label="Ear to test" value={ear} onChange={(e) => setEarLive(e.target.value)} style={{ flex: 'none' }}>
          <option value="both">Both ears</option>
          <option value="L">Left ear</option>
          <option value="R">Right ear</option>
        </select>
      </label>
      <div className="hearing-bands">
        {bands.map((b) => (
          <button key={b} className={Math.round(freq) === b ? 'band-btn active' : 'band-btn'} onClick={() => setFreqLive(b)}>
            {b >= 1000 ? `${b / 1000}k` : b}
            {ear !== 'both' && ears[ear]?.[b] !== undefined && <span className="th"> {ears[ear][b]} dB</span>}
            {ear === 'both' && thresholds[b] !== undefined && <span className="th"> {['normal', 'mild', 'moderate', 'severe', 'N/A'][thresholds[b]] || thresholds[b]}</span>}
          </button>
        ))}
      </div>
      {ear !== 'both' && (
        <div className="row">
          <button className="primary" onClick={markEar}>Mark this level for this ear</button>
          <button onClick={() => onEarsChange({})} disabled={!ears.L && !ears.R}>Clear ear results</button>
        </div>
      )}
      {(ears.L || ears.R) && (
        <>
          <div className="row">
            <button onClick={() => onBalance(balance)}>⚖ Apply L/R balance EQ</button>
          </div>
          <p className="hint">{balance.length
            ? `${balance.length} band(s) differ between your ears. Only the more sensitive ear is turned down (6 dB at most).`
            : 'No band from 125 Hz to 8 kHz differs by 3 dB or more between your ears yet (test the same bands on both).'} This is not a medical hearing test — if one ear is clearly weaker, see a professional.</p>
        </>
      )}
      {ear === 'both' && <div className="row">
        <select aria-label="Mark threshold for current frequency" defaultValue="" onChange={(e) => { if (e.target.value) { markThreshold(nearestBand(freq), +e.target.value); e.target.value = '' } }}>
          <option value="">Mark threshold for current freq…</option>
          <option value="0">Normal (0)</option>
          <option value="1">Mild loss (+10dB needed)</option>
          <option value="2">Moderate (+20dB)</option>
          <option value="3">Severe (+40dB)</option>
          <option value="4">Not audible</option>
        </select>
        <button onClick={saveProfile} disabled={!Object.keys(thresholds).length}>💾 Save hearing profile</button>
      </div>}
    </div>
  )
}
