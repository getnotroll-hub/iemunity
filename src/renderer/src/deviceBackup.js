import { parseAnyEq } from './eqImport'

// Sandaran EQ dongle: fail JSON kecil yang boleh dipulihkan ke dongle. Format sengaja = JSON IEMunity biasa
// ({ preamp, filters }) ditambah metadata, jadi fail yang sama juga boleh diimport sebagai EQ biasa.
export const BACKUP_KIND = 'device-eq-backup'

export function makeBackup({ model, productName, vendorId, productId, filters, preamp, reason }) {
  return {
    app: 'iemunity',
    kind: BACKUP_KIND,
    format: 1,
    savedAt: new Date().toISOString(),
    reason: reason || 'manual',
    model: model || '',
    productName: productName || '',
    vendorId: Number.isFinite(vendorId) ? vendorId : undefined,
    productId: Number.isFinite(productId) ? productId : undefined,
    preamp: Number.isFinite(+preamp) ? +preamp : 0,
    filters: (filters || []).map((f) => ({ type: f.type, freq: f.freq, gain: f.gain, q: f.q, enabled: f.enabled !== false, ...(f.ch ? { ch: f.ch } : {}) }))
  }
}

export function backupFileName(model, date = new Date()) {
  const safe = String(model || 'dongle').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'dongle'
  return `${safe}-EQ-${date.toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`
}

// Baca fail sandaran (atau JSON EQ biasa). Melontar Error bila tak boleh dibaca. `isBackup` = ada metadata sandaran dongle.
export function parseBackup(text) {
  const parsed = parseAnyEq(text)
  if (parsed.format !== 'json') throw new Error('This is not an IEMunity backup file (expected JSON)')
  let meta = {}
  try { meta = JSON.parse(text) } catch (e) { meta = {} }
  const isBackup = meta && meta.kind === BACKUP_KIND
  return {
    isBackup,
    model: isBackup ? String(meta.model || '') : '',
    savedAt: isBackup ? String(meta.savedAt || '') : '',
    filters: parsed.filters,
    preamp: parsed.preamp
  }
}
