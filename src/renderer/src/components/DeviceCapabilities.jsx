import React from 'react'
import { deviceRows } from '../deviceStatus'

// Jadual jujur: apa yang dilaksanakan (push/pull) dan sama ada ada laporan pengesahan perkakasan — tanpa mengaku "disahkan".
// Kad boleh dilipat (kelas card-details) supaya jadual panjang tak memenuhi tab Device.
export default function DeviceCapabilities() {
  const rows = deviceRows()
  return (
    <details className="card card-details device-caps">
      <summary>Supported devices &amp; what is implemented</summary>
      <div className="card-body">
        <table className="manage compare">
          <thead>
            <tr><th scope="col">Brand</th><th scope="col">Link</th><th scope="col">Push</th><th scope="col">Pull</th><th scope="col">Tested on hardware</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.manufacturer}-${r.handler}-${r.transport}`}>
                <td title={r.models.slice(0, 12).join(', ') + (r.models.length > 12 ? ', …' : '')}>{r.manufacturer}{r.models.length ? ` (${r.models.length})` : ''}</td>
                <td>{r.transport}</td>
                <td>{r.push ? '✓' : '—'}</td>
                <td>{r.pull ? '✓' : '—'}</td>
                <td>{r.reports.length ? r.reports.map((x) => x.note || 'reported OK').join('; ') : 'no report yet'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          These protocols are ported from the open-source devicePEQ project. Push/Pull show what the app implements; “no report yet” means nobody has confirmed it on real hardware here.
          If it works (or fails) on your device, open an issue on GitHub with the model and what happened.
        </p>
      </div>
    </details>
  )
}
