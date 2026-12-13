import React, { useState } from 'react'
import { averageCurves } from '../average'

// Pilih dua atau lebih lengkung → tambah purata sebagai lengkung baharu.
export default function AverageCurves({ curves, onAdd }) {
  const [picked, setPicked] = useState([])
  const [msg, setMsg] = useState('')
  const chosen = curves.filter((c) => picked.includes(c.id || c.name))

  const run = () => {
    const r = averageCurves(chosen)
    if (r.error) { setMsg(r.error); return }
    const name = `Average: ${chosen[0].name}${chosen.length > 1 ? ` +${chosen.length - 1}` : ''}`
    onAdd({ name, rig: r.rig, source: 'average', points: r.points })
    setMsg('')
  }

  return (
    <div className="average">
      <p className="hint">Combine measurements of the same IEM from different sources or units. Curves are aligned at 1 kHz.</p>
      {curves.length < 2 ? <p className="hint">Add at least two curves to the graph first.</p> : (
        <>
          <ul className="quick-list" data-no-translate>
            {curves.map((c) => {
              const id = c.id || c.name
              return (
                <li key={id}>
                  <label className="chk">
                    <input type="checkbox" checked={picked.includes(id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, id] : p.filter((x) => x !== id)))} /> {c.name}
                  </label>
                </li>
              )
            })}
          </ul>
          <div className="row"><button className="primary" disabled={chosen.length < 2} onClick={run}>Add average</button></div>
        </>
      )}
      {msg && <p className="warn-msg" role="status">{msg}</p>}
    </div>
  )
}
