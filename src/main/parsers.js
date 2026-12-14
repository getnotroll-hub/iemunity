// Parser format data sumber luar — fungsi tulen (tiada I/O) supaya boleh diuji dan dipakai oleh skrip semakan CI
// (scripts/check-sources.mjs) untuk mengesan lebih awal bila Crinacle / squig.link / AutoEq menukar format.

// squig txt formats: tab-separated, comma, atau space-separated (REW "Freq(Hz) SPL(dB) Phase")
export function parseSquigRew(text) {
  const points = []
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('*') || line.startsWith('!') || !line.trim()) continue
    const parts = line.trim().split(/[\s\t,]+/)
    const f = parseFloat(parts[0])
    const v = parseFloat(parts[1])
    if (isFinite(f) && isFinite(v)) points.push([f, v])
  }
  return points
}

export function parseAutoeqCsv(content) {
  const points = []
  const lines = content.split(/\r?\n/).slice(1)
  for (const line of lines) {
    if (!line.trim()) continue
    const [f, v] = line.split(',')
    const fr = parseFloat(f)
    const db = parseFloat(v)
    if (isFinite(fr) && isFinite(db)) points.push([fr, db])
  }
  return points
}

export function parseRewCsv(text) {
  const points = []
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('*') || line.startsWith('!') || line.trim() === '') continue
    // Crinacle menukar data 711 kepada format dipisah TAB ("Frequency\tdB\tUnweighted") — pemisah koma sahaja
    // menyebabkan SEMUA ukuran 711 gagal ("Measurement data not found"). Terima koma/tab/ruang putih.
    const parts = line.trim().split(/[\s,;]+/)
    const f = parseFloat(parts[0])
    const v = parseFloat(parts[1])
    if (isFinite(f) && isFinite(v)) points.push([f, v])
  }
  return points
}

// Entri tanpa source (atau 'crinacle') boleh diambil daripada crinacle. Sumber lain yang gagal TIDAK boleh diganti senyap
// dengan ukuran crinacle bernama sama — itu ukuran yang berlainan.
export const mayUseCrinacle = (source) => !source || source === 'crinacle'

// AutoEq melabel SEMUA ukuran oratory1990 sebagai HMS II.3 (kelas over-ear), tetapi IEMnya sepadan dengan ukuran 711
export const fixAutoeqRig = (m) => (m.source === 'oratory1990' && m.form === 'in-ear' ? { ...m, rig: '711' } : m)
// padanan tepat dahulu; entri tersimpan dengan label rig lama masih ditemui melalui source
export const findAutoeqEntry = (list, name, rig, source) =>
  list.find((x) => x.name === name && x.rig === rig && (!source || x.source === source)) ||
  (source ? list.find((x) => x.name === name && x.source === source) : undefined)

const isPhone = (p) => typeof p === 'string' || !!(p && typeof p.name === 'string')

// Fail yang dibuang oleh "Clear measurement cache": bukan buku telefon, bukan indeks AutoEq yang di-refresh
export const isMeasurementCacheFile = (f) => !f.startsWith('book_') && f !== 'autoeq_index.json'

// phone_book.json (Crinacle / CrinGraph) → senarai model rata { brand, name, files[], rig }
export function bookToModels(book, rig) {
  const models = []
  for (const manufacturer of Array.isArray(book) ? book : []) {
    if (!manufacturer || !Array.isArray(manufacturer.phones)) continue
    const mName = manufacturer.suffix ? `${manufacturer.name} ${manufacturer.suffix}` : manufacturer.name
    for (const model of manufacturer.phones) {
      if (!isPhone(model)) continue
      if (typeof model === 'string') {
        models.push({ brand: mName, name: `${mName} ${model}`, files: [model.trim()], rig })
      } else {
        const base = `${mName} ${model.name}`
        if (model.suffix && Array.isArray(model.file) && Array.isArray(model.suffix)) {
          model.file.forEach((f, i) => {
            if (typeof f !== 'string') return
            models.push({ brand: mName, name: `${base} ${model.suffix[i]}`, files: [f.trim()], rig })
          })
        } else if (Array.isArray(model.file) && model.file.some((f) => typeof f === 'string')) {
          const list = model.file.filter((f) => typeof f === 'string')
          if (list.length > 1 && list.length === new Set(list.map((f) => f.replace(/\s+[LR]\d?\.txt$/i, ''))).size) {
            // multiple distinct measurements = variants
            list.forEach((f) => models.push({ brand: mName, name: `${base} (${f.replace(/\.txt$/i, '')})`, files: [f.trim()], rig }))
          } else {
            models.push({ brand: mName, name: base, files: list.map((f) => f.trim()), rig })
          }
        } else {
          models.push({ brand: mName, name: base, files: [(typeof model.file === 'string' && model.file ? model.file : model.name).trim()], rig })
        }
      }
    }
  }
  return models
}

// squig.link phone_book → { name, brand, file }[] (suffix/array file ditangani)
export function squigBookToModels(book) {
  const models = []
  for (const m of Array.isArray(book) ? book : []) {
    if (!m || !Array.isArray(m.phones)) continue
    for (const p of m.phones) {
      if (!isPhone(p)) continue
      if (typeof p === 'string') {
        models.push({ name: `${m.name} ${p}`.trim(), brand: m.name, file: p.trim() })
      } else {
        const base = `${m.name} ${p.name}`.trim()
        const files = Array.isArray(p.file) ? p.file : [p.file]
        if (files.length > 1 && p.suffix && Array.isArray(p.suffix) && p.suffix.length === files.length) {
          files.forEach((f, i) => models.push({ name: `${base} ${p.suffix[i]}`.trim(), brand: m.name, file: (f || '').toString().trim() }))
        } else {
          models.push({ name: base, brand: m.name, file: (files[0] || p.name).toString().trim() })
        }
      }
    }
  }
  return models.filter((x) => x.file)
}
