import { HID_DEVICE_CONFIG, SERIAL_DEVICE_CONFIG } from './deviceConfig'

// Keupayaan setiap handler seperti yang SEBENARNYA dilaksanakan dalam DevicePanel.jsx (push / pull). Ujian
// (test/device.test.js) menyemak jadual ini lawan sumber DevicePanel supaya tak tersasar bila kod berubah.
export const HANDLER_CAPS = {
  fiio: { label: 'FiiO / JadeAudio / CrinEar', push: true, pull: true },
  walkplay: { label: 'WalkPlay DSP', push: true, pull: true },
  ktmicro: { label: 'KT Micro', push: true, pull: true },
  moondrop: { label: 'Moondrop', push: true, pull: true },
  fosi: { label: 'Fosi Audio', push: true, pull: false },
  jdslabs: { label: 'JDS Labs (serial)', push: true, pull: false },
  'moondrop-old': { label: 'Moondrop Old Fashioned', push: false, pull: false },
  'fiio-serial': { label: 'FiiO DSP (serial)', push: false, pull: false }
}

// Bolehkah Push disahkan dengan membaca semula? Tidak jika peranti memutuskan sambungan selepas simpan (FiiO tertentu),
// atau tiada apa untuk dibaca (FiiO dengan 0 filter tidak membalas).
export function canVerifyPush(handler, modelConfig, count) {
  if (!(HANDLER_CAPS[handler] || {}).pull) return false
  if (handler === 'fiio') return !modelConfig?.disconnectOnSave && count > 0
  return true
}

// Adakah Push benar-benar menghantar pre-amp ke dongle? (sepadan dengan pushXxx dalam DevicePanel.jsx)
export function sendsPreamp(handler, modelConfig) {
  if (handler === 'fiio' || handler === 'jdslabs') return true
  return ['walkplay', 'ktmicro', 'moondrop'].includes(handler) && modelConfig?.deviceHandlesPregain === false
}

export const balanceLabel = (v) => (!v ? 'Center' : v > 0 ? `L+${v}` : `R+${-v}`)

// Laporan pengesahan perkakasan sebenar. KOSONG sengaja: kod ini porting protokol sumber terbuka dan penulis tak boleh
// mengaku peranti "disahkan" tanpa ujian pada perkakasan. Tambah entri bila ada laporan pengguna yang boleh dipercayai:
//   { handler: 'fiio', model: 'JadeAudio JA11', by: 'nama/GitHub', date: '2026-01-01', note: 'push + pull OK' }
// Pengesahan = bacaan semula daftar peranti (Pull) selepas Push, bukan penilaian bunyi.
export const HARDWARE_REPORTS = [
  { handler: 'walkplay', model: 'CrinEar Protocol Max (USB 3302:43CC, SchemeNo16)', by: 'maintainer', date: '2026-12-12', note: 'Protocol Max: Push + Pull verified by register read-back (10 filters; a 0.5 dB change was written, read back and restored exactly)' }
]

export function deviceRows() {
  const rows = []
  const add = (vendor, serial) => {
    const handlers = new Map()
    const devs = Object.entries(vendor.devices || {})
    for (const [model, cfg] of devs) {
      const h = cfg.handler || vendor.handler
      if (!handlers.has(h)) handlers.set(h, [])
      handlers.get(h).push(model)
    }
    if (!devs.length) handlers.set(vendor.handler, [])
    for (const [handler, models] of handlers) {
      const caps = HANDLER_CAPS[handler] || { label: handler, push: false, pull: false }
      rows.push({
        manufacturer: vendor.manufacturer,
        handler,
        transport: serial ? 'Serial' : 'USB HID',
        models,
        push: caps.push,
        pull: caps.pull,
        reports: HARDWARE_REPORTS.filter((r) => r.handler === handler)
      })
    }
  }
  HID_DEVICE_CONFIG.forEach((v) => add(v, false))
  SERIAL_DEVICE_CONFIG.forEach((v) => add(v, true))
  return rows
}
