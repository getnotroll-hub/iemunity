// Log amaran ringan untuk renderer: console + penimbal gelung (200 baris terakhir) yang boleh dipaparkan dalam Diagnostics.
// Dulu banyak `catch {}` menelan ralat senyap sehingga tak dapat dijejak; kini sekurang-kurangnya tercatat di sini.
const MAX = 200
const buf = []

export function warn(where, err) {
  const msg = err && err.message ? err.message : String(err)
  const line = `${new Date().toTimeString().slice(0, 8)} [${where}] ${msg}`
  console.warn(line)
  buf.push(line)
  if (buf.length > MAX) buf.shift()
  return line
}

export const getLog = () => buf.slice()
export const clearLog = () => { buf.length = 0 }
