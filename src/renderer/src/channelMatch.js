import { autoEQ, interpolate } from './dsp'

// ── Pembetulan per telinga ──
// Dua sumber berasingan yang boleh wujud serentak: 'match' (ukuran L lawan R IEM) dan 'hearing' (ujian pendengaran
// setiap telinga). Tag `by` pada filter membolehkan satu dijalankan semula tanpa membuang yang lain.

export const replaceTagged = (filters, tag, next) => [...filters.filter((f) => f.by !== tag), ...next]

// Samakan kedua-dua telinga kepada purata mereka. Beza paras rata (biasanya kesan pengapit ukuran) tidak dibetulkan,
// hanya beza bentuk; di atas 8 kHz ukuran terlalu bergantung pada kedalaman masuk untuk dipercayai.
export function matchChannelFilters(L, R, { maxPerEar = 4, gainMax = 6, freqMin = 40, freqMax = 8000 } = {}) {
  if (!L || !R || L.length < 2 || R.length < 2) return []
  const average = L.map(([f, v]) => [f, (v + interpolate(R, f)) / 2])
  const band = average.filter(([f]) => f >= 100 && f <= freqMax)
  if (!band.length) return []
  return [['L', L], ['R', R]].flatMap(([ch, points]) => {
    // median, bukan purata: satu puncak sempit tak patut menganjakkan paras rujukan seluruh telinga
    const diffs = band.map(([f, v]) => interpolate(points, f) - v).sort((a, b) => a - b)
    const offset = diffs[diffs.length >> 1]
    return autoEQ(points, average, { maxFilters: maxPerEar, gainMax, freqMin, freqMax, offset })
      .map((f) => ({ ...f, ch, by: 'match' }))
  })
}

export const BALANCE_BANDS = [125, 250, 500, 1000, 2000, 4000, 8000]

// thresholds = { L: { freq: dB }, R: { freq: dB } }, dB = aras paling perlahan yang masih didengar (lebih tinggi = lebih lemah).
// HANYA memotong telinga yang lebih peka — tak pernah menguatkan, supaya tiada risiko clipping atau bunyi terlalu kuat.
export function hearingBalanceFilters(thresholds, { minDiff = 3, maxCut = 6 } = {}) {
  const L = thresholds?.L || {}
  const R = thresholds?.R || {}
  return BALANCE_BANDS.flatMap((freq) => {
    if (!Number.isFinite(L[freq]) || !Number.isFinite(R[freq])) return []
    const diff = L[freq] - R[freq]
    if (Math.abs(diff) < minDiff) return []
    return [{ type: 'PK', freq, gain: -Math.min(Math.abs(diff), maxCut), q: 2, enabled: true, ch: diff > 0 ? 'R' : 'L', by: 'hearing' }]
  })
}
