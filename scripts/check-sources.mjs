// Semak format sumber data luar (Crinacle, squig.link, AutoEq) dengan parser SEBENAR aplikasi.
// Dijalankan mingguan oleh .github/workflows/sources.yml supaya perubahan format (cth. Crinacle menukar 711 kepada TAB)
// dikesan sebelum pengguna melaporkan "Measurement data not found". Penggunaan: node scripts/check-sources.mjs
import fs from 'node:fs'
import { parseRewCsv, parseSquigRew, parseAutoeqCsv, bookToModels, squigBookToModels } from '../src/main/parsers.js'

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36', Referer: 'https://crinacle.com/graphing/' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(url, { json = false, headers = UA, retries = 2 } = {}) {
  let last
  for (let i = 0; i <= retries; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(25000) })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return json ? await r.json() : await r.text()
    } catch (e) {
      last = e
      await sleep(1500 * (i + 1))
    }
  }
  throw new Error(`${url} — ${last.message}${last.cause?.code ? ` (${last.cause.code})` : ''}`)
}

// pilih n elemen sekata merentasi senarai (bukan hanya yang awal)
const sample = (list, n) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[Math.floor((i * list.length) / Math.min(n, list.length))])

function plausible(points) {
  if (points.length < 50) return `only ${points.length} points`
  const fs_ = points.map((p) => p[0])
  if (Math.min(...fs_) > 100 || Math.max(...fs_) < 8000) return 'frequency range looks wrong'
  const vs = points.map((p) => p[1])
  if (!vs.every(Number.isFinite) || Math.max(...vs) - Math.min(...vs) > 120) return 'dB values look wrong'
  return null
}

const checks = []
const check = (name, fn) => checks.push({ name, fn })

// 1) Crinacle (5128 / 711)
for (const [rig, base] of [['4620', 'https://crinacle.com/graphing/data_4620/'], ['711', 'https://crinacle.com/graphing/data/']]) {
  check(`crinacle ${rig}`, async () => {
    const book = await get(`${base}phone_book.json`, { json: true })
    const models = bookToModels(book, rig)
    if (models.length < 300) throw new Error(`phone book shrank to ${models.length} models`)
    let good = 0
    const notes = []
    for (const m of sample(models, 4)) {
      for (const ch of ['L', 'R']) {
        try {
          const pts = parseRewCsv(await get(`${base}${encodeURIComponent(`${m.files[0]} ${ch}.txt`)}`, { retries: 1 }))
          const bad = plausible(pts)
          if (!bad) { good++; break }
          notes.push(`${m.name}: ${bad}`)
        } catch (e) { notes.push(`${m.name} ${ch}: ${e.message.split('—').pop().trim()}`) }
      }
    }
    if (good < 2) throw new Error(`only ${good}/4 sampled measurements parsed (${notes.join('; ')})`)
    return `${models.length} models, ${good}/4 sampled measurements parsed`
  })
}

// 2) squig.link partner sites
for (const site of ['aftersound', 'precog', 'pw', 'kazi', 'rg', 'bedrock']) {
  check(`squig.link/${site}`, async () => {
    const base = `https://${site}.squig.link/`
    const models = squigBookToModels(await get(`${base}data/phone_book.json`, { json: true }))
    if (models.length < 30) throw new Error(`phone book has only ${models.length} models`)
    let good = 0
    for (const m of sample(models, 3)) {
      try {
        const pts = parseSquigRew(await get(`${base}data/${encodeURIComponent(`${m.file} L.txt`)}`, { retries: 1 }))
        if (!plausible(pts)) good++
      } catch { /* sebahagian model tiada saluran L — tak apa */ }
    }
    if (good < 1) throw new Error('none of 3 sampled measurements parsed')
    return `${models.length} models, ${good}/3 sampled parsed`
  })
}

// 3) AutoEq melalui jsDelivr (indeks yang dibundel) + susunan repositori
check('AutoEq (jsDelivr + repo layout)', async () => {
  const idx = JSON.parse(fs.readFileSync(new URL('../data/autoeq_index.json', import.meta.url), 'utf8'))
  let good = 0
  for (const m of sample(idx.filter((x) => x.file && x.source && x.form), 4)) {
    const u = `https://cdn.jsdelivr.net/gh/jaakkopasanen/AutoEq@master/measurements/${encodeURIComponent(m.source)}/data/${m.form}/${encodeURIComponent(m.file)}`
    try {
      const txt = await get(u, { retries: 1 })
      if (!/^\s*frequency\s*,\s*raw/i.test(txt)) continue
      if (!plausible(parseAutoeqCsv(txt))) good++
    } catch { /* model mungkin dialih keluar */ }
  }
  if (good < 2) throw new Error(`only ${good}/4 sampled AutoEq files parsed — the layout or CSV header may have changed`)
  const gh = process.env.GITHUB_TOKEN ? { 'User-Agent': 'IEMunity-check', Accept: 'application/vnd.github+json', Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : { 'User-Agent': 'IEMunity-check', Accept: 'application/vnd.github+json' }
  const root = await get('https://api.github.com/repos/jaakkopasanen/AutoEq/git/trees/master', { json: true, headers: gh })
  if (!root.tree.some((t) => t.path === 'measurements' && t.type === 'tree')) throw new Error('AutoEq repo no longer has a top-level "measurements" folder')
  return `${good}/4 sampled files parsed, repo layout OK`
})

let failed = 0
for (const c of checks) {
  try {
    console.log(`PASS  ${c.name} — ${await c.fn()}`)
  } catch (e) {
    failed++
    console.log(`FAIL  ${c.name} — ${e.message}`)
  }
}
console.log(`\n${failed} of ${checks.length} source checks failed`)
process.exit(failed ? 1 : 0)
