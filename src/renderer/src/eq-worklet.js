/* global AudioWorkletProcessor, registerProcessor */
// Enjin EQ utama: AudioWorklet yang menjalankan biquad RBJ yang SAMA dengan dsp.js (koefisien dikira di thread utama
// pada kadar sampel konteks) — supaya apa yang didengar = lengkung pada graf, termasuk shelf berasaskan Q dan LP/HP/notch.
// Dimuat melalui audioWorklet.addModule() sebagai fail sebenar (bukan Blob) supaya CSP tak perlu benarkan script blob:.
class IemunityEq extends AudioWorkletProcessor {
  constructor() {
    super()
    this.c = []
    this.z = []
    this.r = null // pekali telinga kanan bila berbeza
    this.port.onmessage = (e) => { this.c = (e.data && e.data.coeffs) || []; this.r = (e.data && e.data.right) || null }
  }
  process(inputs, outputs) {
    const input = inputs[0]
    const output = outputs[0]
    if (!input || !input.length) return true
    for (let ch = 0; ch < output.length; ch++) {
      const x = input[Math.min(ch, input.length - 1)]
      const y = output[ch]
      if (!this.z[ch]) this.z[ch] = new Float64Array(2 * 64)
      const z = this.z[ch]
      for (let i = 0; i < y.length; i++) y[i] = x[i]
      const list = ch === 1 && this.r ? this.r : this.c
      const n = Math.min(list.length, 64)
      for (let s = 0; s < n; s++) {
        const k = list[s]
        const b0 = k[0], b1 = k[1], b2 = k[2], a1 = k[3], a2 = k[4]
        let z1 = z[2 * s], z2 = z[2 * s + 1]
        for (let i = 0; i < y.length; i++) {
          const xi = y[i]
          const o = b0 * xi + z1
          z1 = b1 * xi - a1 * o + z2
          z2 = b2 * xi - a2 * o
          y[i] = o
        }
        z[2 * s] = z1
        z[2 * s + 1] = z2
      }
      // seksyen yang dibuang: kosongkan keadaan supaya tiada "ekor" lama bila filter ditambah semula
      for (let s = n; s < 64; s++) { z[2 * s] = 0; z[2 * s + 1] = 0 }
    }
    return true
  }
}
registerProcessor('iemunity-eq', IemunityEq)
