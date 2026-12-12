import React, { useState } from 'react'
import { buildRigCompensation } from '../dsp'

// Kalibrasi kompensasi rig daripada ukuran sebenar: pilih DUA lengkung bagi model yang SAMA — satu pada 5128, satu pada 711.
export default function RigCompPanel({ curves, rigComp, onSave, onClear }) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [msg, setMsg] = useState('')
  const usable = curves.filter((c) => Array.isArray(c.points) && c.points.length > 1)

  const build = () => {
    const ca = usable.find((c) => (c.id || c.name) === a)
    const cb = usable.find((c) => (c.id || c.name) === b)
    if (!ca || !cb || ca === cb) { setMsg('Pick two different curves.'); return }
    const points = buildRigCompensation(ca.points, cb.points)
    if (!points) { setMsg('These curves do not overlap enough (need at least two octaves in common).'); return }
    const peak = Math.max(...points.map((p) => Math.abs(p[1])))
    onSave({ name: `${ca.name} − ${cb.name}`, points, createdAt: new Date().toISOString() })
    setMsg(`Saved. Largest difference between the rigs: ${peak.toFixed(1)} dB.`)
  }

  return (
    <div className="rigcomp">
      <p className="hint">
        AutoEQ across rigs normally uses a rough built-in estimate (≈ ±4 dB). If you have the <em>same IEM</em> measured on both a 5128 and a 711,
        add both to the graph and build your own compensation from them.
      </p>
      <div className="row">
        <label className="tb-inline">5128
          <select value={a} onChange={(e) => setA(e.target.value)} aria-label="Measurement on the 5128 rig">
            <option value="">— curve —</option>
            {usable.map((c) => <option key={c.id || c.name} value={c.id || c.name}>{c.name}</option>)}
          </select>
        </label>
      </div>
      <div className="row">
        <label className="tb-inline">711&nbsp;
          <select value={b} onChange={(e) => setB(e.target.value)} aria-label="Measurement on the 711 rig">
            <option value="">— curve —</option>
            {usable.map((c) => <option key={c.id || c.name} value={c.id || c.name}>{c.name}</option>)}
          </select>
        </label>
        <button disabled={!a || !b} onClick={build}>Build</button>
      </div>
      {rigComp && (
        <div className="row">
          <span className="hint" style={{ margin: 0 }}>Active: <strong>{rigComp.name}</strong></span>
          <button onClick={onClear}>Use built-in estimate</button>
        </div>
      )}
      {msg && <p className="hint" role="status">{msg}</p>}
    </div>
  )
}
