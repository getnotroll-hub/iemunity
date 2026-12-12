import React, { useEffect, useState } from 'react'
import { warn } from '../log'

// Laman squig.link tambahan: pengguna tampal alamat https laman yang menerbitkan phone_book.json format squig.link.
// Laman hanya ditambah selepas buku telefonnya berjaya dimuat turun dan diparse oleh proses utama.
export default function CustomSquigSites({ onChanged }) {
  const [sites, setSites] = useState([])
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = () => Promise.resolve(window.api?.squigSitesList?.())
    .then((r) => { if (Array.isArray(r)) setSites(r) })
    .catch((e) => warn('squig-sites-list', e))
  useEffect(() => { load() }, [])

  const add = async () => {
    const v = url.trim()
    if (!v) return
    setBusy(true)
    setMsg('Checking the site…')
    try {
      const r = await window.api.squigSiteAdd(v)
      setUrl('')
      setMsg(`Added “${r.name}” — ${r.models} models. They appear in the Database after the index reloads.`)
      await load()
      if (onChanged) await onChanged()
    } catch (e) {
      setMsg(`Could not add the site: ${e.message}`)
    }
    setBusy(false)
  }

  const remove = async (name) => {
    setBusy(true)
    try {
      await window.api.squigSiteRemove(name)
      setMsg(`Removed “${name}”`)
      await load()
      if (onChanged) await onChanged()
    } catch (e) {
      setMsg(`Could not remove: ${e.message}`)
    }
    setBusy(false)
  }

  return (
    <div className="custom-squig">
      <p className="hint">Add another squig.link-style measurement site (https address). It is checked before it is saved. Built-in sites are always included.</p>
      <div className="row">
        <input type="text" value={url} placeholder="https://example.squig.link/" aria-label="Site address" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <button disabled={busy || !url.trim()} onClick={add}>Add site</button>
      </div>
      {sites.length > 0 && (
        <ul className="quick-list" data-no-translate>
          {sites.map((s) => (
            <li key={s.name}>
              <button className="model-btn" disabled title={s.url}>
                <span className="mname">{s.name} · {s.url}</span>
                <span className="rm" role="button" aria-label={`Remove ${s.name}`} onClick={() => !busy && remove(s.name)}>×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="hint" role="status">{msg}</p>}
    </div>
  )
}
