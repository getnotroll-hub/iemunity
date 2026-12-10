import { app, BrowserWindow, ipcMain, dialog, session } from 'electron'
import { join } from 'path'
import fs from 'fs'

// auto-update (GitHub releases) — hanya aktif dalam build packaged (bukan dev)
let autoUpdater = null
try {
  if (app.isPackaged) {
    autoUpdater = require('electron-updater').autoUpdater
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
  }
} catch (_) {}

const DATA_DIR = app.isPackaged
  ? join(process.resourcesPath, 'data')
  : join(__dirname, '../../data')
const CACHE_DIR = join(app.getPath('userData'), 'cache')
if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true })

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  'Referer': 'https://crinacle.com/graphing/'
}

// fetch dengan timeout — tanpa ini, network yang tergantung akan bekukan "Loading database" selamanya
const fetchT = (url, opts = {}, ms = 20000) => fetch(url, { ...opts, signal: AbortSignal.timeout(ms) })

// sumber yang gagal di-refresh (offline) — dilaporkan ke renderer selepas Refresh
const offlineSources = new Map() // nama sumber → sebab ringkas

// Sebab kegagalan yang boleh dibaca (dulu hanya "unreachable" tanpa petunjuk — tak dapat bezakan offline, DNS, firewall, sijil, rate limit)
function reasonOf(e) {
  if (!e) return 'unknown error'
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'timed out'
  // sambungan ditolak/IPv4+IPv6 gagal dibungkus dalam AggregateError (cause.errors[]) — ambil kod sebenar
  const code = e.cause && (e.cause.code || (Array.isArray(e.cause.errors) && e.cause.errors[0] && e.cause.errors[0].code) || e.cause.errno)
  if (code) return String(code) // ENOTFOUND (DNS), ECONNREFUSED, ETIMEDOUT, CERT_*, UND_ERR_CONNECT_TIMEOUT …
  return String(e.message || e).slice(0, 70)
}

// rig -> { bookUrl, dataDir } on crinacle.com
// NOTE: GRAS 43AG-7 & EARS+711 (headphones) data tidak publicly accessible (403/404
// tanpa session premium crinacle) — hanya IEM rigs yang disokong
const CRINACLE_SOURCES = {
  'Bruel & Kjaer 4620': { bookUrl: 'https://crinacle.com/graphing/data_4620/phone_book.json', urlBase: 'https://crinacle.com/graphing/data_4620/', form: 'in-ear' },
  '711': { bookUrl: 'https://crinacle.com/graphing/data/phone_book.json', urlBase: 'https://crinacle.com/graphing/data/', form: 'in-ear' }
}

// AutoEq community databases — index bundled locally (data/autoeq_index.json),
// measurements fetched on demand via jsDelivr CDN (no GitHub rate limit)
const AUTOEQ_RAW = (src, form, file) =>
  `https://cdn.jsdelivr.net/gh/jaakkopasanen/AutoEq@master/measurements/${encodeURIComponent(src)}/data/${form}/${encodeURIComponent(file)}`

function getAutoeqIndex() {
  // cache online (dari db-refresh) dulu, fallback ke bundled index
  const load = (list) => list.filter((m) => m && m.name && m.file && !/[?]{1}/.test(m.file))
  const cached = readJsonCache('autoeq_index')
  if (Array.isArray(cached) && cached.length) return load(cached)
  try {
    return load(JSON.parse(fs.readFileSync(join(DATA_DIR, 'autoeq_index.json'), 'utf-8')))
  } catch (_) {
    return []
  }
}

// Index AutoEq: GitHub `git/trees/master?recursive=1` KINI DIPOTONG (truncated:true, ~52k entri daripada >100k) —
// pendekatan lama sentiasa gagal dengan "tree truncated". Penyelesaian: senarai sumber (1 panggilan) kemudian
// satu pokok rekursif PER sumber (~25 panggilan; had tanpa auth 60/jam). Sumber yang gagal mengekalkan entri lama.
const AUTOEQ_RIG_MAP = {
  'Super Review': '5128-ish', 'oratory1990': 'HMS II.3', 'Kazi': '711', 'Fahryst': '711',
  'Bakkwatan': '711', 'Filk': '711', 'Harpo': '711', 'HypetheSonics': '711', 'kr0mka': '711',
  'freeryder05': '711', 'Jaytiss': '711', 'RikudouGoku': '711', "Ted's Squig Hoard": '711',
  'ToneDeafMonk': '711', 'DHRME': '711', 'Auriculares Argentina': '711', 'Hi End Portable': '711',
  'Kuulokenurkka': '711', 'Rtings': 'Rtings', 'rtings': 'Rtings', 'Innerfidelity': 'Innerfidelity',
  'Headphone.com Legacy': 'Headphone.com', 'Regan Cipher': '711'
}

async function ghApi(path) {
  const r = await fetchT(`https://api.github.com/repos/jaakkopasanen/AutoEq/${path}`, {
    headers: { 'User-Agent': 'IEMunity', Accept: 'application/vnd.github+json' }
  }, 45000)
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? `GitHub rate limit (HTTP ${r.status}) — try again in an hour` : `GitHub API HTTP ${r.status}`)
  return r.json()
}

async function refreshAutoeqIndex() {
  const root = await ghApi('git/trees/master')
  const measurements = root.tree.find((t) => t.path === 'measurements' && t.type === 'tree')
  if (!measurements) throw new Error('AutoEq repository layout changed (no measurements folder)')
  const sources = (await ghApi(`git/trees/${measurements.sha}`)).tree.filter((t) => t.type === 'tree' && t.path !== 'crinacle') // crinacle: phone book sendiri
  const previous = getAutoeqIndex()
  const models = []
  const failedSources = []
  let firstError = null
  for (const src of sources) {
    try {
      const j = await ghApi(`git/trees/${src.sha}?recursive=1`)
      if (j.truncated) throw new Error('listing truncated')
      for (const t of j.tree) {
        if (t.type !== 'blob') continue
        const m = t.path.match(/^data\/(in-ear|over-ear|earbud)\/(.+)\.csv$/)
        if (!m) continue
        const name = m[2]
        const words = name.split(' ')
        const brand = words[0].length <= 2 && words.length > 1 ? words.slice(0, 2).join(' ') : words[0]
        models.push({ name, rig: AUTOEQ_RIG_MAP[src.path] || '711', brand, source: src.path, form: m[1], file: name + '.csv' })
      }
    } catch (e) {
      failedSources.push(src.path)
      firstError = firstError || e
    }
  }
  if (!models.length) throw firstError || new Error('No AutoEq measurements found')
  // sumber yang gagal: kekalkan entri sebelumnya supaya satu kegagalan tak membuang berpuluh-puluh ribu model
  for (const m of previous) if (failedSources.includes(m.source)) models.push(m)
  writeJsonCache('autoeq_index', models)
  return { count: models.length, failedSources, firstError }
}

// squig.link partner sites — phone book + REW-style txt measurements
const SQUIG_SITES = [
  { name: 'aftersound', url: 'https://aftersound.squig.link/', rig: '711' },
  { name: 'precog', url: 'https://precog.squig.link/', rig: '711' },
  { name: 'pw', url: 'https://pw.squig.link/', rig: '711' },
  { name: 'kazi', url: 'https://kazi.squig.link/', rig: '711' },
  { name: 'rg', url: 'https://rg.squig.link/', rig: '711' },
  { name: 'bedrock', url: 'https://bedrock.squig.link/', rig: '711' }
]

let squigBooksCache = null

async function getSquigBooks() {
  if (squigBooksCache) return squigBooksCache
  squigBooksCache = await Promise.all(
    SQUIG_SITES.map(async (site) => {
      let book = null
      try {
        const r = await fetchT(site.url + 'data/phone_book.json', { headers: BROWSER_HEADERS })
        if (!r.ok) throw new Error(String(r.status))
        book = await r.json()
        writeJsonCache(`book_squig_${site.name}`, book)
      } catch (squigErr) {
        // offline fallback: cached phone book
        offlineSources.set(`squig.link/${site.name}`, reasonOf(squigErr))
        book = readJsonCache(`book_squig_${site.name}`)
      }
      if (!book) return { site, models: [] }
      const models = []
      for (const m of book) {
        for (const p of m.phones) {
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
      return { site, models: models.filter((x) => x.file) }
    })
  )
  return squigBooksCache
}

function parseSquigRew(text) {
  // squig txt formats: tab-separated, comma, atau space-separated (REW "Freq(Hz) SPL(dB) Phase")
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

function parseAutoeqCsv(content) {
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

let phoneBooksPromise = null

// baca cache measurement; fail rosak dibuang supaya dimuat turun semula (bukan crash selamanya)
function readPointsCache(file) {
  if (!fs.existsSync(file)) return null
  try {
    const pts = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (Array.isArray(pts) && pts.length) return pts
  } catch (_) {}
  try { fs.rmSync(file) } catch (_) {}
  return null
}

function readJsonCache(key) {
  try {
    return JSON.parse(fs.readFileSync(join(CACHE_DIR, key + '.json'), 'utf-8'))
  } catch (_) {
    return null
  }
}

function writeJsonCache(key, data) {
  try {
    fs.writeFileSync(join(CACHE_DIR, key + '.json'), JSON.stringify(data))
  } catch (_) {}
}

// Cache PROMISE (bukan hasil separuh siap) — panggilan serentak (StrictMode / refresh) kongsi satu fetch
// dan tak pernah dapat objek kosong separuh jalan.
function getPhoneBooks() {
  if (!phoneBooksPromise) {
    phoneBooksPromise = (async () => {
      const books = {}
      await Promise.all(
        Object.entries(CRINACLE_SOURCES).map(async ([rig, src]) => {
          try {
            const r = await fetchT(src.bookUrl, { headers: BROWSER_HEADERS })
            if (!r.ok) throw new Error(`HTTP ${r.status}`)
            books[rig] = await r.json()
            writeJsonCache(`book_crinacle_${rig}`, books[rig])
          } catch (e) {
            // offline fallback: cached phone book dari run sebelumnya
            offlineSources.set(`crinacle/${rig}`, reasonOf(e))
            books[rig] = readJsonCache(`book_crinacle_${rig}`) || []
          }
        })
      )
      return books
    })()
  }
  return phoneBooksPromise
}

function bookToModels(book, rig) {
  const models = []
  for (const manufacturer of book) {
    const mName = manufacturer.suffix ? `${manufacturer.name} ${manufacturer.suffix}` : manufacturer.name
    for (const model of manufacturer.phones) {
      if (typeof model === 'string') {
        models.push({ brand: mName, name: `${mName} ${model}`, files: [model.trim()], rig })
      } else {
        const base = `${mName} ${model.name}`
        if (model.suffix && Array.isArray(model.file) && Array.isArray(model.suffix)) {
          model.file.forEach((f, i) => {
            models.push({ brand: mName, name: `${base} ${model.suffix[i]}`, files: [f.trim()], rig })
          })
        } else if (Array.isArray(model.file)) {
          if (model.file.length > 1 && model.file.length === new Set(model.file.map((f) => f.replace(/\s+[LR]\d?\.txt$/i, ''))).size) {
            // multiple distinct measurements = variants
            model.file.forEach((f) => models.push({ brand: mName, name: `${base} (${f.replace(/\.txt$/i, '')})`, files: [f.trim()], rig }))
          } else {
            models.push({ brand: mName, name: base, files: model.file.map((f) => f.trim()), rig })
          }
        } else {
          models.push({ brand: mName, name: base, files: [(model.file || model.name).toString().trim()], rig })
        }
      }
    }
  }
  return models
}

async function fetchWithHeaders(url) {
  const res = await fetchT(url, { headers: BROWSER_HEADERS })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

// Resolve actual filename on server — phone book names sometimes differ from
// actual file names (e.g. "Sa6 (On)" vs "SA6 (On)", "NM2 Plus" vs "NM2+")
const FILENAME_FIXES = {
  'Sa6 (On)': 'SA6 (On)',
  'Sa6 Mk2 (On)': 'SA6 Mk2 (On)',
  'NM2 Plus': 'NM2+',
  'Voyager 3 00': 'Voyager 3 (00)',
  'Voyager 3 10': 'Voyager 3 (10)',
  'Voyager 3 02': 'Voyager 3 (02)',
  'Voyager 3 12': 'Voyager 3 (12)',
  'NF2u': 'NF-2U',
  'T5 Tin': 'T5'
}

async function fetchMeasurementFile(urlBase, fileName, channel) {
  const candidates = [fileName]
  if (FILENAME_FIXES[fileName]) candidates.push(FILENAME_FIXES[fileName])
  // generic fallbacks: brand-less name, case variants
  const stripped = fileName.replace(/\s*\([^)]*\)\s*$/, '').trim()
  if (stripped !== fileName) candidates.push(stripped)
  const upper = fileName.toUpperCase()
  if (upper !== fileName) candidates.push(upper)

  for (const name of candidates) {
    const url = urlBase + encodeURIComponent(`${name} ${channel}.txt`)
    try {
      const text = await fetchWithHeaders(url)
      const points = parseRewCsv(text)
      if (points.length > 0) return points
    } catch (_) {
      // try next candidate
    }
  }
  return null
}

function parseRewCsv(text) {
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

function loadTargets() {
  const dir = join(DATA_DIR, 'targets')
  const targets = {}
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.csv')) continue
    const content = fs.readFileSync(join(dir, f), 'utf-8')
    const lines = content.split(/\r?\n/).slice(1)
    const points = []
    for (const l of lines) {
      const [fr, v] = l.split(',')
      const f = parseFloat(fr)
      const db = parseFloat(v)
      if (isFinite(f) && isFinite(db)) points.push([f, db])
    }
    targets[f.replace('.csv', '')] = { name: f.replace('.csv', ''), points }
  }
  return targets
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 760, // layout responsif (sidebar jadi overlay di bawah 1000px)
    minHeight: 560,
    title: 'IEMunity',
    backgroundColor: '#0f1114', // elak kelip putih sebelum renderer siap
    icon: join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  // Fail yang di-drop di luar zon drop (cth. atas sidebar) akan NAVIGATE window ke fail itu
  // dan hilangkan seluruh state — sekat. Reload ke URL yang sama masih dibenarkan.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, navUrl) => {
    if (navUrl !== win.webContents.getURL()) e.preventDefault()
  })
  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  // Grant WebHID & Web Serial device access (device PEQ feature)
  const ses = session.defaultSession
  ses.setDevicePermissionHandler((_details) => true)

  // WebHID: kalau tepat 1 device, auto-pick; kalau lebih, jangan panggil callback kosong (cancel request)
  // biarkan default Electron picker handle multi-device
  ses.on('select-hid-device', (event, details, callback) => {
    if (details.deviceList && details.deviceList.length === 1) {
      callback(details.deviceList[0].deviceId)
      return
    }
    // >1 device — jangan callback() kosong (cancel); biarkan Electron tunjuk picker
    // hanya callback kalau nak pilih secara programatik, jadi kita tidak campur tangan
  })
  // Allow all HID devices to be listed in the picker (vendor filters are applied
  // by the renderer via requestDevice filters)
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, _mediaOrigin) => {
    if (permission === 'hid' || permission === 'serial' || permission === 'media' || permission === 'clipboard-sanitized-write' || permission === 'clipboard-read') return true
    return false
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.handle('db-refresh', async () => {
  // JANGAN padam cache phone book dulu — kalau offline, fetch gagal dan database jadi kosong.
  // Fetch berjaya akan overwrite cache; gagal = kekal guna cache lama.
  phoneBooksPromise = null
  squigBooksCache = null
  offlineSources.clear()
  await getPhoneBooks()
  await getSquigBooks()
  // refresh AutoEq index online (kalau GitHub API rate-limit, bundled index kekal)
  let autoeqCount = null
  try {
    const r = await refreshAutoeqIndex()
    autoeqCount = r.count
    if (r.failedSources.length) offlineSources.set(`AutoEq (${r.failedSources.length} sources kept from cache)`, reasonOf(r.firstError))
  } catch (e) {
    offlineSources.set('AutoEq (GitHub)', reasonOf(e))
  }
  return { autoeqCount, failed: [...offlineSources].map(([name, why]) => `${name} — ${why}`) }
})

ipcMain.handle('db-status', () => ({ failed: [...offlineSources].map(([name, why]) => `${name} — ${why}`) }))

ipcMain.handle('db-clear-measurement-cache', async () => {
  let removed = 0
  for (const f of fs.readdirSync(CACHE_DIR)) {
    if (!f.startsWith('book_')) {
      fs.rmSync(join(CACHE_DIR, f))
      removed++
    }
  }
  return { removed }
})

ipcMain.handle('db-cache-info', () => {
  let books = 0
  let measurements = 0
  let bytes = 0
  for (const f of fs.readdirSync(CACHE_DIR)) {
    const size = fs.statSync(join(CACHE_DIR, f)).size
    bytes += size
    if (f.startsWith('book_')) books++
    else measurements++
  }
  return { books, measurements, mb: Math.round(bytes / 1e5) / 10 }
})

ipcMain.handle('db-index', async () => {
  const books = await getPhoneBooks()
  const models = []
  for (const [rig, book] of Object.entries(books)) {
    for (const m of bookToModels(book, rig)) models.push(m)
  }
  // community AutoEq databases (bundled index)
  models.push(...getAutoeqIndex())
  // squig.link partner sites
  const squig = await getSquigBooks()
  for (const { site, models: sm } of squig) {
    for (const m of sm) models.push({ name: m.name, rig: site.rig, brand: m.brand, source: site.name, files: [m.file], squigSite: site.url })
  }
  return models.map(({ name, rig, brand, files, source, form }) => ({ name, rig, brand, files, source, form }))
})

ipcMain.handle('db-measurements', async (_e, name, rig, source) => {
  // Entri crinacle tiada `source`. Kalau nama+rig sama wujud juga dalam AutoEq (rig '711' dikongsi),
  // lookup tanpa source dulu-dulu padan AutoEq yang salah. Jadi: tiada source → cuba crinacle dulu.
  const books = await getPhoneBooks()
  const crinModel = !source && books[rig] ? bookToModels(books[rig], rig).find((x) => x.name === name) : null

  // community AutoEq source? (source disambiguates duplicate name+rig entries)
  const aq = crinModel ? null : getAutoeqIndex().find((x) => x.name === name && x.rig === rig && (source ? x.source === source : true))
  if (aq) {
    const cacheKey = `autoeq_${aq.source}_${aq.form}_${aq.file}`.replace(/[^a-zA-Z0-9_-]/g, '_')
    const cacheFile = join(CACHE_DIR, cacheKey + '.json')
    const cachedPts = readPointsCache(cacheFile)
    if (cachedPts) return { AVG: cachedPts }
    const src = aq
    const tryUrls = [
      AUTOEQ_RAW(src.source, src.form, src.file),
      `https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/measurements/${encodeURIComponent(src.source)}/data/${src.form}/${encodeURIComponent(src.file)}`
    ]
    let text = null
    for (const u of tryUrls) {
      try {
        text = await fetchWithHeaders(u)
        break
      } catch (_) {}
    }
    if (!text) throw new Error('Measurement download failed (CDN + GitHub both failed)')
    const points = parseAutoeqCsv(text)
    if (!points.length) throw new Error('Empty measurement')
    fs.writeFileSync(cacheFile, JSON.stringify(points))
    return { AVG: points }
  }

  // squig.link partner site?
  const squig = crinModel ? [] : await getSquigBooks()
  for (const { site, models: sm } of squig) {
    if (source && site.name !== source) continue
    const sq = sm.find((x) => x.name === name)
    if (!sq) continue
    const out = {}
    for (const ch of ['L', 'R']) {
      const cacheKey = `squig_${site.name}_${sq.file}_${ch}`.replace(/[^a-zA-Z0-9_-]/g, '_')
      const cacheFile = join(CACHE_DIR, cacheKey + '.json')
      let points = readPointsCache(cacheFile)
      if (!points) {
        const url = site.url + 'data/' + encodeURIComponent(`${sq.file} ${ch}.txt`)
        try {
          const text = await fetchWithHeaders(url)
          points = parseSquigRew(text)
        } catch (_) {
          points = null
        }
        if (points && points.length) fs.writeFileSync(cacheFile, JSON.stringify(points))
      }
      if (points && points.length > 0) out[ch] = points
    }
    if (out.L || out.R) return out
  }

  const book = books[rig]
  if (!book) throw new Error('Unknown rig')
  const m = crinModel || bookToModels(book, rig).find((x) => x.name === name)
  if (!m) throw new Error('Model not found')
  const out = {}
  const urlBase = CRINACLE_SOURCES[rig].urlBase
  for (const fileName of m.files) {
    for (const ch of ['L', 'R']) {
      const cacheKey = `${rig}_${fileName}_${ch}`.replace(/[^a-zA-Z0-9_-]/g, '_')
      const cacheFile = join(CACHE_DIR, cacheKey + '.json')
      let points = readPointsCache(cacheFile)
      if (!points) {
        points = await fetchMeasurementFile(urlBase, fileName, ch)
        if (points) fs.writeFileSync(cacheFile, JSON.stringify(points))
      }
      if (points && points.length > 0) out[ch] = points
    }
  }
  if (!out.L && !out.R) throw new Error(`Measurement data not found for "${m.files.join(', ')}" on server`)
  return out
})

ipcMain.handle('db-targets', () => loadTargets())

// ── auto-update IPC ──
ipcMain.handle('update-check', async () => {
  if (!autoUpdater) return { available: false, reason: 'dev-mode atau updater tak available' }
  try {
    const result = await autoUpdater.checkForUpdates()
    const current = app.getVersion()
    const latest = result?.updateInfo?.version
    // guna keputusan semver electron-updater — `latest !== current` tersilap tawar "update" bila
    // versi pasang lebih baru daripada release (cth. build dev/pre-release)
    const newer = result?.isUpdateAvailable ?? (latest && latest !== current)
    if (latest && newer) {
      return { available: true, current, latest, notes: (result.updateInfo.releaseNotes || '').toString().slice(0, 500) }
    }
    return { available: false, current, latest: latest || current }
  } catch (e) {
    return { available: false, reason: e.message }
  }
})

ipcMain.handle('update-download', async (_e) => {
  if (!autoUpdater) return { ok: false, reason: 'dev-mode' }
  return new Promise((resolve) => {
    const onProgress = (info) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (win && !win.isDestroyed()) win.webContents.send('update-progress', { percent: info.percent, mb: Math.round(info.transferred / 1e5) / 10 })
    }
    const onDone = () => { cleanup(); resolve({ ok: true }) }
    const onErr = (err) => { cleanup(); resolve({ ok: false, reason: err.message }) }
    const cleanup = () => {
      autoUpdater.off('download-progress', onProgress)
      autoUpdater.off('update-downloaded', onDone)
      autoUpdater.off('error', onErr)
    }
    autoUpdater.on('download-progress', onProgress)
    autoUpdater.once('update-downloaded', onDone)
    autoUpdater.once('error', onErr)
    autoUpdater.downloadUpdate().catch(onErr)
  })
})

ipcMain.handle('update-install', () => {
  if (!autoUpdater) return false
  autoUpdater.quitAndInstall()
  return true
})

ipcMain.handle('import-file', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Measurement data', extensions: ['csv', 'txt', 'json'] }]
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]
  const content = fs.readFileSync(filePath, 'utf-8')
  return { name: filePath.split(/[\\/]/).pop().replace(/\.[^.]+$/, ''), content, ext: filePath.split('.').pop().toLowerCase() }
})

ipcMain.handle('import-url', async (_event, url) => {
  let parsed
  try { parsed = new URL(url) } catch (_) { throw new Error('Invalid URL') }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Only http(s) URLs are supported')
  const res = await fetchT(url, {}, 20000)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const content = await res.text()
  const clean = url.split(/[?#]/)[0]
  const ext = clean.split('.').pop().toLowerCase()
  return { name: clean.split(/[\\/]/).pop().replace(/\.[^.]+$/, ''), content, ext: ['csv', 'json', 'txt'].includes(ext) ? ext : 'csv' }
})

ipcMain.handle('save-preset', async (_event, data) => {
  const result = await dialog.showSaveDialog({
    defaultPath: 'preset.json',
    filters: [{ name: 'Preset', extensions: ['json'] }]
  })
  if (result.canceled || !result.filePath) return false
  fs.writeFileSync(result.filePath, JSON.stringify(JSON.parse(data), null, 2), 'utf-8')
  return true
})

// dipakai untuk import preset JSON DAN fail EQ teks (.txt/.parametric) — filter asal "json sahaja"
// menyebabkan "Import EQ" tak boleh pilih fail EQ langsung
ipcMain.handle('load-preset', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [
      { name: 'Preset / EQ files', extensions: ['json', 'txt', 'parametric', 'csv'] },
      { name: 'All files', extensions: ['*'] }
    ]
  })
  if (result.canceled || result.filePaths.length === 0) return null
  return fs.readFileSync(result.filePaths[0], 'utf-8')
})

ipcMain.handle('save-text', async (_e, defaultName, data) => {
  // filter ikut sambungan nama default (csv/json/parametric/txt) — dulu semua dipaksa "txt"
  const ext = (String(defaultName).split('.').pop() || 'txt').toLowerCase()
  const result = await dialog.showSaveDialog({
    defaultPath: defaultName,
    filters: [{ name: `${ext.toUpperCase()} file`, extensions: [ext] }, { name: 'All files', extensions: ['*'] }]
  })
  if (result.canceled || !result.filePath) return false
  fs.writeFileSync(result.filePath, data, 'utf-8')
  return true
})

// Tulis beberapa fail EQ (satu klik untuk semua format) ke subfolder dalam folder pilihan user
const safeName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 80) || 'EQ'
ipcMain.handle('save-files', async (_e, folderName, files) => {
  if (!Array.isArray(files) || !files.length) return null
  const pick = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'], title: 'Choose where to save the EQ profiles' })
  if (pick.canceled || !pick.filePaths.length) return null
  const dir = join(pick.filePaths[0], safeName(folderName))
  fs.mkdirSync(dir, { recursive: true })
  let count = 0
  for (const f of files) {
    if (!f || typeof f.name !== 'string' || typeof f.text !== 'string') continue
    fs.writeFileSync(join(dir, safeName(f.name)), f.text, 'utf-8')
    count++
  }
  return { dir, count }
})

// Import graf dari pautan kongsi squig.link: https://<site>.squig.link/?share=Name_1,Name_2
// Hanya hos *.squig.link / squig.link dibenarkan (renderer tak patut boleh minta server arbitrari melalui laluan ini).
ipcMain.handle('import-squig', async (_e, rawUrl) => {
  let u
  try { u = new URL(rawUrl) } catch (_) { throw new Error('Invalid URL') }
  if (u.protocol !== 'https:' || !(u.hostname === 'squig.link' || u.hostname.endsWith('.squig.link'))) {
    throw new Error('Only https://…squig.link share links are supported')
  }
  const share = u.searchParams.get('share')
  if (!share) throw new Error('No ?share= list in this link — open a graph on squig.link, add curves, then use its Share button')
  const names = share.split(',').map((s) => s.replace(/_/g, ' ').trim()).filter(Boolean).slice(0, 10)
  const basePath = u.pathname.endsWith('/') ? u.pathname : u.pathname.replace(/[^/]*$/, '')
  const dataBase = `${u.origin}${basePath}data/`
  const out = []
  const failed = []
  for (const name of names) {
    const channels = {}
    for (const ch of ['L', 'R']) {
      try {
        const text = await fetchWithHeaders(dataBase + encodeURIComponent(`${name} ${ch}.txt`))
        const pts = parseSquigRew(text)
        if (pts.length > 1) channels[ch] = pts
      } catch (_) {}
    }
    if (channels.L || channels.R) out.push({ name, channels })
    else failed.push(name)
  }
  return { curves: out, failed, site: u.hostname }
})

// ── Equalizer APO: tulis terus ke folder config & sertakan dengan "Include:" ──
// Fail EQ kita sendiri (iemunity.txt) + satu baris Include dalam config.txt. config.txt disandarkan sekali
// (config.txt.iemunity-backup) sebelum diubah. Sintaks: "Include: <nama fail>" — dokumentasi rasmi Equalizer APO.
const APO_FILE = 'iemunity.txt'
const APO_INCLUDE_RE = /^\s*Include:\s*iemunity\.txt\s*$/im
function findApoDir() {
  // Penggantian eksplisit untuk ujian/pembangun — supaya ujian automatik TIDAK menulis ke pemasangan APO sebenar.
  const override = process.env.IEMUNITY_APO_DIR
  if (override) return fs.existsSync(join(override, 'config.txt')) ? override : null
  const roots = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], 'C:\\Program Files'].filter(Boolean)
  for (const r of roots) {
    const dir = join(r, 'EqualizerAPO', 'config')
    if (fs.existsSync(join(dir, 'config.txt'))) return dir
  }
  return null
}
function apoWriteError(e) {
  if (e && (e.code === 'EACCES' || e.code === 'EPERM')) {
    return new Error('Windows denied write access to the Equalizer APO config folder. Run IEMunity as administrator once, or give your user Modify permission on that folder.')
  }
  return e
}
ipcMain.handle('apo-detect', () => {
  if (process.platform !== 'win32') return { found: false, reason: 'Equalizer APO is Windows-only' }
  const dir = findApoDir()
  if (!dir) return { found: false, reason: 'Equalizer APO was not found in Program Files' }
  let included = false
  try { included = APO_INCLUDE_RE.test(fs.readFileSync(join(dir, 'config.txt'), 'utf-8')) } catch (_) {}
  let active = false
  try { active = fs.readFileSync(join(dir, APO_FILE), 'utf-8').split(/\r?\n/).some((l) => /^\s*(Preamp|Filter)/i.test(l)) } catch (_) {}
  return { found: true, dir, included, active }
})
ipcMain.handle('apo-apply', (_e, text) => {
  const dir = findApoDir()
  if (!dir) throw new Error('Equalizer APO was not found')
  if (typeof text !== 'string' || !/^\s*(Preamp|Filter)/im.test(text)) throw new Error('Nothing to apply — create some EQ filters first')
  try {
    const cfg = join(dir, 'config.txt')
    const backup = join(dir, 'config.txt.iemunity-backup')
    const current = fs.readFileSync(cfg, 'utf-8')
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, current, 'utf-8')
    fs.writeFileSync(join(dir, APO_FILE), `# Written by IEMunity — edit in the app, not here\n${text}`, 'utf-8')
    if (!APO_INCLUDE_RE.test(current)) {
      // Kekalkan bait asal config.txt: hanya TAMBAH baris (dengan EOL fail itu sendiri). Dulu `replace(/\s*$/, '')` membuang
      // ruang putih hujung baris terakhir pengguna.
      const eol = current.includes('\r\n') ? '\r\n' : '\n'
      const sep = current.length === 0 || /\n$/.test(current) ? '' : eol
      fs.appendFileSync(cfg, `${sep}Include: ${APO_FILE}${eol}`, 'utf-8')
    }
    return { ok: true, dir }
  } catch (e) {
    throw apoWriteError(e)
  }
})
// "Matikan": kosongkan fail EQ kita tetapi biarkan Include (togol on/off tanpa ubah config.txt lagi)
ipcMain.handle('apo-disable', () => {
  const dir = findApoDir()
  if (!dir) throw new Error('Equalizer APO was not found')
  try {
    fs.writeFileSync(join(dir, APO_FILE), '# IEMunity EQ is switched off\n', 'utf-8')
    return { ok: true, dir }
  } catch (e) {
    throw apoWriteError(e)
  }
})

// Laporan PDF: imej PNG laporan → halaman PDF (printToPDF melalui tetingkap tersembunyi)
ipcMain.handle('save-pdf', async (_e, pngDataUrl, defaultName, landscape) => {
  if (typeof pngDataUrl !== 'string' || !pngDataUrl.startsWith('data:image/png;base64,')) throw new Error('Invalid report image')
  const pick = await dialog.showSaveDialog({ defaultPath: defaultName || 'report.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (pick.canceled || !pick.filePath) return false
  const tmp = join(app.getPath('temp'), `iemunity-report-${Date.now()}.html`)
  // fail sementara (bukan data: URL) — URL navigasi data: dihadkan ~2 MB oleh Chromium
  fs.writeFileSync(tmp, `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4 ${landscape ? 'landscape' : 'portrait'};margin:0}html,body{margin:0;height:100%}img{width:100%;height:100%;object-fit:contain;display:block}</style></head><body><img src="${pngDataUrl}"></body></html>`)
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  try {
    await win.loadFile(tmp)
    const pdf = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true })
    fs.writeFileSync(pick.filePath, pdf)
    return true
  } finally {
    win.destroy()
    try { fs.rmSync(tmp) } catch (_) {}
  }
})

ipcMain.handle('open-audio-file', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'] }]
  })
  if (result.canceled || result.filePaths.length === 0) return null
  // renderer perlukan file:// URL untuk fetch dalam Electron — encode path parts
  const p = result.filePaths[0]
  return 'file:///' + p.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')
})
