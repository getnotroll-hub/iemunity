// Kad EQ untuk dikongsi: graf + filter + skor sebelum → selepas. cardModel tulen supaya boleh diuji.
import { calcPreferenceScore } from './Stats'
import { applyFiltersToPoints, channelOf, inEarPpr } from './dsp'
import { svgToImage } from './report'

const NO_GAIN = ['LP', 'HP', 'NO']
const sign = (v) => `${v > 0 ? '+' : ''}${(+v).toFixed(1)}`

export function cardFileName(curveName) {
  const slug = String(curveName || '').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '')
  return slug ? `iemunity-eq-${slug}.png` : 'iemunity-eq.png'
}

export function cardModel({ curveName, filters = [], preamp = 0, targetName = '', curvePoints, targetPoints, side, rig, targetKey, baseTargetPoints }) {
  const active = filters.filter((f) => f.enabled !== false)
  if (!active.length) return null
  let fit = null
  let ppr = null
  const eqPoints = curvePoints ? applyFiltersToPoints(curvePoints, active, 48000, side) : null
  if (curvePoints) {
    const before = inEarPpr(curvePoints, rig, targetKey, baseTargetPoints)
    const after = inEarPpr(eqPoints, rig, targetKey, baseTargetPoints)
    if (before !== null && after !== null) ppr = { before, after }
  }
  if (curvePoints && targetPoints) {
    const before = calcPreferenceScore(curvePoints, targetPoints)
    const after = calcPreferenceScore(eqPoints, targetPoints)
    if (before && after) fit = { before: before.score, after: after.score }
  }
  return {
    title: curveName || 'Custom EQ',
    subtitle: targetName ? `EQ toward ${targetName}` : 'Parametric EQ',
    rows: active.map((f) => ({
      type: channelOf(f) ? `${f.type} ${f.ch}` : f.type,
      freq: `${Math.round(f.freq)} Hz`,
      gain: NO_GAIN.includes(f.type) ? '—' : `${sign(f.gain)} dB`,
      q: (+f.q).toFixed(2)
    })),
    preamp: `${sign(preamp)} dB`,
    fit,
    ppr
  }
}

export async function drawEqCard(model, svg, theme) {
  const C = theme !== 'light'
    ? { bg: '#14161a', panel: '#1d2026', text: '#d4d8df', sub: '#9aa0aa', ok: '#81c784', accent: '#4fc3f7' }
    : { bg: '#fafbfc', panel: '#eef0f3', text: '#23262b', sub: '#4d545e', ok: '#2e7d32', accent: '#0b7ba8' }
  const font = (px, w = 400) => `${w} ${px}px "Segoe UI", system-ui, sans-serif`
  const W = 1200
  const pad = 50
  const gw = W - 2 * pad
  const gh = Math.round((gw * 700) / 1300)
  const headerH = 180
  const rowH = 44
  const perCol = Math.ceil(model.rows.length / 2)
  const tableY = headerH + gh + 40
  const H = tableY + 120 + perCol * rowH + 100 // tinggi ikut bilangan filter, tanpa ruang kosong

  // nod seret EQ / titik editor ialah kawalan, bukan sebahagian graf yang dikongsi
  const clean = svg.cloneNode(true)
  clean.querySelectorAll('.eq-node, .edit-node').forEach((n) => n.remove())
  let hasBefore = false
  clean.querySelectorAll('.pre-eq').forEach((n) => {
    if (n.getAttribute('data-curve') === model.title) { n.removeAttribute('display'); hasBefore = true }
  })
  const img = await svgToImage(clean, C.bg)
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  const fitText = (text, max) => {
    let s = text
    while (ctx.measureText(s).width > max && s.length > 4) s = s.slice(0, -2)
    return s === text ? s : `${s}…`
  }
  const put = (text, x, y, color, f, align = 'left') => {
    ctx.fillStyle = color
    ctx.font = f
    ctx.textAlign = align
    ctx.fillText(text, x, y)
  }

  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, H)
  const scoreW = model.ppr ? 440 : 320 // ruang untuk skor di kanan atas
  ctx.font = font(56, 700)
  put(fitText(model.title, model.fit ? gw - scoreW : gw), pad, 90, C.text, font(56, 700))
  ctx.font = font(30)
  put(fitText(model.subtitle, model.fit ? gw - scoreW : gw), pad, 140, C.sub, font(30))
  if (model.fit) {
    put(`${model.fit.before} → ${model.fit.after}`, W - pad, 94, C.ok, font(60, 700), 'right')
    put(model.ppr ? `fit score  ·  PPR ${model.ppr.before} → ${model.ppr.after}` : 'fit score', W - pad, 140, C.sub, font(28), 'right')
  }

  ctx.drawImage(img, pad, headerH, gw, gh)
  if (hasBefore) put('Dashed = before EQ', W - pad, headerH + gh + 26, C.sub, font(22), 'right')

  ctx.fillStyle = C.panel
  ctx.fillRect(pad, tableY, gw, 70)
  put(`Pre-amp ${model.preamp}  ·  ${model.rows.length} filter${model.rows.length === 1 ? '' : 's'}`, pad + 24, tableY + 46, C.text, font(30, 700))
  const colW = gw / 2
  model.rows.forEach((r, i) => {
    const x = pad + 24 + Math.floor(i / perCol) * colW
    const y = tableY + 120 + (i % perCol) * rowH
    put(r.type, x, y, C.accent, font(28, 700))
    put(r.freq, x + 210, y, C.text, font(28), 'right')
    put(r.gain, x + 355, y, C.text, font(28), 'right')
    put(`Q ${r.q}`, x + 390, y, C.sub, font(28))
  })

  put('Made with IEMunity', pad, H - 50, C.accent, font(34, 700))
  put('github.com/getnotroll-hub/iemunity', W - pad, H - 50, C.sub, font(28), 'right')
  return canvas
}
