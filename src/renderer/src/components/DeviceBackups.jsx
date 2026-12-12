import React, { useEffect, useState } from 'react'
import { warn } from '../log'
import Card from './Card'

// Sandaran / pulihan EQ dongle. Sandaran automatik (sebelum setiap Push) disimpan dalam folder data aplikasi.
export default function DeviceBackups({ canRead, autoBackup, onAutoBackup, tick, onBackupToFile, onRestoreFromFile, onRestoreEntry }) {
  const [list, setList] = useState([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    Promise.resolve(window.api?.deviceBackupList?.()).then((r) => { if (live && Array.isArray(r)) setList(r) }).catch((e) => warn('device-backup-list', e))
    return () => { live = false }
  }, [tick])

  const run = async (fn) => {
    setBusy(true)
    try { await fn() } finally { setBusy(false) }
  }

  return (
    <Card title="Dongle backup" className="device-backups">
      <label className="chk" title={canRead ? '' : 'This dongle cannot be read back, so its EQ cannot be backed up automatically'}>
        <input type="checkbox" checked={autoBackup} disabled={!canRead} onChange={(e) => onAutoBackup(e.target.checked)} /> Back up the dongle’s EQ automatically before every Push
      </label>
      <div className="row">
        <button disabled={busy || !canRead} onClick={() => run(onBackupToFile)} title={canRead ? '' : 'This dongle cannot be read back'}>⬇ Back up dongle EQ to file…</button>
        <button disabled={busy} onClick={() => run(onRestoreFromFile)}>⬆ Restore from file…</button>
      </div>
      {list.length > 0 && (
        <>
          <p className="mini-label">Automatic backups (newest first)</p>
          <ul className="quick-list" data-no-translate>
            {list.slice(0, 8).map((b) => (
              <li key={b.file}>
                <button className="model-btn" disabled={busy} onClick={() => run(() => onRestoreEntry(b))} title="Write this backup to the connected dongle">
                  <span className="mname">{b.savedAt ? new Date(b.savedAt).toLocaleString() : b.file} · {b.count}F{b.model ? ` · ${b.model}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="row"><button onClick={() => window.api?.deviceBackupFolder?.().catch((e) => warn('open backup folder', e))}>Open backup folder</button></div>
        </>
      )}
      {list.length === 0 && <p className="hint">No automatic backups yet. One is made each time you Push to a dongle that can be read back.</p>}
    </Card>
  )
}
