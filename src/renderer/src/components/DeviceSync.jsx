import React, { useMemo } from 'react'
import { compareEq, describeSync } from '../eqCompare'

// Status sinkron: EQ yang terakhir ditarik/ditolak ke peranti vs EQ dalam aplikasi sekarang.
export default function DeviceSync({ snapshot, current, maxFilters, onSaveProfile, onLoadSnapshot }) {
  const cmp = useMemo(
    () => (snapshot ? compareEq({ filters: snapshot.filters, preamp: snapshot.preamp }, current) : null),
    [snapshot, current]
  )
  if (!snapshot) return <p className="hint">Device sync: nothing pulled or pushed yet in this session.</p>
  const when = new Date(snapshot.at).toLocaleTimeString()
  // snapshot = A (apa yang ada pada peranti), current = B (apa yang ada dalam app)
  return (
    <div className="device-sync" role="status">
      <p className="hint">
        Last {snapshot.kind} {when}{snapshot.model ? ` · ${snapshot.model}` : ''} ({snapshot.filters.length} filters, pre-amp {(snapshot.preamp || 0).toFixed(1)} dB)
      </p>
      <p className={cmp.inSync || cmp.sameResponse ? 'hint' : 'warn-msg'}>{describeSync(cmp, maxFilters)}</p>
      <div className="row">
        {snapshot.kind === 'pulled' && <button onClick={onLoadSnapshot} disabled={cmp.inSync}>Load device EQ into the editor</button>}
        <button onClick={onSaveProfile}>Save device EQ as profile</button>
      </div>
    </div>
  )
}
