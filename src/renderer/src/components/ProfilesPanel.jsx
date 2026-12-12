import React, { useState } from 'react'
import { cleanOutputLabel } from '../profiles'

// Profil EQ per peranti dengan auto-switch. Logik padanan ada dalam profiles.js / hooks/useAutoProfiles.js.
export default function ProfilesPanel({ profiles, activeId, autoSwitch, onAutoSwitch, ctx, deviceModel, hasEq, onSave, onApply, onDelete, onUpdate }) {
  const [name, setName] = useState('')
  const [match, setMatch] = useState('')
  const suggestion = deviceModel || cleanOutputLabel(ctx.output)

  const save = () => {
    const n = name.trim()
    if (!n) return
    onSave(n, match.trim() || suggestion)
    setName('')
    setMatch('')
  }

  return (
    <div className="profiles-panel">
      <p className="hint">
        Save the current EQ with a text to match. When Windows’ default output (or a connected dongle) contains that text, IEMunity loads the profile for you.
      </p>
      <p className="hint" role="status">
        Output now: <strong>{cleanOutputLabel(ctx.output) || '—'}</strong>
        {ctx.hid.length > 0 && <> · USB: {ctx.hid.join(', ')}</>}
        {!ctx.labelsAvailable && <> · Windows is hiding output names, so only USB dongles can trigger a switch.</>}
      </p>
      <div className="row">
        <input type="text" value={name} placeholder="Profile name (e.g. Desk — Dawn Pro)" aria-label="Profile name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
      </div>
      <div className="row">
        <input type="text" value={match} placeholder={suggestion ? `Match text — default: ${suggestion}` : 'Match text (part of the device name)'} aria-label="Device match text" onChange={(e) => setMatch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
        <button className="primary" disabled={!name.trim() || !hasEq} onClick={save} title={hasEq ? '' : 'Create some EQ filters first'}>Save profile</button>
      </div>
      <label className="chk" style={{ marginTop: 6 }}>
        <input type="checkbox" checked={autoSwitch} onChange={(e) => onAutoSwitch(e.target.checked)} /> Switch profile automatically when the device changes
      </label>
      {profiles.length > 0 && (
        <ul className="quick-list profile-list" data-no-translate>
          {profiles.map((p) => (
            <li key={p.id} className={p.id === activeId ? 'profile-item active' : 'profile-item'}>
              <div className="profile-head">
                <button className="model-btn" onClick={() => onApply(p)} title="Load this profile now">
                  <span className="mname">{p.id === activeId ? '● ' : ''}{p.name} ({p.filters.length}F)</span>
                  <span className="rm" role="button" aria-label={`Delete profile ${p.name}`} onClick={(e) => { e.stopPropagation(); onDelete(p.id) }}>×</span>
                </button>
              </div>
              <div className="row">
                <input type="text" value={p.match} placeholder="match text" aria-label={`Match text for ${p.name}`} onChange={(e) => onUpdate(p.id, { match: e.target.value })} />
                <label className="chk" title="Also write this EQ to Equalizer APO when the profile loads">
                  <input type="checkbox" checked={p.applyApo} onChange={(e) => onUpdate(p.id, { applyApo: e.target.checked })} /> APO
                </label>
                <label className="chk" title="Also write this EQ to the connected dongle when the profile loads (the dongle's current EQ is backed up first, and nothing is written if it already holds this EQ)">
                  <input type="checkbox" checked={p.pushToDevice === true} onChange={(e) => onUpdate(p.id, { pushToDevice: e.target.checked })} /> Dongle
                </label>
              </div>
            </li>
          ))}
        </ul>
      )}
      {profiles.length === 0 && <p className="hint">No profiles yet.</p>}
    </div>
  )
}
