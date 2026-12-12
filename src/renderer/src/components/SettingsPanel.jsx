import React, { useEffect, useState } from 'react'
import { getLog } from '../log'

// Tetapan aplikasi (proses utama): tutup-ke-tray, hotkey global; plus maklumat versi/build dan log diagnostik.
export default function SettingsPanel({ appInfo }) {
  const [s, setS] = useState(null)
  const [msg, setMsg] = useState('')
  const [showLog, setShowLog] = useState(false)

  useEffect(() => {
    Promise.resolve(window.api?.settingsGet?.()).then((r) => { if (r) setS(r) }).catch((e) => setMsg(`Could not read settings: ${e.message}`))
  }, [])

  const set = async (patch) => {
    try {
      const r = await window.api.settingsSet(patch)
      setS((prev) => ({ ...prev, ...r.settings }))
      const bits = []
      if (patch.hotkeys === true) bits.push(r.failedHotkeys.length ? `Could not register: ${r.failedHotkeys.join(', ')} (another app may use them)` : 'Global hotkeys on')
      if (patch.closeToTray === true && !r.trayActive) bits.push('Tray icon could not be created')
      setMsg(bits.join(' · '))
    } catch (e) {
      setMsg(`Could not save settings: ${e.message}`)
    }
  }

  if (!window.api?.settingsGet) return <p className="hint">App settings are available in the desktop app only.</p>
  return (
    <div className="appsettings">
      {s && (
        <>
          <label className="chk">
            <input type="checkbox" checked={s.closeToTray} onChange={(e) => set({ closeToTray: e.target.checked })} /> Keep running in the tray when I close the window
          </label>
          <label className="chk" style={{ marginTop: 4 }}>
            <input type="checkbox" checked={s.hotkeys} onChange={(e) => set({ hotkeys: e.target.checked })} /> Global hotkeys (work while another app is in front)
          </label>
          <ul className="hint" style={{ margin: '4px 0 0 18px', padding: 0 }}>
            {(s.hotkeyList || []).map((h) => (
              <li key={h.accel}><kbd>{h.accel.replace('CommandOrControl', 'Ctrl')}</kbd> — {({ 'toggle-eq': 'toggle system EQ (Equalizer APO)', 'next-profile': 'next profile', 'prev-profile': 'previous profile' })[h.action]}</li>
            ))}
          </ul>
        </>
      )}
      {msg && <p className="hint" role="status">{msg}</p>}
      {appInfo && (
        <p className="hint">
          IEMunity v{appInfo.version}{appInfo.portable ? ' · portable build (no auto-update)' : ''}{appInfo.packaged ? '' : ' · development'}
        </p>
      )}
      <div className="row">
        <button onClick={() => setShowLog((v) => !v)}>{showLog ? 'Hide' : 'Show'} diagnostics log</button>
      </div>
      {showLog && (
        <pre className="diag-log" style={{ maxHeight: 140, overflow: 'auto', fontSize: 11, whiteSpace: 'pre-wrap' }}>
          {getLog().join('\n') || 'No warnings recorded in this session.'}
          {appInfo?.logFile ? `\n\nMain-process log file: ${appInfo.logFile}` : ''}
        </pre>
      )}
    </div>
  )
}
