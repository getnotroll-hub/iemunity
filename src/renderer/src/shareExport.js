// Fungsi tulen untuk eksport CSV, pautan kongsi dan render PNG — dipecahkan daripada App.jsx supaya boleh diuji.

const escCsv = (s) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

// Semua lengkung dalam satu CSV: lajur frekuensi + satu lajur setiap lengkung (sel kosong bila frekuensi tiada pada lengkung itu)
export function buildCsv(curves) {
  // O(n) — Map lookup bukan find() per freq
  const maps = curves.map((c) => new Map(c.points.map(([f, v]) => [f, v])))
  const freqs = new Set()
  curves.forEach((c) => c.points.forEach(([f]) => freqs.add(f)))
  const sorted = [...freqs].sort((a, b) => a - b)
  const lines = [['frequency', ...curves.map((c) => escCsv(String(c.name)))].join(',')]
  for (const f of sorted) {
    const row = [f]
    for (let ci = 0; ci < curves.length; ci++) {
      const v = maps[ci].get(f)
      row.push(v !== undefined ? (+v).toFixed(2) : '')
    }
    lines.push(row.join(','))
  }
  return lines.join('\n')
}

// base64 UTF-8 yang selamat (tanpa unescape/escape yang usang). Serasi dengan pautan lama (percent-encoded UTF-8 → bait sama).
export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str)
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  return btoa(bin)
}
export function base64ToUtf8(b64) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

export function encodeShare(state) {
  const b64 = utf8ToBase64(JSON.stringify(state))
  return { link: `iemunity://share#${b64}`, kb: b64.length / 1024 }
}

export function decodeShare(link) {
  const text = String(link || '').trim()
  const b64 = (text.includes('#') ? text.split('#')[1] : text).replace(/\s+/g, '')
  if (!b64) throw new Error('The link is empty')
  let state
  try {
    state = JSON.parse(base64ToUtf8(b64))
  } catch (e) {
    throw new Error('This is not a valid IEMunity share link')
  }
  if (!state || typeof state !== 'object') throw new Error('This is not a valid IEMunity share link')
  return state
}

// Rasterkan SVG graf → PNG data URL (2×). Melontar Error bila imej gagal dimuat.
export function svgToPngDataUrl(svg, theme) {
  const clone = svg.cloneNode(true)
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  // buang max-height/width dari clone — ia hanya untuk paparan skrin, bukan untuk rasterize
  clone.removeAttribute('style')
  clone.setAttribute('font-family', 'Segoe UI, system-ui, -apple-system, sans-serif') // tanpa ini teks paksi jadi serif dalam PNG
  clone.setAttribute('width', '1300')
  clone.setAttribute('height', '700')
  const bgColor = theme === 'light' ? '#fafbfc' : '#14161a'
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  bg.setAttribute('width', '100%')
  bg.setAttribute('height', '100%')
  bg.setAttribute('fill', bgColor)
  clone.insertBefore(bg, clone.firstChild)
  const data = new XMLSerializer().serializeToString(clone)
  const url = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml' }))
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 2600
        canvas.height = 1400
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = bgColor
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/png'))
      } catch (e) {
        reject(e)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load error')) }
    img.src = url
  })
}
