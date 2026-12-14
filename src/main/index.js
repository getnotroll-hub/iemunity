import { app, BrowserWindow, ipcMain, dialog, session, shell, Tray, Menu, globalShortcut, nativeImage } from 'electron'
import { join, dirname, basename } from 'path'
import fs from 'fs'
import { parseSquigRew, parseAutoeqCsv, parseRewCsv, bookToModels, squigBookToModels, isMeasurementCacheFile, mayUseCrinacle } from './parsers'
import { lookup as dnsLookup } from 'dns/promises'
import https from 'node:https'
import { isPrivateAddress, allowPermission, readLimited } from './net'

// Log amaran/ralat ke konsol DAN fail (userData/iemunity.log, dipusing pada 512 KB) — dulu banyak kegagalan ditelan senyap
// sehingga punca masalah (cache rosak, sumber gagal, config APO tak boleh dibaca) mustahil dijejak.
const LOG_FILE = join(app.getPath('userData'), 'iemunity.log')
function logWarn(where, e) {
  const msg = e && e.message ? e.message : String(e)
  const line = `${new Date().toISOString()} [${where}] ${msg}`
  console.warn(line)
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 512 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old')
    fs.appendFileSync(LOG_FILE, line + '\n')
  } catch (err) {
    console.warn(`log write failed: ${err.message}`)
  }
}

// auto-update (GitHub releases) — hanya aktif dalam build packaged (bukan dev)
let autoUpdater = null
try {
  if (app.isPackaged) {
    autoUpdater = require('electron-updater').autoUpdater
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
  }
} catch (e) {
  logWarn('electron-updater unavailable', e)
}
// Build portable (zip win-unpacked) tiada pemasang NSIS → tiada "Uninstall IEMunity.exe" di sebelah exe. Ia tak boleh
// auto-update (quitAndInstall akan menjalankan pemasang), jadi semakan kemas kini guna API GitHub dan beri pautan muat turun.
const RELEASES_URL = 'https://github.com/getnotroll-hub/iemunity/releases/latest'
const IS_PORTABLE = app.isPackaged && !fs.existsSync(join(dirname(process.execPath), 'Uninstall IEMunity.exe'))
function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b).replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}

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

// ── Laman tersuai (dimasukkan pengguna): hanya alamat AWAM. Lihat fetchPublic di bawah. ──
// Sambungan DIPIN: nama hos diselesaikan sekali, semua alamatnya diperiksa, dan sambungan dibuat ke alamat yang sudah
// disahkan (opsyen lookup). Jadi DNS tak boleh ditukar antara pengesahan dan sambungan (DNS rebinding). TLS tetap guna
// nama hos asal untuk SNI dan pengesahan sijil. Redirect tidak diikuti; respons dihadkan 8 MB.
function fetchPublic(urlStr, opts = {}, ms = 20000) {
  return new Promise(async (resolve, reject) => {
    try {
      const u = new URL(urlStr)
      if (u.protocol !== 'https:') throw new Error('Only https sites are allowed')
      const addrs = await dnsLookup(u.hostname, { all: true })
      if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new Error('That address points to a private network')
      const pin = addrs[0]
      const req = https.request({
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: 'GET',
        headers: opts.headers || {},
        timeout: ms,
        lookup: (_host, o, cb) => (o && o.all ? cb(null, [{ address: pin.address, family: pin.family }]) : cb(null, pin.address, pin.family))
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400) {
          res.resume()
          return reject(new Error('Redirects are not followed for extra sites'))
        }
        const chunks = []
        let size = 0
        res.on('data', (c) => {
          size += c.length
          if (size > 8 * 1024 * 1024) { req.destroy(new Error('Response too large')); return }
          chunks.push(c)
        })
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8')
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            text: async () => text,
            json: async () => JSON.parse(text)
          })
        })
        res.on('error', reject)
      })
      // tamat masa idle sahaja tak cukup: pelayan boleh menitis byte perlahan-lahan. Tarikh akhir keseluruhan juga dikenakan.
      const deadline = setTimeout(() => req.destroy(new Error('timed out')), ms)
      req.on('close', () => clearTimeout(deadline))
      req.on('timeout', () => req.destroy(new Error('timed out')))
      req.on('error', reject)
      req.end()
    } catch (e) {
      reject(e)
    }
  })
}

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

// Laman squig.link TAMBAHAN yang dimasukkan pengguna (userData/custom-squig-sites.json). Hanya https awam, dan hanya
// dimasukkan selepas buku telefon sebenarnya dimuat turun dan diparse.
const CUSTOM_SITES_FILE = join(app.getPath('userData'), 'custom-squig-sites.json')
function loadCustomSites() {
  try {
    const a = JSON.parse(fs.readFileSync(CUSTOM_SITES_FILE, 'utf-8'))
    return Array.isArray(a) ? a.filter((s) => s && typeof s.url === 'string' && typeof s.name === 'string').slice(0, 20) : []
  } catch (e) {
    if (e.code !== 'ENOENT') logWarn('custom squig sites unreadable', e)
    return []
  }
}
function saveCustomSites(list) {
  fs.writeFileSync(CUSTOM_SITES_FILE, JSON.stringify(list, null, 2), 'utf-8')
}
function allSquigSites() {
  return [...SQUIG_SITES, ...loadCustomSites().map((s) => ({ name: s.name, url: s.url, rig: '711', custom: true }))]
}
function normaliseSiteUrl(raw) {
  let u
  try { u = new URL(String(raw || '').trim()) } catch (_) { throw new Error('Not a valid web address') }
  if (u.protocol !== 'https:') throw new Error('Use an https:// address')
  const h = u.hostname
  // tolak alamat tempatan / IP / intranet — laman ini diambil dari PC pengguna
  if (!h.includes('.') || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^[\d.]+$/.test(h) || h.includes(':')) {
    throw new Error('Only public website addresses are allowed')
  }
  return `${u.origin}/`
}

let squigBooksCache = null

async function getSquigBooks() {
  if (squigBooksCache) return squigBooksCache
  squigBooksCache = await Promise.all(
    allSquigSites().map(async (site) => {
      let book = null
      try {
        const bookUrl = site.url + 'data/phone_book.json'
        const r = site.custom ? await fetchPublic(bookUrl, { headers: BROWSER_HEADERS }) : await fetchT(bookUrl, { headers: BROWSER_HEADERS })
        if (!r.ok) throw new Error(String(r.status))
        book = await r.json()
        writeJsonCache(`book_squig_${site.name}`, book)
      } catch (squigErr) {
        // offline fallback: cached phone book
        offlineSources.set(`squig.link/${site.name}`, reasonOf(squigErr))
        book = readJsonCache(`book_squig_${site.name}`)
      }
      if (!book) return { site, models: [] }
      return { site, models: squigBookToModels(book) }
    })
  )
  return squigBooksCache
}

let phoneBooksPromise = null

// baca cache measurement; fail rosak dibuang supaya dimuat turun semula (bukan crash selamanya)
function readPointsCache(file) {
  if (!fs.existsSync(file)) return null
  try {
    const pts = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (Array.isArray(pts) && pts.length) return pts
  } catch (e) {
    logWarn(`corrupt cache file ${file}`, e)
  }
  try { fs.rmSync(file) } catch (e) { logWarn(`could not remove cache file ${file}`, e) }
  return null
}

// tulis cache measurement — kegagalan (cakera penuh/kebenaran) TIDAK patut menggagalkan measurement yang sudah dimuat turun
function writeCacheFile(file, points) {
  try {
    fs.writeFileSync(file, JSON.stringify(points))
  } catch (e) {
    logWarn(`cache write failed ${file}`, e)
  }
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
  } catch (e) {
    logWarn(`cache write failed ${key}`, e)
  }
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
    } catch (e) {
      // cuba calon nama fail seterusnya; catat supaya jelas kenapa akhirnya "not found"
      logWarn(`measurement candidate failed ${url}`, e)
    }
  }
  return null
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

// ── Tetapan aplikasi (userData/settings.json): tray, tutup-ke-tray, hotkey global ──
const SETTINGS_FILE = join(app.getPath('userData'), 'settings.json')
let settings = { closeToTray: false, hotkeys: false }
function loadSettings() {
  try {
    const j = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'))
    if (j && typeof j === 'object') settings = { closeToTray: j.closeToTray === true, hotkeys: j.hotkeys === true }
  } catch (e) {
    if (e.code !== 'ENOENT') logWarn('settings read', e) // fail tiada = pertama kali; rosak = guna default
  }
}
function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)) } catch (e) { logWarn('settings write', e) }
}

let mainWin = null
let tray = null
let quitting = false
let trayState = { profiles: [], active: null }

function showMainWindow() {
  if (!mainWin || mainWin.isDestroyed()) { createWindow(); return }
  if (mainWin.isMinimized()) mainWin.restore()
  mainWin.show()
  mainWin.focus()
}
function sendToRenderer(channel, payload) {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, payload)
}
function trayIconImage() {
  const p = app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../../build/icon.png')
  const img = nativeImage.createFromPath(p)
  return img.isEmpty() ? img : img.resize({ width: 16, height: 16 })
}
function refreshTrayMenu() {
  if (!tray) return
  const profiles = trayState.profiles.slice(0, 20).map((name) => ({
    label: name, type: 'radio', checked: name === trayState.active,
    click: () => sendToRenderer('tray-action', { action: 'profile', name })
  }))
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show IEMunity', click: showMainWindow },
    { type: 'separator' },
    { label: 'Toggle system EQ (Equalizer APO)', click: () => sendToRenderer('tray-action', { action: 'toggle-eq' }) },
    ...(profiles.length ? [{ label: 'Profiles', submenu: profiles }] : []),
    { type: 'separator' },
    { label: 'Quit IEMunity', click: () => { quitting = true; app.quit() } }
  ]))
}
function syncTray() {
  if (settings.closeToTray && !tray) {
    const icon = trayIconImage()
    if (icon.isEmpty()) { logWarn('tray', new Error('tray icon not found — close-to-tray disabled')); settings.closeToTray = false; saveSettings(); return }
    tray = new Tray(icon)
    tray.setToolTip('IEMunity')
    tray.on('click', showMainWindow)
    refreshTrayMenu()
  } else if (!settings.closeToTray && tray) {
    tray.destroy()
    tray = null
    if (mainWin && !mainWin.isDestroyed() && !mainWin.isVisible()) mainWin.show() // jangan tinggalkan tetingkap tersembunyi tanpa tray
  }
}
// Hotkey global (pilihan, mati secara default — elak berebut dengan aplikasi lain). Mengembalikan kombinasi yang gagal didaftar.
// (Ctrl+Alt+↑/↓ sengaja dielak: ia pintasan putar-skrin pada sesetengah pemacu grafik Intel)
const HOTKEYS = { 'CommandOrControl+Alt+E': 'toggle-eq', 'CommandOrControl+Alt+PageUp': 'next-profile', 'CommandOrControl+Alt+PageDown': 'prev-profile' }
function applyHotkeys() {
  globalShortcut.unregisterAll()
  const failed = []
  if (!settings.hotkeys) return failed
  for (const [accel, action] of Object.entries(HOTKEYS)) {
    let ok = false
    try { ok = globalShortcut.register(accel, () => sendToRenderer('tray-action', { action })) } catch (e) { logWarn(`hotkey ${accel}`, e) }
    if (!ok) failed.push(accel)
  }
  return failed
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
      nodeIntegration: false,
      sandbox: true // preload hanya guna contextBridge/ipcRenderer, jadi sandbox selamat dan mengurangkan kesan jika renderer dieksploitasi
    }
  })
  // Fail yang di-drop di luar zon drop (cth. atas sidebar) akan NAVIGATE window ke fail itu
  // dan hilangkan seluruh state — sekat. Reload ke URL yang sama masih dibenarkan.
  mainWin = win
  win.on('closed', () => { if (mainWin === win) mainWin = null })
  // "Tutup ke tray": sembunyikan (bukan musnahkan) supaya hotkey/tray boleh terus menghantar tindakan ke renderer
  win.on('close', (e) => {
    if (settings.closeToTray && tray && !quitting) { e.preventDefault(); win.hide() }
  })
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

// Satu instans sahaja: pelancaran kedua (cth. klik pintasan sedangkan app di tray) memfokus tetingkap sedia ada
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
else app.on('second-instance', () => showMainWindow())

app.whenReady().then(() => {
  if (!gotLock) return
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
  ses.setPermissionCheckHandler((_wc, permission) => allowPermission(permission, 'check'))
  // tanpa pengendali ini Electron MELULUSKAN semua permintaan kebenaran
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowPermission(permission, 'request')))

  loadSettings()
  createWindow()
  syncTray()
  applyHotkeys()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => { quitting = true })
app.on('will-quit', () => { globalShortcut.unregisterAll() })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.handle('settings-get', () => ({ ...settings, hotkeyList: Object.entries(HOTKEYS).map(([accel, action]) => ({ accel, action })) }))
ipcMain.handle('settings-set', (_e, patch) => {
  if (!patch || typeof patch !== 'object') throw new Error('Invalid settings')
  if (typeof patch.closeToTray === 'boolean') settings.closeToTray = patch.closeToTray
  if (typeof patch.hotkeys === 'boolean') settings.hotkeys = patch.hotkeys
  saveSettings()
  syncTray()
  const failedHotkeys = applyHotkeys()
  return { settings: { ...settings }, failedHotkeys, trayActive: !!tray }
})
ipcMain.handle('tray-state', (_e, state) => {
  if (state && Array.isArray(state.profiles)) {
    trayState = { profiles: state.profiles.filter((p) => typeof p === 'string').slice(0, 20), active: typeof state.active === 'string' ? state.active : null }
    refreshTrayMenu()
  }
  return true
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
    if (isMeasurementCacheFile(f)) {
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
    else if (isMeasurementCacheFile(f)) measurements++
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
    let lastErr = null
    for (const u of tryUrls) {
      try {
        text = await fetchWithHeaders(u)
        break
      } catch (e) {
        lastErr = e
        logWarn(`AutoEq download failed ${u}`, e)
      }
    }
    if (!text) throw new Error(`Measurement download failed (CDN + GitHub both failed: ${reasonOf(lastErr)})`)
    const points = parseAutoeqCsv(text)
    if (!points.length) throw new Error('Empty measurement')
    writeCacheFile(cacheFile, points)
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
          let text
          if (site.custom) {
            const r = await fetchPublic(url, { headers: BROWSER_HEADERS })
            if (!r.ok) throw new Error(`HTTP ${r.status}`)
            text = await r.text()
          } else {
            text = await fetchWithHeaders(url)
          }
          points = parseSquigRew(text)
        } catch (e) {
          // satu saluran (L/R) boleh tiada di server — bukan ralat; tetapi catat supaya boleh dijejak
          logWarn(`squig ${site.name} ${sq.file} ${ch}`, e)
          points = null
        }
        if (points && points.length) writeCacheFile(cacheFile, points)
      }
      if (points && points.length > 0) out[ch] = points
    }
    if (out.L || out.R) return out
  }

  if (!crinModel && !mayUseCrinacle(source)) throw new Error(`Could not get this measurement from ${source} — check your connection, then try again`)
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
        if (points) writeCacheFile(cacheFile, points)
      }
      if (points && points.length > 0) out[ch] = points
    }
  }
  if (!out.L && !out.R) throw new Error(`Measurement data not found for "${m.files.join(', ')}" on server`)
  return out
})

ipcMain.handle('db-targets', () => loadTargets())

// ── Laman squig.link tambahan ──
ipcMain.handle('squig-sites-list', () => loadCustomSites())
ipcMain.handle('squig-site-add', async (_e, rawUrl) => {
  const url = normaliseSiteUrl(rawUrl)
  const list = loadCustomSites()
  if (list.some((s) => s.url === url) || SQUIG_SITES.some((s) => s.url === url)) throw new Error('That site is already in the list')
  if (list.length >= 20) throw new Error('At most 20 extra sites')
  const r = await fetchPublic(`${url}data/phone_book.json`, { headers: BROWSER_HEADERS })
  if (!r.ok) throw new Error(`The site has no phone book (HTTP ${r.status})`)
  const book = await r.json()
  if (!Array.isArray(book) || !book.some((m) => m && Array.isArray(m.phones))) throw new Error('The phone book is not in the squig.link format')
  const base = (new URL(url).hostname.replace(/\.squig\.link$/, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30)) || 'site'
  let name = base
  for (let k = 2; list.some((s) => s.name === name) || SQUIG_SITES.some((s) => s.name === name); k++) name = `${base}-${k}`
  list.push({ name, url })
  saveCustomSites(list)
  squigBooksCache = null
  return { name, url, models: squigBookToModels(book).length }
})
ipcMain.handle('squig-site-remove', (_e, name) => {
  saveCustomSites(loadCustomSites().filter((s) => s.name !== String(name)))
  squigBooksCache = null
  return true
})

// ── auto-update IPC ──
// ── Sandaran EQ dongle (userData/device-backups/*.json) — dibuat automatik sebelum setiap Push ──
const BACKUP_DIR = join(app.getPath('userData'), 'device-backups')
const BACKUP_KEEP = 60
ipcMain.handle('device-backup-save', (_e, name, text) => {
  if (typeof text !== 'string' || text.length > 300000) throw new Error('Invalid backup data')
  JSON.parse(text) // mesti JSON sah
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const safe = String(name || 'dongle').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'dongle'
  const file = `${safe}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
  fs.writeFileSync(join(BACKUP_DIR, file), text, 'utf-8')
  // simpan 60 terbaru sahaja
  try {
    const all = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json')).map((f) => ({ f, t: fs.statSync(join(BACKUP_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t)
    for (const old of all.slice(BACKUP_KEEP)) fs.rmSync(join(BACKUP_DIR, old.f))
  } catch (e) {
    logWarn('device-backup prune', e)
  }
  return { file }
})
ipcMain.handle('device-backup-list', () => {
  if (!fs.existsSync(BACKUP_DIR)) return []
  const out = []
  for (const f of fs.readdirSync(BACKUP_DIR)) {
    if (!f.endsWith('.json')) continue
    try {
      const j = JSON.parse(fs.readFileSync(join(BACKUP_DIR, f), 'utf-8'))
      out.push({ file: f, model: String(j.model || ''), savedAt: String(j.savedAt || ''), count: Array.isArray(j.filters) ? j.filters.length : 0, reason: String(j.reason || '') })
    } catch (e) {
      logWarn(`device-backup unreadable ${f}`, e)
    }
  }
  return out.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1)).slice(0, 30)
})
ipcMain.handle('device-backup-read', (_e, file) => {
  const base = basename(String(file || ''))
  if (!/^[\w.-]+\.json$/.test(base)) throw new Error('Invalid backup name') // cegah laluan seperti ..\..\
  return fs.readFileSync(join(BACKUP_DIR, base), 'utf-8')
})
ipcMain.handle('device-backup-folder', async () => {
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const err = await shell.openPath(BACKUP_DIR)
  if (err) throw new Error(err)
  return BACKUP_DIR
})

ipcMain.handle('app-info', () => ({ version: app.getVersion(), portable: IS_PORTABLE, packaged: app.isPackaged, platform: process.platform, logFile: LOG_FILE }))

ipcMain.handle('open-releases', () => { shell.openExternal(RELEASES_URL); return true })

// Portable: semak versi terkini melalui API GitHub (electron-updater tak sesuai — ia akan menjalankan pemasang)
async function checkPortableUpdate() {
  const current = app.getVersion()
  const r = await fetchT('https://api.github.com/repos/getnotroll-hub/iemunity/releases/latest', { headers: { 'User-Agent': 'IEMunity', Accept: 'application/vnd.github+json' } }, 15000)
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? `GitHub rate limit (HTTP ${r.status})` : `GitHub HTTP ${r.status}`)
  const j = await r.json()
  const latest = String(j.tag_name || '').replace(/^v/i, '')
  if (!latest) throw new Error('No release found')
  if (cmpVersion(latest, current) > 0) return { available: true, portable: true, current, latest, notes: String(j.body || '').slice(0, 500) }
  return { available: false, portable: true, current, latest }
}

ipcMain.handle('update-check', async () => {
  if (IS_PORTABLE) {
    try { return await checkPortableUpdate() } catch (e) { logWarn('portable update check', e); return { available: false, portable: true, reason: reasonOf(e) } }
  }
  if (!autoUpdater) return { available: false, reason: 'updates are only checked in the installed app, not in development mode' }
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
  const content = await readLimited(res)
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

// Simpan fail binari (WAV FIR untuk Equalizer APO). Hanya .wav, saiz dihadkan.
ipcMain.handle('save-binary', async (_e, defaultName, bytes) => {
  const name = String(defaultName || 'fir.wav')
  if (!/\.wav$/i.test(name)) throw new Error('Only .wav files can be saved this way')
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > 16 * 1024 * 1024) throw new Error('Invalid file data')
  const result = await dialog.showSaveDialog({ defaultPath: name, filters: [{ name: 'WAV audio', extensions: ['wav'] }] })
  if (result.canceled || !result.filePath) return false
  fs.writeFileSync(result.filePath, Buffer.from(bytes))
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
      } catch (e) {
        logWarn(`import-squig ${name} ${ch}`, e)
      }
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
  try { included = APO_INCLUDE_RE.test(fs.readFileSync(join(dir, 'config.txt'), 'utf-8')) } catch (e) { logWarn('apo-detect: read config.txt', e) }
  let active = false
  try {
    active = fs.readFileSync(join(dir, APO_FILE), 'utf-8').split(/\r?\n/).some((l) => /^\s*(Preamp|Filter)/i.test(l))
  } catch (e) {
    if (e.code !== 'ENOENT') logWarn('apo-detect: read iemunity.txt', e) // belum pernah diapply = normal
  }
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
    try { fs.rmSync(tmp) } catch (e) { logWarn('save-pdf: temp cleanup', e) }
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
