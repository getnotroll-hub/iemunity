// Pembina paket protokol peranti — fungsi TULEN (tiada I/O) yang dipindahkan daripada DevicePanel.jsx supaya boleh diuji
// byte-demi-byte tanpa perkakasan. Kandungannya ialah SALINAN TEPAT logik yang dulu terbenam dalam komponen (jangan ubah
// tanpa menyemak ujian di test/packets.test.js). Protokol ini diport daripada projek devicePEQ (Pragmatic Audio).

// Filter neutral (gandaan 0) untuk mengisi slot yang tak digunakan. Peranti tanpa paket "bilangan filter" (WalkPlay) KEKALKAN
// filter lama pada slot yang tak ditulis — tanpa pengisian ini, Push 8 filter ke peranti yang tadinya ada 10 meninggalkan 2 filter lama aktif.
export const NEUTRAL_FILTER = { type: 'PK', freq: 1000, gain: 0, q: 1 }

// Banding apa yang dikehendaki (`want`) dengan apa yang dibaca semula dari peranti (`after`). Pulangkan indeks slot yang SALAH:
// tidak sepadan dalam toleransi pembundaran peranti, atau (selepas senarai want) masih ada filter aktif yang tertinggal.
export function verifyReadback(want, after, tol = { freq: 1, gain: 0.06, q: 0.03 }) {
  const bad = []
  want.forEach((w, i) => {
    const a = after[i]
    if (!a || a.type !== w.type || Math.abs(a.freq - w.freq) > tol.freq || Math.abs(a.gain - w.gain) > tol.gain || Math.abs(a.q - w.q) > tol.q) bad.push(i)
  })
  for (let i = want.length; i < after.length; i++) if (Math.abs(after[i].gain) > 0.05) bad.push(i)
  return bad
}

// Had pre-amp sebelum ditulis ke perkakasan (sama dengan had medan dalam UI). Daftar peranti hanya 8/16 bit: nilai melampau
// daripada fail import (cth. −200) akan berpusing menjadi GANDAAN (+56 dB).
const safePreamp = (v) => (Number.isFinite(+v) ? Math.min(10, Math.max(-30, +v)) : 0)

// ── FiiO / JadeAudio / CrinEar ──
export const FIIO = {
  FILTER_COUNT: 0x18,
  GLOBAL_GAIN: 0x17,
  FILTER_PARAMS: 0x15,
  PRESET_SWITCH: 0x16,
  SAVE: 0x19,
  SAVE_V2: 0x21,
  SET_H1: 0xaa, SET_H2: 0x0a,
  GET_H1: 0xbb, GET_H2: 0x0b,
  END: 0xee
}

export function fiioGainBytes(gain) {
  let t = Math.round(gain * 10)
  if (t < 0) t = (Math.abs(t) ^ 65535) + 1
  return [(t >> 8) & 0xff, t & 0xff]
}

export function fiioParseGain(lo, hi) {
  const r = (lo << 8) | hi
  return r & 0x8000 ? -(((r ^ 0xffff) + 1) / 10) : r / 10
}

export function splitBE(value) {
  return [(value >> 8) & 0xff, value & 0xff]
}

export const TYPE_TO_NUM = { PK: 0, LSQ: 1, HSQ: 2 }
export const NUM_TO_TYPE = { 0: 'PK', 1: 'LSQ', 2: 'HSQ' }

// gandaan global: maxGain + preamp (peranti memotong headroom sendiri); bait rendah dahulu (little-endian)
export function fiioGlobalGainPacket(maxGain, preamp) {
  const globalGain = Math.round((maxGain + safePreamp(preamp)) * 10)
  return [FIIO.SET_H1, FIIO.SET_H2, 0, 0, FIIO.GLOBAL_GAIN, 2, globalGain & 0xff, (globalGain >> 8) & 0xff, 0, FIIO.END]
}
export const fiioCountPacket = (n) => [FIIO.SET_H1, FIIO.SET_H2, 0, 0, FIIO.FILTER_COUNT, 1, n, 0, FIIO.END]
export function fiioFilterPacket(i, f) {
  const [fHi, fLo] = splitBE(Math.round(f.freq))
  const [gnHi, gnLo] = fiioGainBytes(f.gain)
  const [qHi, qLo] = splitBE(Math.round(f.q * 100))
  return [FIIO.SET_H1, FIIO.SET_H2, 0, 0, FIIO.FILTER_PARAMS, 8, i, gnHi, gnLo, fHi, fLo, qHi, qLo, TYPE_TO_NUM[f.type] ?? 0, 0, FIIO.END]
}
export const fiioSavePacket = (saveCmd, slot) => [FIIO.SET_H1, FIIO.SET_H2, 0, 0, saveCmd || FIIO.SAVE, 1, slot, 0, FIIO.END]

// ── WalkPlay (juga dipakai oleh Moondrop) ──
export const WP = {
  REPORT_ID: 0x4b,
  READ: 0x80,
  WRITE: 0x01,
  END: 0x00,
  CMD: {
    FLASH_EQ: 0x01,
    MIC_GAIN: 0x02,
    GLOBAL_GAIN: 0x03,
    PEQ_VALUES: 0x09,
    TEMP_WRITE: 0x0a,
    VERSION: 0x0c,
    DAC_FILTER: 0x11,
    DAC_BALANCE: 0x16,
    GAIN_MODE: 0x19,
    DAC_WORK_MODE: 0x1d
  }
}
export const WP_TYPE_NUM = { PK: 2, LSQ: 1, HSQ: 3, LP: 4, HP: 5 }
export const WP_NUM_TYPE = { 1: 'LSQ', 2: 'PK', 3: 'HSQ', 4: 'LP', 5: 'HP' }

// IIR coefficients @ 96kHz (WalkPlay DSP) — 5 pekali Q30 little-endian = 20 bait. NOTA: sengaja jenis peaking sahaja
// (seperti pelaksanaan devicePEQ asal); jenis shelf dihantar melalui medan jenis dalam paket.
export function computeIIRFilter(freq, gain, q) {
  const bArr = new Array(20).fill(0)
  const sqrt = Math.sqrt(Math.pow(10, gain / 20))
  const d3 = (freq * 6.283185307179586) / 96000
  const sin = Math.sin(d3) / (2 * q)
  const d4 = sin * sqrt
  const d5 = sin / sqrt
  const d6 = d5 + 1
  const a = [1, (Math.cos(d3) * -2) / d6, (1 - d5) / d6]
  const b = [(d4 + 1) / d6, (Math.cos(d3) * -2) / d6, (1 - d4) / d6]
  const qa = a.map((d) => Math.round(d * 1073741824))
  const qb = b.map((d) => Math.round(d * 1073741824))
  const q5 = [qb[0], qb[1], qb[2], -qa[1], -qa[2]]
  let index = 0
  for (const value of q5) {
    bArr[index] = value & 0xff
    bArr[index + 1] = (value >> 8) & 0xff
    bArr[index + 2] = (value >> 16) & 0xff
    bArr[index + 3] = (value >> 24) & 0xff
    index += 4
  }
  return bArr
}

export function toLEBytes(value, length) {
  const arr = []
  for (let i = 0; i < length; i++) arr.push((value >> (8 * i)) & 0xff)
  return arr
}

export function walkplayFilterPacket(i, f, mc, defaultSlot) {
  return [
    WP.WRITE, WP.CMD.PEQ_VALUES, 0x18, 0x00, i, 0x00, 0x00,
    ...computeIIRFilter(f.freq, f.gain, f.q),
    ...toLEBytes(Math.round(f.freq), 2),
    ...toLEBytes(Math.round(f.q * 256), 2),
    ...toLEBytes(Math.round(f.gain * 256), 2),
    WP_TYPE_NUM[f.type] ?? 2,
    0x00,
    mc.defaultIndex !== undefined ? mc.defaultIndex : defaultSlot,
    WP.END
  ]
}
// preamp melalui daftar gandaan global (hanya bila peranti tak mengendalikannya sendiri); `buffer` = headroom perkakasan tetap
export function walkplayGainPacket(preamp, buffer) {
  const gainToWrite = buffer !== null && buffer !== undefined ? Math.min(0, safePreamp(preamp) - buffer) : safePreamp(preamp)
  return [WP.WRITE, WP.CMD.GLOBAL_GAIN, 0x02, 0x00, Math.round(gainToWrite)]
}
// urutan komit (ikut urutan aplikasi WalkPlay): tiga paket + flash
export const WALKPLAY_COMMIT = [
  [WP.WRITE, 0x05, WP.END],
  [WP.WRITE, 0x17, WP.END],
  [WP.WRITE, WP.CMD.TEMP_WRITE, 0x04, 0x00, 0x00, 0xff, 0xff, WP.END],
  [WP.WRITE, WP.CMD.FLASH_EQ, WP.END]
]

// ── KT Micro ──
export const KTM = { REPORT_ID: 0x4b, READ: 0x52, WRITE: 0x57, COMMIT: 0x53, CLEAR: 0x43 }
export const KTM_CLEAR_PACKET = [0, 0, 0, 0, KTM.CLEAR, 0, 0, 0, 0, 0]
export const KTM_COMMIT_PACKET = [0, 0, 0, 0, KTM.COMMIT, 0, 0, 0, 0, 0]
// dua paket setiap jalur: [gandaan+frekuensi, Q+jenis]
export function ktmBandPackets(gReg, qReg, f, compensate2X) {
  let freq = f.freq
  if (compensate2X) freq = Math.round(f.freq / 2)
  const gain = Math.round(f.gain * 10)
  const gEnc = gain < 0 ? gain + 0x10000 : gain
  const qEnc = Math.round(f.q * 1000)
  const typeVal = f.type === 'LSQ' ? 3 : f.type === 'HSQ' ? 4 : 0
  return [
    [gReg, 0, 0, 0, KTM.WRITE, 0, gEnc & 0xff, (gEnc >> 8) & 0xff, freq & 0xff, (freq >> 8) & 0xff],
    [qReg, 0, 0, 0, KTM.WRITE, 0, qEnc & 0xff, (qEnc >> 8) & 0xff, typeVal, 0]
  ]
}
export function ktmPregainPacket(preamp) {
  let pv = Math.round(safePreamp(preamp))
  if (pv < 0) pv = pv & 0xff
  return [0x66, 0, 0, 0, KTM.WRITE, 0, pv, 0, 0, 0]
}

// ── Moondrop ──
export const MD = { WRITE: 0x01, READ: 0x80, UPDATE_EQ: 0x09, COEFF_TO_REG: 0x0a, SAVE: 0x01, PRE_GAIN: 0x23 }
export function moondropFilterPacket(i, f) {
  const bArr = computeIIRFilter(f.freq, f.gain, f.q)
  const gainEnc = Math.round(f.gain * 256)
  const gainV = gainEnc < 0 ? gainEnc + 0x10000 : gainEnc
  const qEnc = Math.round(f.q * 256)
  return [
    MD.WRITE, 0x09, 0x18, 0x00, i, 0x00, 0x00,
    ...bArr,
    f.freq & 0xff, (f.freq >> 8) & 0xff,
    qEnc & 0xff, (qEnc >> 8) & 0xff,
    gainV & 0xff, (gainV >> 8) & 0xff,
    f.type === 'LSQ' ? 1 : f.type === 'HSQ' ? 3 : 2,
    0x00, 0x07
  ]
}
export const moondropCoeffPacket = (i) => [MD.WRITE, MD.COEFF_TO_REG, i, 0x00, 0xff, 0xff, 0xff]
export function moondropPregainPacket(preamp) {
  const pv = Math.round(safePreamp(preamp) * 256)
  const enc = pv < 0 ? pv + 0x10000 : pv
  return [MD.WRITE, MD.PRE_GAIN, 0x00, enc & 0xff, (enc >> 8) & 0xff]
}
export const MOONDROP_SAVE_PACKET = [MD.WRITE, MD.SAVE]
// Balasan bacaan satu slot → filter; null jika balasan rosak. Slot kosong jadi filter neutral supaya susunan tidak beralih.
export function moondropParseSlot(data) {
  if (!data || data.length < 34) return null
  const s16 = (v) => (v > 0x7fff ? v - 0x10000 : v)
  const freq = data[27] | (data[28] << 8)
  if (!(freq > 10 && freq < 24000)) return { ...NEUTRAL_FILTER, enabled: true }
  const type = data[33] === 1 ? 'LSQ' : data[33] === 3 ? 'HSQ' : 'PK'
  return { type, freq, q: s16(data[29] | (data[30] << 8)) / 256, gain: s16(data[31] | (data[32] << 8)) / 256, enabled: true }
}

// ── Fosi Audio (laporan ciri) ──
const f32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return [...b] }
const fosiType = (t) => (t === 'LSQ' ? 1 : t === 'HSQ' ? 3 : 2)
export function fosiFilterPacket(slotId, i, f) {
  const packet = [0x77, 0x8d, slotId, i, fosiType(f.type), ...f32(f.freq), ...f32(f.q), ...f32(0), ...f32(f.gain)]
  return [...packet, ...new Array(63 - packet.length).fill(0)]
}
export const fosiSelectPacket = (slotId) => [0x77, 0x8a, slotId, 0, 0]
export const fosiApplyPacket = (slotId, i) => [0x77, 0x8e, slotId, i, ...new Array(59).fill(0)]
export const fosiCommitPacket = (slotId) => [0x77, 0x92, slotId, 0, 0]

// ── JDS Labs Element IV (serial, teks) ──
// `maxFilters`: band selebihnya ditulis neutral — peranti mengekalkan band yang tak ditulis (sama seperti WalkPlay).
// Pre-gain sentiasa dihantar, termasuk 0, supaya nilai lama tidak kekal.
export function jdsCommand(active, preamp, maxFilters = 0) {
  let cmd = ''
  for (let i = 0; i < Math.max(active.length, maxFilters); i++) {
    const f = active[i] || NEUTRAL_FILTER
    cmd += `SET PEQ ${i} ${f.type} ${f.freq.toFixed(1)} ${f.gain.toFixed(1)} ${f.q.toFixed(3)}\n`
  }
  cmd += `SET PREGAIN ${(preamp || 0).toFixed(1)}\n`
  return cmd
}
