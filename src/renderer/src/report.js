// Laporan satu halaman (PNG; PDF dijana dari PNG ini oleh proses utama): graf + jadual band + skor + senarai EQ.
import { bandLevels, calcPreferenceScore } from './Stats'

const SVG_W = 1300
const SVG_H = 700

export function svgToImage(svg, bg) {
  const clone = svg.cloneNode(true)
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.removeAttribute('style') // max-height/width skrin sahaja
  // SVG yang di-rasterize sebagai <img> tidak mewarisi fon halaman → teks paksi jatuh ke fon serif. Tetapkan secara eksplisit.
  clone.setAttribute('font-family', 'Segoe UI, system-ui, -apple-system, sans-serif')
  clone.setAttribute('width', String(SVG_W))
  clone.setAttribute('height', String(SVG_H))
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  rect.setAttribute('width', '100%')
  rect.setAttribute('height', '100%')
  rect.setAttribute('fill', bg)
  clone.insertBefore(rect, clone.firstChild)
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }))
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not render the graph')) }
    img.src = url
  })
}

const sign = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`

export async function buildReport({ svg, theme, curves, target, targetName, eqFilters = [], eqPreamp = 0, eqCurveName = '' }) {
  const dark = theme !== 'light'
  const C = dark
    ? { bg: '#14161a', panel: '#1d2026', text: '#d4d8df', sub: '#9aa0aa', line: '#2f343c', ok: '#81c784', bad: '#e57373', accent: '#4fc3f7' }
    : { bg: '#fafbfc', panel: '#eef0f3', text: '#23262b', sub: '#4d545e', line: '#d3d8de', ok: '#2e7d32', bad: '#c62828', accent: '#0b7ba8' }
  const font = (px, w = 400) => `${w} ${px}px "Segoe UI", system-ui, sans-serif`
  const W = 2400
  const pad = 70
  const img = await svgToImage(svg, C.bg)
  const gw = W - 2 * pad
  const gh = Math.round((gw * SVG_H) / SVG_W)

  const visible = curves.filter((c) => !c.hidden && c.points && c.points.length > 1)
  const active = eqFilters.filter((f) => f.enabled !== false)
  const hasTarget = !!(target && target.points)
  const rowH = 50
  const tableH = 70 + visible.length * rowH
  const eqRows = Math.ceil(active.length / 2)
  const eqH = active.length ? 120 + eqRows * 44 : 0
  const headerH = 150
  const H = headerH + gh + 50 + tableH + 40 + eqH + pad

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, H)

  // tajuk
  ctx.fillStyle = C.accent
  ctx.font = font(54, 700)
  ctx.fillText('IEMunity', pad, 92)
  ctx.fillStyle = C.sub
  ctx.font = font(30)
  ctx.fillText(`Frequency response report · ${new Date().toLocaleDateString()}${hasTarget ? ` · target: ${targetName}` : ''}`, pad, 136)

  // graf
  ctx.drawImage(img, pad, headerH, gw, gh)

  // jadual
  let y = headerH + gh + 50
  const cols = [pad, pad + 760, pad + 1000, pad + 1240, pad + 1480, pad + 1720, pad + 1960]
  ctx.fillStyle = C.panel
  ctx.fillRect(pad, y, gw, 56)
  ctx.fillStyle = C.sub
  ctx.font = font(26, 600)
  const heads = ['Curve', 'Sub-bass', 'Bass', 'Mids', 'Ear gain', 'Treble']
  heads.forEach((h, i) => ctx.fillText(h, cols[i] + 14, y + 38))
  if (hasTarget) ctx.fillText('Fit score', cols[6] + 14, y + 38)
  y += 56
  for (const c of visible) {
    ctx.strokeStyle = C.line
    ctx.beginPath()
    ctx.moveTo(pad, y + rowH)
    ctx.lineTo(pad + gw, y + rowH)
    ctx.stroke()
    ctx.fillStyle = c.color || C.accent
    ctx.beginPath()
    ctx.arc(cols[0] + 26, y + 26, 10, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = C.text
    ctx.font = font(28)
    let name = c.name
    while (ctx.measureText(name).width > 690 && name.length > 4) name = name.slice(0, -2)
    if (name !== c.name) name += '…'
    ctx.fillText(name, cols[0] + 50, y + 36)
    const b = bandLevels(c.points)
    ;[b.subBass, b.bass, b.mids, b.earGain, b.treble].forEach((v, i) => {
      ctx.fillStyle = v > 3 ? C.ok : v < -3 ? C.bad : C.text
      ctx.fillText(sign(v), cols[i + 1] + 14, y + 36)
    })
    if (hasTarget) {
      const s = calcPreferenceScore(c.points, target.points)
      ctx.fillStyle = s ? (s.score >= 85 ? C.ok : s.score >= 70 ? C.text : C.bad) : C.sub
      ctx.font = font(28, 700)
      ctx.fillText(s ? `${s.score}  (±${s.rms} dB)` : '—', cols[6] + 14, y + 36)
    }
    y += rowH
  }
  ctx.fillStyle = C.sub
  ctx.font = font(22)
  ctx.fillText('Band levels in dB relative to 1 kHz. Fit score = RMS match to the target (40 Hz–10 kHz), not the Harman preference rating.', pad, y + 36)
  y += 80

  // EQ
  if (active.length) {
    ctx.fillStyle = C.text
    ctx.font = font(34, 700)
    ctx.fillText(`EQ${eqCurveName ? ` — ${eqCurveName}` : ''}`, pad, y + 20)
    ctx.fillStyle = C.sub
    ctx.font = font(28)
    ctx.fillText(`Pre-amp ${sign(eqPreamp)} dB · ${active.length} filter${active.length === 1 ? '' : 's'}`, pad, y + 62)
    const colW = gw / 2
    active.forEach((f, i) => {
      const cx = pad + (i % 2) * colW
      const cy = y + 110 + Math.floor(i / 2) * 44
      ctx.fillStyle = C.text
      ctx.font = font(27)
      const gain = ['LP', 'HP', 'NO'].includes(f.type) ? '' : `   ${sign(+f.gain)} dB`
      ctx.fillText(`${String(i + 1).padStart(2, ' ')}   ${f.type.padEnd(3, ' ')}   ${Math.round(f.freq)} Hz${gain}   Q ${(+f.q).toFixed(2)}${f.ch ? `   ${f.ch}` : ''}`, cx, cy)
    })
  }

  return { dataUrl: canvas.toDataURL('image/png'), width: W, height: H }
}
