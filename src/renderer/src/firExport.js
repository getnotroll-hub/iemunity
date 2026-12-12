import { filterChainDb } from './dsp'

// ── Eksport FIR (konvolusi) untuk Equalizer APO ──
// Dari filter parametrik, bina impulse response linear-fasa (N tap, 48 kHz) dan tulis sebagai WAV float 32-bit mono.
// Equalizer APO memuatkannya dengan baris `Convolution: <fail>.wav` dalam config.txt. Ini memberikan respons frekuensi yang sama
// seperti filter, tetapi dengan fasa linear (tiada peralihan fasa pada frekuensi rendah).

export const FIR_RATE = 48000

// FFT radix-2 in-place (re, im panjang 2^k). inverse = true → IFFT (tanpa penormalan; bahagi N sendiri).
export function fft(re, im, inverse = false) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inverse ? 1 : -1)
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let j = 0; j < len / 2; j++) {
        const a = i + j
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr; im[b] = im[a] - ti
        re[a] += tr; im[a] += ti
        const ncr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = ncr
      }
    }
  }
}

// Impulse response linear-fasa: |H| dari filter (termasuk pre-amp), disimetrikan, IFFT, dianjak ke tengah dan ditingkap (Blackman).
export function buildFirTaps(filters, preamp = 0, { taps = 4096, rate = FIR_RATE } = {}) {
  if (taps & (taps - 1)) throw new Error('taps must be a power of two')
  const half = taps / 2
  const re = new Float64Array(taps)
  const im = new Float64Array(taps)
  for (let k = 0; k <= half; k++) {
    const f = Math.max(k * rate / taps, 1)
    const mag = Math.pow(10, (filterChainDb(filters, f, rate) + (preamp || 0)) / 20)
    re[k] = mag
    if (k > 0 && k < half) re[taps - k] = mag
  }
  fft(re, im, true)
  const out = new Float64Array(taps)
  for (let i = 0; i < taps; i++) {
    const src = (i + half) % taps // anjak supaya puncak di tengah
    const x = (i - half) / half
    const w = 0.42 + 0.5 * Math.cos(Math.PI * x) + 0.08 * Math.cos(2 * Math.PI * x) // Blackman
    out[i] = (re[src] / taps) * w
  }
  return out
}

// Respons magnitud sebenar sesuatu tap (dB) pada frekuensi f — untuk pengesahan.
export function firResponseDb(taps, f, rate = FIR_RATE) {
  let sr = 0
  let si = 0
  for (let i = 0; i < taps.length; i++) {
    const a = -2 * Math.PI * f * i / rate
    sr += taps[i] * Math.cos(a)
    si += taps[i] * Math.sin(a)
  }
  return 20 * Math.log10(Math.hypot(sr, si) || 1e-12)
}

// WAV float 32-bit mono (format 3). Pulangkan Uint8Array sedia ditulis.
export function encodeWavFloat32(samples, rate = FIR_RATE) {
  const n = samples.length
  const buf = new ArrayBuffer(44 + n * 4)
  const v = new DataView(buf)
  const str = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVE')
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 3, true) // IEEE float
  v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true)
  v.setUint16(32, 4, true); v.setUint16(34, 32, true)
  str(36, 'data'); v.setUint32(40, n * 4, true)
  for (let i = 0; i < n; i++) v.setFloat32(44 + i * 4, samples[i], true)
  return new Uint8Array(buf)
}

// Nama fail WAV dan baris config yang perlu ditambah oleh pengguna.
export function firConfigLine(wavName) {
  return `Convolution: ${wavName}`
}
