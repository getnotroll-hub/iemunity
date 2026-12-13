// Laporan dongle untuk ditampal ke GitHub issue. Tulen; hanya maklumat peranti & app (tiada nama fail / data pengguna).
export const ISSUES_URL = 'https://github.com/getnotroll-hub/iemunity/issues/new'

const DEVICE_LOG = /\[(device|fiio|walkplay|moondrop|ktmicro|fosi)/i
const hex = (v) => v.toString(16).padStart(4, '0')

export function buildDeviceReport({ appVersion, model, handler, productName, vendorId, productId, constraints = {}, slot, messages = [], log = [] }) {
  const lines = [
    '### IEMunity dongle report',
    `App: IEMunity ${appVersion || 'unknown'}`,
    `Model: ${model || 'unknown'}${productName ? ` (${productName})` : ''}`,
    `Protocol: ${handler || 'unknown'}`,
    `USB ID: ${Number.isFinite(vendorId) && Number.isFinite(productId) ? `${hex(vendorId)}:${hex(productId)}` : 'unknown'}`,
    `Limits: ${constraints.maxFilters ?? '?'} bands, ${constraints.minGain ?? '?'} to +${constraints.maxGain ?? '?'} dB`,
    ...(Number.isFinite(slot) ? [`Slot: ${slot}`] : []),
    '',
    'Messages (oldest first):',
    ...(messages.length ? messages.map((m) => `- ${m}`) : ['- none']),
    ...log.filter((l) => DEVICE_LOG.test(l)).slice(-15).map((l) => `- ${l}`),
    '',
    'Did the EQ sound right after Push? Did Pull show the same filters? (write here)'
  ]
  return lines.join('\n')
}
