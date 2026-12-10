import React, { useState, useMemo, useEffect, useRef } from 'react'
import Graph, { smoothPoints, adjustPoints } from './Graph'
import DbBrowser from './DbBrowser'
import EqPanel from './EqPanel'
import DevicePanel from './DevicePanel'
import { ScorePanel, AmpCalc, CompareTable, DeviationPanel } from './Stats'
import Collection from './Collection'
import { UniversalEqPanel, CrossoverSim, HearingTest, ApoExport, ApoApply, ExportProfiles } from './Tools'
import { FindSimilar, RankByTarget, BlindTest, UnitVarianceNote, UnitVarianceCompare } from './FeaturePanels'
import PromptModal from './PromptModal'
import { parseData } from './data'
import { filterChainDb, calcPreamp, signaturePoints, SOUND_SIGNATURES, interpolate, TARGET_CTRL_FREQS, denseFromControlPoints } from './dsp'
import { makeT, LANGS } from './i18n'
import { buildReport } from './report'

const COLORS = ['#4fc3f7', '#ffb74d', '#81c784', '#f06292', '#9575cd', '#4db6ac', '#e57373', '#ba68c8', '#a1887f', '#90a4ae', '#ffd54f', '#64b5f6']
const RIG_LABEL = { 'Bruel & Kjaer 4620': '5128', 'GRAS 43AG-7': 'GRAS', 'EARS + 711': 'EARS+711', '711': '711', '5128-ish': '5128', 'HMS II.3': 'HMS', earbud: 'earbud', Rtings: 'Rtings', Innerfidelity: 'Innerfidelity', 'Headphone.com': 'HP.com' }

// safe localStorage setItem — tak crash bila quota penuh
const safeSetItem = (key, val) => {
  try {
    localStorage.setItem(key, val)
    return true
  } catch (e) {
    console.warn('localStorage write failed:', key, e.message)
    return false
  }
}
// baca localStorage dengan semakan jenis — JSON "null"/jenis salah (fail rosak/diedit) dulu crash seluruh app
// (cth. favorites.some() pada null) dan butang "Reset session" tak boleh bantu sebab bukan key 'session'.
const loadStored = (key, fallback) => {
  try {
    const v = JSON.parse(localStorage.getItem(key))
    if (v === null || v === undefined) return fallback
    if (Array.isArray(v) !== Array.isArray(fallback) || typeof v !== typeof fallback) return fallback
    return v
  } catch (_) {
    return fallback
  }
}
let uidCounter = 0
const uid = () => `c${Date.now().toString(36)}${(uidCounter++).toString(36)}`
// warna pertama yang belum dipakai — `cs.length % 12` bagi warna sama bila curve tengah dibuang
const nextColor = (cs) => COLORS.find((c) => !cs.some((x) => x.color === c)) || COLORS[cs.length % COLORS.length]

const SHORTCUTS = [
  ['S / Ctrl+S', 'Export graph as PNG'],
  ['D', 'Toggle A−B diff'],
  ['L', 'Toggle curve labels'],
  ['I', 'Toggle inspector'],
  ['U', 'Toggle unit variance band'],
  ['H', 'Hide the last visible curve'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo EQ changes'],
  ['+ / −', 'Zoom frequency range'],
  ['Esc', 'Close menu / dialog'],
  ['Arrows (EQ node focused)', 'Move the focused EQ node (Shift = bigger steps)'],
  ['?', 'Show this help'],
  ['Scroll / Drag', 'Zoom / pan on graph'],
  ['Right-click', 'Add EQ node, set target, pin curve'],
  ['Double-click node', 'Remove EQ filter']
]

export default function App() {
  const [models, setModels] = useState([])
  const [targets, setTargets] = useState({})
  const [curves, setCurves] = useState([])
  const [selectedTarget, setSelectedTarget] = useState('')
  const [smoothing, setSmoothing] = useState(0.15)
  const [normalize, setNormalize] = useState(true)
  const [normFreq, setNormFreq] = useState(1000)
  const [normDb, setNormDb] = useState(0)
  const [xDomain, setXDomain] = useState([20, 20000])
  const [yDomain, setYDomain] = useState([-15, 15])
  const [showLabels, setShowLabels] = useState(true)
  const [inspector, setInspector] = useState(true)
  const [showBounds, setShowBounds] = useState(false)
  const [targetAdj, setTargetAdj] = useState({ tilt: 0, earGain: 0, bass: 0, treble: 0 })
  const [url, setUrl] = useState('')
  const [status, setStatusRaw] = useState('')
  // toast: status di bawah halaman tak nampak bila user klik dari sidebar — papar juga sebagai toast sementara
  const [toast, setToast] = useState(null)
  const toastTimer = useRef(null)
  const setStatus = React.useCallback((msg) => {
    setStatusRaw(msg)
    clearTimeout(toastTimer.current)
    if (!msg) { setToast(null); return }
    setToast({ msg, id: Date.now() })
    toastTimer.current = setTimeout(() => setToast(null), 4500)
  }, [])
  const [showHelp, setShowHelp] = useState(false)
  const [blind, setBlind] = useState(null) // keadaan blind test (EQ vs asal) — dikongsi dengan EqPanel
  const [maskNames, setMaskNames] = useState(null) // { namaSebenar: 'Curve A' } semasa blind test IEM
  const [eqFilters, setEqFilters] = useState([])
  const [eqPreamp, setEqPreamp] = useState(0)
  const [eqForCurve, setEqForCurve] = useState('')
  const [activeTab, setActiveTab] = useState('db')
  const [search, setSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [cacheInfo, setCacheInfo] = useState(null)
  const [showBands, setShowBands] = useState(true)
  const [diffOn, setDiffOn] = useState(false)
  const [favorites, setFavorites] = useState(() => loadStored('favs', []))
  const [recents, setRecents] = useState(() => loadStored('recents', []))
  const [eqPresets, setEqPresets] = useState(() => loadStored('eqPresets', {}))
  const [abMode, setAbMode] = useState(false)
  const [deviceConstraints, setDeviceConstraints] = useState(null)
  const devicePushRef = useRef(null)
  const [deviceConnected, setDeviceConnected] = useState(false)
  const [unitVariance, setUnitVariance] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState(() => parseInt(localStorage.getItem('sidebarWidth')) || 360)
  const [draggingSidebar, setDraggingSidebar] = useState(false)

  const onSidebarDrag = (e) => {
    if (!draggingSidebar) return
    const w = Math.min(600, Math.max(280, e.clientX))
    setSidebarWidth(w)
  }

  useEffect(() => {
    if (!draggingSidebar) return
    const up = () => {
      setDraggingSidebar(false)
      safeSetItem('sidebarWidth', String(sidebarWidth))
    }
    const move = (e) => onSidebarDrag(e)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [draggingSidebar, sidebarWidth])
  const [lang, setLang] = useState(() => localStorage.getItem('lang') || 'en')
  const t = React.useMemo(() => makeT(lang), [lang])
  useEffect(() => { document.documentElement.lang = lang === 'ms' ? 'ms' : 'en'; safeSetItem('lang', lang) }, [lang])
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark')
  const [accent, setAccent] = useState(() => localStorage.getItem('accent') || 'cyan')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    safeSetItem('theme', theme)
  }, [theme])

  useEffect(() => {
    document.documentElement.dataset.accent = accent
    safeSetItem('accent', accent)
  }, [accent])

  // Layout kecil/tablet: sidebar auto-tutup di bawah 1000px (jadi overlay bila dibuka, lihat CSS) dan
  // dibuka semula bila tetingkap besar semula — kecuali user sudah togol sendiri.
  const autoCollapsed = useRef(false)
  const wasNarrow = useRef(null)
  useEffect(() => {
    const check = () => {
      const narrow = window.innerWidth < 1000
      if (narrow === wasNarrow.current) return
      wasNarrow.current = narrow
      if (narrow) { setSidebarCollapsed((c) => { if (!c) autoCollapsed.current = true; return true }) }
      else if (autoCollapsed.current) { autoCollapsed.current = false; setSidebarCollapsed(false) }
    }
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  // keyboard shortcuts — SATU listener, baca nilai terkini melalui `kb` ref (di-set sebelum return)
  // supaya tak stale (dulu exportPng terperangkap tema lama) dan tak didaftar semula setiap curves/xDomain berubah.
  const kb = useRef({})
  useEffect(() => {
    const zoomX = (factor) => {
      // factor < 1 = zoom in, > 1 = zoom out; kira dalam ruang log supaya sentiasa relatif kepada julat semasa
      const [x0, x1] = kb.current.xDomain
      const l0 = Math.log10(x0)
      const l1 = Math.log10(x1)
      const mid = (l0 + l1) / 2
      const half = ((l1 - l0) / 2) * factor
      const n0 = Math.max(20, Math.pow(10, mid - half))
      const n1 = Math.min(20000, Math.pow(10, mid + half))
      if (n1 / n0 >= 1.05) setXDomain([n0, n1])
    }
    const onKey = (e) => {
      const k = e.key.toLowerCase()
      // Ctrl/Cmd+S — berfungsi di mana-mana (dulu 's' + Ctrl+S dua handler berasingan → eksport PNG dua kali)
      if ((e.ctrlKey || e.metaKey) && k === 's') {
        e.preventDefault()
        kb.current.exportPng()
        return
      }
      if (k === 'escape') { setShowHelp(false); return }
      // skip bila menaip, atau bila ada modifier (Ctrl+D/L/I dll. milik browser/OS)
      const t = e.target
      const tag = t && t.tagName
      // hanya medan yang menerima TEKS menyekat shortcut — checkbox/range/button tidak (dulu selepas klik chip
      // "Labels" fokus kekal pada checkbox & semua shortcut senyap sehingga klik tempat lain)
      const typing = tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'color'].includes(t.type))
      if (typing || (t && t.isContentEditable)) return
      if (e.ctrlKey || e.metaKey) {
        // undo/redo EQ (di medan teks, biar undo teks asli browser)
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); kb.current.undo() }
        else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); kb.current.redo() }
        return
      }
      if (e.altKey) return
      switch (k) {
        case 's': kb.current.exportPng(); break
        case 'd': setDiffOn((v) => !v); break
        case 'l': setShowLabels((v) => !v); break
        case 'i': setInspector((v) => !v); break
        case 'u': setUnitVariance((v) => !v); break
        case '?': setShowHelp((v) => !v); break
        case 'h': { // hide curve terakhir yang visible (guna id — dulu guna name & tak pernah padan)
          const vis = kb.current.curves.filter((c) => !c.hidden)
          if (vis.length) {
            const c = vis[vis.length - 1]
            kb.current.setCurveField(c.id || c.name, 'hidden', true)
          }
          break
        }
        case '+': case '=': zoomX(1 / 1.4); break
        case '-': case '_': zoomX(1.4); break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // prompt() replacement modal state
  const [promptModal, setPromptModal] = useState(null)
  const askPrompt = (title, placeholder, defaultValue = '') =>
    new Promise((resolve) => {
      setPromptModal({ title, placeholder, defaultValue, resolve })
    })
  const [customTargets, setCustomTargets] = useState(() => loadStored('customTargets', {}))
  const [collection, setCollection] = useState(() => loadStored('collection', []))
  const [hearingProfile, setHearingProfile] = useState(() => loadStored('hearingProfile', null))

  // -- session auto-save: restore on load, save on change (debounced) --
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('session') || 'null')
      if (saved && Array.isArray(saved.curves) && saved.curves.length) {
        // validate: buang curves dengan points rosak/kosong
        const valid = saved.curves.filter((c) => c && Array.isArray(c.points) && c.points.length > 1 && c.name)
        if (valid.length) {
          setCurves(valid.map((c) => ({ ...c, channels: c.channels || {}, id: c.id || uid() })))
          setEqFilters(Array.isArray(saved.eq) ? saved.eq : [])
          setEqPreamp(saved.eqPreamp || 0)
          // eqFor mesti padan dengan curve yang wujud — kalau tidak, clear
          const eqForValid = saved.eqFor && valid.some((c) => c.name === saved.eqFor)
          setEqForCurve(eqForValid ? saved.eqFor : '')
          if (!eqForValid && saved.eqFor) { setEqFilters([]); setEqPreamp(0) }
          setSelectedTarget(saved.target || '')
          setSmoothing(saved.smoothing ?? 0.15)
          setNormFreq(saved.normFreq || 1000)
          setNormDb(saved.normDb || 0)
        }
      }
    } catch (_) {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const t = setTimeout(() => {
      // downsample channels utk elak quota (~5MB): simpan max 300 points per channel
      const slim = (pts, max) => {
        if (!Array.isArray(pts) || pts.length <= max) return pts
        const step = Math.ceil(pts.length / max)
        return pts.filter((_, i) => i % step === 0)
      }
      const slimChannels = (ch) => {
        if (!ch || (!ch.L && !ch.R)) return {}
        return { L: ch.L ? slim(ch.L, 300) : undefined, R: ch.R ? slim(ch.R, 300) : undefined }
      }
      // slim points juga kalau besar (elak quota) — bulatkan ke 2 decimal
      const slimPoints = (pts) => {
        if (!Array.isArray(pts) || pts.length <= 400) return pts
        const step = Math.ceil(pts.length / 400)
        return pts.filter((_, i) => i % step === 0).map(([f, v]) => [Math.round(f * 10) / 10, Math.round(v * 100) / 100])
      }
      const ok = safeSetItem('session', JSON.stringify({
        curves: curves.map(({ id, name, rig, source, points, channels, channelMode, color, hidden, pinned, dash, weight, eqFilters, preamp }) => ({
          id, name, rig, source, points: slimPoints(points), channels: slimChannels(channels), channelMode, color, hidden, pinned, dash, weight, eqFilters, preamp
        })),
        eq: eqFilters, eqPreamp, eqFor: eqForCurve, target: selectedTarget, smoothing, normFreq, normDb
      }))
      if (!ok) {
        // quota penuh: retry dengan points slim tanpa channels
        const ok2 = safeSetItem('session', JSON.stringify({
          curves: curves.map(({ id, name, rig, source, points, channelMode, color, hidden, pinned, dash, weight, eqFilters, preamp }) => ({
            id, name, rig, source, points: slimPoints(points), channels: {}, channelMode, color, hidden, pinned, dash, weight, eqFilters, preamp
          })),
          eq: eqFilters, eqPreamp, eqFor: eqForCurve, target: selectedTarget, smoothing, normFreq, normDb
        }))
        if (!ok2) setStatus('Session too large to save — some curves will be lost on restart')
      }
    }, 800)
    return () => clearTimeout(t)
  }, [curves, eqFilters, eqPreamp, eqForCurve, selectedTarget, smoothing, normFreq, normDb])

  const [dbLoading, setDbLoading] = useState(!!window.api)
  useEffect(() => {
    if (window.api) {
      window.api.dbIndex()
        .then(async (m) => {
          setModels(m)
          // beritahu jika sebahagian sumber tak dapat dicapai (dulu senyap — pangkalan data nampak "kecil" tanpa sebab)
          try {
            const st = await window.api.dbStatus?.()
            if (st && st.failed && st.failed.length) {
              setStatus(`Some sources could not be reached (${st.failed.join('; ')}). Showing cached/bundled data (${m.length.toLocaleString()} models) — connect to the internet, then Library → Refresh database.`)
            }
          } catch (_) {}
        })
        .catch((e) => setStatus(`DB index failed: ${e.message}`))
        .finally(() => setDbLoading(false))
      window.api.dbTargets().then((t) => setTargets(t)).catch((e) => setStatus(`Targets failed: ${e.message}`))
      window.api.dbCacheInfo?.().then(setCacheInfo).catch(() => {})
    }
  }, [])

  const refreshDatabase = async () => {
    if (!window.api) return
    setRefreshing(true)
    setStatus('Refreshing database… (internet required)')
    try {
      const r = await window.api.dbRefresh()
      const m = await window.api.dbIndex()
      setModels(m)
      const info = await window.api.dbCacheInfo()
      setCacheInfo(info)
      // jujur kalau sesetengah sumber gagal (offline) — cache lama dikekalkan, bukan dikosongkan
      if (r?.failed?.length) {
        const hint = r.failed.length >= 3 ? ' Most sources failed — check your internet connection, VPN/proxy, or whether a firewall/antivirus is blocking IEMunity.' : ''
        setStatus(`Refresh finished with problems: ${r.failed.join('; ')}. Kept cached data (${m.length.toLocaleString()} models).${hint}`)
      }
      else setStatus(`Database refreshed: ${m.length} models`)
    } catch (e) {
      setStatus(`Refresh failed: ${e.message}`)
    }
    setRefreshing(false)
  }

  const clearMeasurementCache = async () => {
    if (!window.api) return
    try {
      const { removed } = await window.api.dbClearMeasurementCache()
      const info = await window.api.dbCacheInfo()
      setCacheInfo(info)
      setStatus(`Cleared ${removed} cached measurements`)
    } catch (e) {
      setStatus(`Clear failed: ${e.message}`)
    }
  }

  // ── auto-update ──
  const [updateInfo, setUpdateInfo] = useState(null)
  const [updateProgress, setUpdateProgress] = useState(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    if (window.api?.onUpdateProgress) {
      window.api.onUpdateProgress((d) => setUpdateProgress(d))
    }
  }, [])

  const checkUpdate = async () => {
    if (!window.api?.updateCheck) return
    setChecking(true)
    try {
      const r = await window.api.updateCheck()
      setUpdateInfo(r)
      if (r.available) setStatus(`Update available: v${r.current} → v${r.latest}`)
      else setStatus(r.reason ? `Update check failed: ${r.reason}` : `Up to date (v${r.current})`)
    } catch (e) {
      setStatus(`Update check failed: ${e.message}`)
    }
    setChecking(false)
  }

  const downloadUpdate = async () => {
    if (!window.api?.updateDownload) return
    setStatus('Downloading update…')
    const r = await window.api.updateDownload()
    if (r.ok) setStatus('Update downloaded — restart to install')
    else setStatus(`Download failed: ${r.reason}`)
    setUpdateProgress(null)
  }

  const installUpdate = () => {
    if (window.api?.updateInstall) window.api.updateInstall()
  }

  // -- custom target dari curve --
  const saveCurveAsTarget = async () => {
    const c = curves.find((x) => !x.hidden)
    if (!c) { setStatus('No curve to use as target'); return }
    const name = await askPrompt(`Custom target name from "${c.name}":`, 'e.g. My Warm Target')
    if (!name) return
    setCustomTargets((ct) => {
      const out = { ...ct, [name]: { name, points: c.points, rig: c.rig, source: c.source } }
      safeSetItem('customTargets', JSON.stringify(out))
      return out
    })
    setStatus(`Target "${name}" saved — select it in Target/AutoEQ dropdown`)
  }

  const deleteCustomTarget = (name) => {
    setCustomTargets((ct) => {
      const out = { ...ct }
      delete out[name]
      safeSetItem('customTargets', JSON.stringify(out))
      return out
    })
  }

  // -- my collection --
  const inCollection = (name) => collection.some((x) => x.name === name)

  const toggleCollection = (c) => {
    setCollection((col) => {
      const out = inCollection(c.name)
        ? col.filter((x) => x.name !== c.name)
        : [...col, { name: c.name, rig: c.rig, source: c.source, files: c.files, note: '', tags: [], rating: 0 }]
      safeSetItem('collection', JSON.stringify(out))
      return out
    })
  }

  // patch: { note?, tags?, rating? }
  const updateCollectionItem = (name, patch) => {
    setCollection((col) => {
      const out = col.map((x) => (x.name === name ? { ...x, ...patch } : x))
      safeSetItem('collection', JSON.stringify(out))
      return out
    })
  }

  // -- share link/file: encode semua curves + EQ ke base64 --
  const shareLink = async () => {
    const state = {
      v: 2,
      curves: curves.map((c) => ({ name: c.name, rig: c.rig, source: c.source, points: c.points, channelMode: c.channelMode, eq: c.eqFilters || [] })),
      eq: eqFilters,
      eqPreamp, // dulu tak disimpan → penerima dapat filter tanpa pre-amp (boleh clip)
      eqFor: eqForCurve,
      target: selectedTarget,
      smoothing,
      normFreq,
      normDb
    }
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(state))))
    const link = `iemunity://share#${b64}`
    // copy ke clipboard
    try {
      await navigator.clipboard.writeText(link)
      setStatus(`Share link copied (${(b64.length / 1024).toFixed(0)} KB) — friends can import it via Library → Import share`)
    } catch (_) {
      // fallback save file
      if (window.api) {
        await window.api.saveText('graph-share.agt', link)
        setStatus('Share link saved to file')
      }
    }
  }

  const importShareLink = async () => {
    const link = await askPrompt('Paste share link (iemunity://share#...):', 'iemunity://share#...')
    if (!link) return
    try {
      const b64 = link.includes('#') ? link.split('#')[1] : link.trim()
      const state = JSON.parse(decodeURIComponent(escape(atob(b64))))
      // validate curves (points array sahaja diterima)
      const validCurves = (state.curves || []).filter((c) => c && Array.isArray(c.points) && c.points.length > 1 && c.name)
      if (!validCurves.length) throw new Error('No valid curves in link')
      // load curves sebagai custom imports
      // preamp per-curve: share lama tiada eqPreamp → kira semula supaya tak clip
      const newCurves = validCurves.slice(0, 10).map((c, i) => ({
        id: uid(), name: c.name, rig: 'custom', source: c.source || 'shared', points: c.points, channels: {}, channelMode: 'avg',
        color: COLORS[i % COLORS.length], hidden: false, pinned: false, dash: 'solid', weight: 2.2,
        eqFilters: Array.isArray(c.eq) ? c.eq : [], preamp: Array.isArray(c.eq) && c.eq.length ? calcPreamp(c.eq) : 0
      }))
      setCurves(newCurves)
      if (state.eqPreamp === undefined && Array.isArray(state.eq) && state.eq.length) setEqPreamp(calcPreamp(state.eq))
      if (state.smoothing !== undefined) setSmoothing(state.smoothing)
      if (state.normFreq !== undefined) setNormFreq(state.normFreq)
      if (state.normDb !== undefined) setNormDb(state.normDb)
      if (state.target !== undefined) setSelectedTarget(state.target)
      // restore EQ context (filters + target curve)
      if (state.eqFor) setEqForCurve(state.eqFor)
      if (Array.isArray(state.eq)) setEqFilters(state.eq)
      if (state.eqPreamp !== undefined) setEqPreamp(state.eqPreamp)
      eqAutoPicked.current = true
      setStatus(`Imported ${newCurves.length} curves from share link`)
    } catch (e) {
      setStatus(`Import failed: ${e.message}`)
    }
  }

  // -- export CSV semua curves --
  const exportCsv = async () => {
    if (!curves.length) { setStatus('No curves to export'); return }
    if (!window.api) return
    // O(n) — Map lookup bukan find() per freq
    const maps = curves.map((c) => new Map(c.points.map(([f, v]) => [f, v])))
    const freqs = new Set()
    curves.forEach((c) => c.points.forEach(([f]) => freqs.add(f)))
    const sorted = [...freqs].sort((a, b) => a - b)
    const escCsv = (s) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
    const header = ['frequency', ...curves.map((c) => escCsv(c.name))]
    const lines = [header.join(',')]
    for (const f of sorted) {
      const row = [f]
      for (let ci = 0; ci < curves.length; ci++) {
        const v = maps[ci].get(f)
        row.push(v !== undefined ? (+v).toFixed(2) : '')
      }
      lines.push(row.join(','))
    }
    await window.api.saveText('graph-export.csv', lines.join('\n'))
    setStatus('CSV exported')
  }

  // -- favorites & recents --
  // source ikut dibanding — nama+rig sama boleh wujud dalam beberapa sumber (AutoEq/squig) dan bukan model yang sama
  const sameModel = (a, b) => a.name === b.name && a.rig === b.rig && (a.source || '') === (b.source || '')
  const isFav = (m) => favorites.some((f) => sameModel(f, m))

  const toggleFav = (m) => {
    setFavorites((fs) => {
      const out = isFav(m) ? fs.filter((f) => !sameModel(f, m)) : [...fs, m]
      safeSetItem('favs', JSON.stringify(out))
      return out
    })
  }

  const trackRecent = (m) => {
    // sim/custom curves tak masuk recents — bukan database model
    if (m.rig === 'sim' || m.rig === 'custom') return
    setRecents((rs) => {
      const out = [{ name: m.name, rig: m.rig, source: m.source, files: m.files }, ...rs.filter((r) => !sameModel(r, m))].slice(0, 10)
      safeSetItem('recents', JSON.stringify(out))
      return out
    })
  }

  // -- diff curve (A−B): dua curve pertama yang visible, normalized seperti graph --
  const diffCurve = useMemo(() => {
    if (!diffOn) return null
    const vis = curves.filter((c) => !c.hidden)
    if (vis.length < 2) return null
    const [a, b] = vis
    if (!a.points?.length || !b.points?.length) return null
    const interp = (pts, f) => {
      if (f <= pts[0][0]) return pts[0][1]
      if (f >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]
      let lo = 0
      let hi = pts.length - 1
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (pts[mid][0] < f) lo = mid
        else hi = mid
      }
      const [f0, v0] = pts[lo]
      const [f1, v1] = pts[hi]
      if (f1 === f0) return v0
      const t = (Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0))
      return v0 + t * (v1 - v0)
    }
    // align kedua-dua ke normFreq (sama macam graph bila normalize ON)
    const offA = normalize ? (normDb || 0) - interp(a.points, normFreq) : 0
    const offB = normalize ? (normDb || 0) - interp(b.points, normFreq) : 0
    return a.points.map(([f, v]) => [f, (v + offA) - (interp(b.points, f) + offB)])
  }, [diffOn, curves, normalize, normFreq, normDb])

  // -- EQ presets per curve --
  const saveEqPreset = async () => {
    if (!eqForCurve || !eqFilters.length) { setStatus('No EQ to save'); return }
    const name = await askPrompt(`EQ preset name for "${eqForCurve}":`, 'e.g. Harman -2dB bass')
    if (!name) return
    setEqPresets((ps) => {
      const existing = (ps[eqForCurve] || []).find((p) => p.name === name)
      const list = existing ? (ps[eqForCurve] || []).map((p) => (p.name === name ? { name, filters: eqFilters, preamp: eqPreamp } : p)) : [...(ps[eqForCurve] || []), { name, filters: eqFilters, preamp: eqPreamp }]
      const out = { ...ps, [eqForCurve]: list }
      safeSetItem('eqPresets', JSON.stringify(out))
      return out
    })
    setStatus(`Preset "${name}" saved`)
  }

  const loadEqPreset = (curveName, preset) => {
    switchEqTarget(curveName, preset.filters, preset.preamp)
    setStatus(`Preset "${preset.name}" loaded`)
  }

  const deleteEqPreset = (curveName, presetName) => {
    setEqPresets((ps) => {
      const out = { ...ps, [curveName]: (ps[curveName] || []).filter((p) => p.name !== presetName) }
      if (!out[curveName].length) delete out[curveName]
      safeSetItem('eqPresets', JSON.stringify(out))
      return out
    })
  }

  // Auto-select EQ curve when only one curve exists — sekali sahaja bila curve mula-mula ditambah
  const eqAutoPicked = useRef(false)
  useEffect(() => {
    if (!eqAutoPicked.current && !eqForCurve && curves.length === 1) {
      eqAutoPicked.current = true
      setEqForCurve(curves[0].name)
    }
    // re-arm bila graph kosong — curve baru lepas tu auto-pick semula
    if (curves.length === 0) eqAutoPicked.current = false
  }, [curves, eqForCurve])

  // graph right-click actions
  const handleGraphContext = (action, freq, db) => {
    if (action === 'addFilter') {
      // tambah PK filter di freq itu, gain 0 — boleh drag lepas tu
      recordHistory(null)
      const nf = [...eqFilters, { type: 'PK', freq: Math.round(freq), gain: 0, q: 1.41, enabled: true }]
      const pa = calcPre(nf)
      setEqFilters(nf)
      setEqPreamp(pa)
      setCurves((cs) => cs.map((c) => (c.name === eqForCurve ? { ...c, eqFilters: nf, preamp: pa } : c)))
      setStatus(`Filter added @ ${Math.round(freq)}Hz — drag the ● node to adjust`)
    } else if (action === 'setTarget') {
      // create custom target dari curve pertama yang visible
      const c = curves.find((x) => !x.hidden)
      if (c) {
        const name = `Target@${Math.round(freq)}Hz`
        setCustomTargets((ct) => {
          const out = { ...ct, [name]: { name, points: c.points, rig: c.rig, source: c.source } }
          safeSetItem('customTargets', JSON.stringify(out))
          return out
        })
        setSelectedTarget(`custom:${name}`)
        setStatus(`Custom target "${name}" created`)
      }
    } else if (action === 'pinTop') {
      const vis = curves.filter((c) => !c.hidden)
      if (vis.length) togglePin(vis[0].id || vis[0].name) // dulu guna name — setCurveField padan ikut id, jadi tak berkesan
    }
  }
  // switch EQ target: pindah state dari curve baru; override filters/preamp kalau diberi (preset load)
  // kalau curve baru tiada EQ tapi global ada (right-click/import), attach global — jangan clear senyap
  const switchEqTarget = (name, filters, preamp) => {
    if (filters !== undefined) recordHistory(null) // load preset = langkah yang boleh di-undo
    setEqForCurve(name)
    if (filters !== undefined) {
      setEqFilters(filters)
      setEqPreamp(preamp || 0)
      setCurves((cs) => cs.map((c) => (c.name === name ? { ...c, eqFilters: filters, preamp: preamp || 0 } : c)))
      return
    }
    const c = curves.find((x) => x.name === name)
    const cf = c?.eqFilters || []
    if (cf.length) {
      setEqFilters(cf)
      setEqPreamp(c?.preamp || 0)
    }
    // kalau cf kosong & global eqFilters ada — kekalkan global (untuk right-click add)
    eqAutoPicked.current = !!name
  }

  // curvesRef: baca senarai curve terkini dari laluan async — dulu status "Added/already on graph" & trackRecent
  // bergantung pada flag yang diset DALAM updater setCurves, yang tak dijamin jalan sebelum setTimeout(0).
  const curvesRef = useRef(curves)
  curvesRef.current = curves

  const addModel = async (m, props) => {
    const modelRig = m.rig || 'custom'
    const rejection = (cs) => (cs.some((c) => c.name === m.name && c.rig === modelRig)
      ? `${m.name} is already on the graph`
      : cs.length >= 10 ? 'Max 10 curves — remove one first' : null)
    try {
      const pre = rejection(curvesRef.current)
      if (pre) { setStatus(pre); return } // tak perlu download measurement kalau pasti ditolak
      // model dengan points sendiri (crossover sim, shared, dll.) — terus add tanpa fetch
      if (Array.isArray(m.points) && m.points.length > 1) {
        setCurves((cs) => (rejection(cs) ? cs : [...cs, { id: uid(), name: m.name, rig: modelRig, source: m.source || 'local', points: m.points, channels: {}, channelMode: 'avg', color: nextColor(cs), hidden: false, pinned: false, dash: m.dash || 'solid', weight: 2.2, eqFilters: m.eqFilters || [], ...(props || {}) }]))
        setStatus(`Added: ${m.name}`)
        return
      }
      const channels = await window.api.dbMeasurements(m.name, m.rig, m.source)
      let points
      let channelMode = 'avg'
      if (channels.AVG) {
        points = channels.AVG
        channelMode = 'avg'
      } else if (channels.L && channels.R) {
        const n = Math.min(channels.L.length, channels.R.length)
        points = channels.L.slice(0, n).map(([f, v], i) => [f, (v + channels.R[i][1]) / 2])
      } else {
        points = channels.L || channels.R
        channelMode = channels.L ? 'L' : 'R'
      }
      if (!points || !points.length) {
        setStatus(`Empty measurement for ${m.name}`)
        return
      }
      // semak semula selepas await (user mungkin klik dua kali / tambah curve lain sementara menunggu)
      const post = rejection(curvesRef.current)
      if (post) { setStatus(post); return }
      setCurves((cs) => (rejection(cs) ? cs : [...cs, { id: uid(), name: m.name, rig: m.rig, source: m.source || 'crinacle', points, channels, channelMode, color: nextColor(cs), hidden: false, pinned: false, dash: 'solid', weight: 2.2, ...(props || {}) }]))
      trackRecent(m)
      setStatus(`Added: ${m.name} (${RIG_LABEL[m.rig] || m.rig}${m.source ? ` · ${m.source}` : ''})`)
    } catch (e) {
      setStatus(`Failed to load ${m.name}: ${e.message}`)
    }
  }

  const changeChannel = (idx, mode) => {
    setCurves((cs) => cs.map((c, i) => {
      if (i !== idx) return c
      let points = c.points
      const ch = c.channels || {}
      if (mode === 'L' && ch.L) points = ch.L
      else if (mode === 'R' && ch.R) points = ch.R
      else if (mode === 'avg' && ch.L && ch.R) {
        const n = Math.min(ch.L.length, ch.R.length)
        points = ch.L.slice(0, n).map(([f, v], j) => [f, (v + ch.R[j][1]) / 2])
      }
      return { ...c, channelMode: mode, points }
    }))
  }

  const removeCurve = (id) => {
    // side-effect (setEq*) dulu ada DALAM updater setCurves — updater mesti pure (StrictMode panggil dua kali)
    const target = curves.find((c) => (c.id || c.name) === id)
    if (!target) return
    if (eqForCurve === target.name) { setEqForCurve(''); setEqFilters([]); setEqPreamp(0) }
    setCurves((cs) => cs.filter((c) => (c.id || c.name) !== id))
  }

  const recolor = () => {
    const shuffled = [...COLORS].sort(() => Math.random() - 0.5)
    setCurves((cs) => cs.map((c, i) => ({ ...c, color: shuffled[i % shuffled.length] })))
  }

  // pin = baseline tunggal: pin satu curve, nyahpin yang lain
  const togglePin = (id) => {
    setCurves((cs) => cs.map((x) => ((x.id || x.name) === id ? { ...x, pinned: !x.pinned } : { ...x, pinned: false })))
  }

  const setCurveField = (id, field, value) => {
    setCurves((cs) => cs.map((c) => ((c.id || c.name) === id ? { ...c, [field]: value } : c)))
  }

  const eqCurve = useMemo(() => curves.find((c) => (c.id || c.name) === eqForCurve || c.name === eqForCurve) || null, [curves, eqForCurve])

  // targetName param membolehkan apply EQ ke curve spesifik tanpa bergantung pada state timing
  // ── Undo/redo EQ ──
  // Snapshot {filters, preamp, target} sebelum setiap mutasi. `key` menggabung mutasi berturut (drag node, menaip nombor)
  // dalam 0.9s menjadi SATU langkah undo.
  const undoStack = useRef([])
  const redoStack = useRef([])
  const lastRec = useRef({ key: null, t: 0 })
  const [, setHistTick] = useState(0)
  const recordHistory = (key) => {
    const now = Date.now()
    if (key && lastRec.current.key === key && now - lastRec.current.t < 900) { lastRec.current.t = now; return }
    lastRec.current = { key, t: now }
    undoStack.current.push({ filters: eqFilters, preamp: eqPreamp, target: eqForCurve })
    if (undoStack.current.length > 100) undoStack.current.shift()
    redoStack.current = []
    setHistTick((n) => n + 1)
  }
  const restoreSnapshot = (s) => {
    setEqFilters(s.filters)
    setEqPreamp(s.preamp)
    setEqForCurve(s.target)
    setCurves((cs) => cs.map((c) => (c.name === s.target ? { ...c, eqFilters: s.filters, preamp: s.preamp } : c)))
  }
  const undo = () => {
    const s = undoStack.current.pop()
    if (!s) return
    redoStack.current.push({ filters: eqFilters, preamp: eqPreamp, target: eqForCurve })
    lastRec.current = { key: null, t: 0 }
    restoreSnapshot(s)
    setHistTick((n) => n + 1)
    setStatus('Undid EQ change')
  }
  const redo = () => {
    const s = redoStack.current.pop()
    if (!s) return
    undoStack.current.push({ filters: eqFilters, preamp: eqPreamp, target: eqForCurve })
    lastRec.current = { key: null, t: 0 }
    restoreSnapshot(s)
    setHistTick((n) => n + 1)
    setStatus('Redid EQ change')
  }

  // Pre-amp: auto (kira dari filter) atau override manual
  const [preampOverride, setPreampOverride] = useState(null)
  const calcPre = (nf) => (preampOverride !== null ? preampOverride : calcPreamp(nf))
  const setPreampManual = (v) => {
    recordHistory('preamp')
    const next = v === null ? null : v
    setPreampOverride(next)
    const pa = next !== null ? next : calcPreamp(eqFilters)
    setEqPreamp(pa)
    setCurves((cs) => cs.map((c) => (c.name === eqForCurve ? { ...c, preamp: pa } : c)))
  }

  const onFiltersChange = (filters, preamp, targetName, historyKey) => {
    recordHistory(historyKey || null)
    preamp = preampOverride !== null ? preampOverride : preamp
    let target = targetName || eqForCurve
    if (!target) {
      // Import EQ / tarik dari device tanpa curve dipilih: lekatkan pada curve visible pertama
      // (dulu filter "hilang" — graph tak tunjuk apa-apa & tiada mesej)
      const c = curves.find((x) => !x.hidden)
      if (c) {
        target = c.name
        setEqForCurve(c.name)
        eqAutoPicked.current = true
        setStatus(`EQ applied to "${c.name}"`)
      }
    }
    setEqFilters(filters)
    setEqPreamp(preamp || 0)
    setCurves((cs) => cs.map((c) => (c.name === target ? { ...c, eqFilters: filters, preamp } : c)))
  }

  // drag EQ node pada graph: update freq/gain, atau null = remove filter
  const onEqFilterGraphChange = (idx, patch) => {
    if (!eqFilters.length) return
    let nf
    if (patch === null) {
      recordHistory(null)
      nf = eqFilters.filter((_, i) => i !== idx)
    } else {
      recordHistory(`drag-${idx}`)
      nf = eqFilters.map((f, i) => (i === idx ? { ...f, ...patch } : f))
    }
    const pa = calcPre(nf)
    setEqFilters(nf)
    setEqPreamp(pa)
    setCurves((cs) => cs.map((c) => (c.name === eqForCurve ? { ...c, eqFilters: nf, preamp: pa } : c)))
  }

  // attach eq db function to curve for graph preview
  // curve untuk PAPARAN: nama disembunyikan semasa blind test IEM (nama sebenar kekal di `curves` untuk logik)
  const viewCurves = useMemo(
    () => (maskNames ? curves.map((c) => (maskNames[c.name] ? { ...c, name: maskNames[c.name] } : c)) : curves),
    [curves, maskNames]
  )
  const graphCurves = useMemo(() => {
    return viewCurves.map((c) => {
      if (c.eqFilters && c.eqFilters.length) {
        const fs = 48000
        return {
          ...c,
          _eqDbAt: (f) => filterChainDb(c.eqFilters, f, fs)
        }
      }
      return c
    })
  }, [viewCurves])

  const target = useMemo(() => {
    if (!selectedTarget) return null
    if (selectedTarget.startsWith('custom:')) {
      const t = customTargets[selectedTarget.slice(7)]
      return t || null
    }
    return targets[selectedTarget] || null
  }, [selectedTarget, targets, customTargets])

  const boundsFn = useMemo(() => {
    if (!showBounds) return null
    return (f) => {
      // preference bounds: ±3dB below 1kHz, widening to ±5dB above
      if (f < 1000) return 3
      return 3 + 2 * Math.min(1, Math.log(f / 1000) / Math.log(8))
    }
  }, [showBounds])

  // drag & drop import — drop CSV/JSON terus pada main area
  const [dragOver, setDragOver] = useState(false)

  // Tambah curve import (file/URL/drop) — satu laluan: tapis titik rosak (freq<=0 / NaN → log(0) = graph hilang),
  // susun ikut frekuensi, nama unik, had 10 curve, warna belum dipakai.
  const addImportedCurves = (parsed, label) => {
    const valid = (parsed || [])
      .map((p) => ({
        ...p,
        points: (p.points || [])
          .map(([f, v]) => [+f, +v])
          .filter(([f, v]) => Number.isFinite(f) && Number.isFinite(v) && f > 0)
          .sort((a, b) => a[0] - b[0])
      }))
      .filter((p) => p.points.length > 1)
    if (!valid.length) { setStatus(`No usable frequency/dB data found in ${label}`); return 0 }
    const names = []
    setCurves((cs) => {
      const next = [...cs]
      for (const p of valid) {
        if (next.length >= 10) break
        const base = p.name && p.name !== 'Imported' ? p.name : label // 'Imported' = nama generik parser → guna nama fail
        let name = base
        for (let k = 2; next.some((c) => c.name === name); k++) name = `${base} (${k})`
        names.push(name)
        next.push({ id: uid(), name, rig: 'custom', points: p.points, channels: {}, channelMode: 'avg', color: nextColor(next), hidden: false, pinned: false, dash: 'solid', weight: 2.2 })
      }
      return next
    })
    setStatus(`Imported ${valid.length > 1 ? `${valid.length} curves` : `"${valid[0].name && valid[0].name !== 'Imported' ? valid[0].name : label}"`} from ${label}${curvesRef.current.length + valid.length > 10 ? ' (max 10 curves — extras skipped)' : ''}`)
    return valid.length
  }

  const handleDrop = (e) => {
    e.preventDefault()
    setDragOver(false)
    const files = e.dataTransfer?.files
    if (!files?.length) return
    for (const f of files) {
      const ext = f.name.split('.').pop().toLowerCase()
      if (!['csv', 'txt', 'json'].includes(ext)) {
        setStatus(`Skipped ${f.name} — only CSV / TXT / JSON can be imported`)
        continue
      }
      const reader = new FileReader()
      reader.onload = () => {
        try {
          addImportedCurves(parseData({ content: reader.result, ext }), f.name.replace(/\.[^.]+$/, ''))
        } catch (err) {
          setStatus(`Drop failed: ${err.message}`)
        }
      }
      reader.onerror = () => setStatus(`Could not read ${f.name}`)
      reader.readAsText(f)
    }
  }

  // ── saved crossover simulations ──
  const [savedSims, setSavedSims] = useState(() => loadStored('savedSims', []))

  const saveSim = async () => {
    const sim = curves.find((c) => c.rig === 'sim')
    if (!sim) { setStatus('No sim curve on graph — simulate a crossover first'); return }
    const name = await askPrompt(`Name for this sim curve:`, sim.name.replace(/^XO: /, ''))
    if (!name) return
    const entry = { name, points: sim.points, source: sim.source, savedAt: new Date().toISOString() }
    setSavedSims((ss) => {
      const out = [...ss.filter((s) => s.name !== name), entry]
      safeSetItem('savedSims', JSON.stringify(out))
      return out
    })
    // rename curve on graph supaya senang rujuk
    setCurves((cs) => cs.map((c) => ((c.id || c.name) === (sim.id || sim.name) ? { ...c, name, savedSim: true } : c)))
    setStatus(`Sim "${name}" saved`)
  }

  const loadSim = (s) => {
    addModel({ ...s, rig: 'sim', source: 'saved sim', points: s.points })
  }

  const deleteSim = (name) => {
    setSavedSims((ss) => {
      const out = ss.filter((s) => s.name !== name)
      safeSetItem('savedSims', JSON.stringify(out))
      return out
    })
  }
  const [workspaces, setWorkspaces] = useState(() => loadStored('workspaces', {}))

  const saveWorkspace = async () => {
    const name = await askPrompt('Workspace name:', 'e.g. Wan\'er daily setup')
    if (!name) return
    const ws = {
      curves, eqFilters, eqPreamp, eqForCurve, selectedTarget, smoothing, normalize, normFreq, normDb,
      xDomain, yDomain, targetAdj, showLabels, inspector, showBands, showBounds, unitVariance, diffOn, theme, accent
    }
    setWorkspaces((w) => {
      const out = { ...w, [name]: { ...ws, savedAt: new Date().toISOString() } }
      safeSetItem('workspaces', JSON.stringify(out))
      return out
    })
    setStatus(`Workspace "${name}" saved`)
  }

  const loadWorkspace = (name) => {
    const ws = workspaces[name]
    if (!ws) return
    setCurves(ws.curves || [])
    setEqFilters(ws.eqFilters || [])
    setEqPreamp(ws.eqPreamp || 0)
    setEqForCurve(ws.eqForCurve || '')
    setSelectedTarget(ws.selectedTarget || '')
    setSmoothing(ws.smoothing ?? 0.15)
    setNormalize(!!ws.normalize)
    setNormFreq(ws.normFreq || 1000)
    setNormDb(ws.normDb || 0)
    if (ws.xDomain) setXDomain(ws.xDomain)
    if (ws.yDomain) setYDomain(ws.yDomain)
    if (ws.targetAdj) setTargetAdj(ws.targetAdj)
    if (ws.showLabels !== undefined) setShowLabels(ws.showLabels)
    if (ws.inspector !== undefined) setInspector(ws.inspector)
    if (ws.showBands !== undefined) setShowBands(ws.showBands)
    if (ws.showBounds !== undefined) setShowBounds(ws.showBounds)
    if (ws.unitVariance !== undefined) setUnitVariance(ws.unitVariance)
    if (ws.diffOn !== undefined) setDiffOn(ws.diffOn)
    if (ws.theme) setTheme(ws.theme)
    if (ws.accent) setAccent(ws.accent)
    setStatus(`Workspace "${name}" loaded`)
  }

  const deleteWorkspace = (name) => {
    setWorkspaces((w) => {
      const out = { ...w }
      delete out[name]
      safeSetItem('workspaces', JSON.stringify(out))
      return out
    })
  }

  const handleImportFile = async () => {
    if (!window.api) return
    try {
      const raw = await window.api.importFile()
      if (!raw) return
      addImportedCurves(parseData(raw), raw.name || 'file')
    } catch (e) {
      setStatus(`Import failed: ${e.message}`)
    }
  }

  const handleImportUrl = async () => {
    const u = url.trim()
    if (!u) { setStatus('Paste a URL to a CSV/JSON/TXT file first'); return }
    if (!window.api) return
    setStatus('Fetching URL…')
    try {
      // pautan kongsi squig.link (?share=A,B) → muat turun L/R setiap model, purata
      if (/squig\.link/i.test(u) && /[?&]share=/.test(u)) {
        const res = await window.api.importSquig(u)
        const avg = (L, R) => {
          if (L && R) { const n = Math.min(L.length, R.length); return L.slice(0, n).map(([f, v], i) => [f, (v + R[i][1]) / 2]) }
          return L || R
        }
        const added = addImportedCurves(res.curves.map((c) => ({ name: c.name, points: avg(c.channels.L, c.channels.R) })), res.site)
        if (added) setUrl('')
        if (res.failed.length) setStatus(`Imported ${added} from ${res.site}. Not found: ${res.failed.join(', ')}`)
        return
      }
      const raw = await window.api.importUrl(u)
      if (addImportedCurves(parseData(raw), raw.name || 'URL')) setUrl('')
    } catch (e) {
      setStatus(`URL import failed: ${e.message}`)
    }
  }

  // ── Editor target interaktif: 16 titik kawalan diseret menegak pada graf ──
  const [targetEdit, setTargetEdit] = useState(null) // { name, pts:[[f,db]], origin:[[f,db]] }
  const startTargetEdit = () => {
    let base = null
    if (target && target.points && target.points.length > 1) {
      let pts = adjustPoints(target.points, targetAdj)
      const off = normalize ? (normDb || 0) - interpolate(pts, normFreq) : 0
      base = pts.map(([f, v]) => [f, v + off])
    }
    const pts = TARGET_CTRL_FREQS.map((f) => [f, base ? Math.round(interpolate(base, f) * 10) / 10 : 0])
    setTargetEdit({ name: target ? `${target.name} (edited)` : 'My target', pts, origin: pts.map((p) => [...p]) })
    setStatus('Drag the squares on the graph (or focus one and use ↑ ↓). Save when you are happy.')
  }
  const editTargetPoint = (i, db) => setTargetEdit((te) => (te ? { ...te, pts: te.pts.map((p, j) => (j === i ? [p[0], db] : p)) } : te))
  const saveTargetEdit = () => {
    const name = (targetEdit?.name || '').trim()
    if (!name) { setStatus('Give the target a name first'); return }
    const points = smoothPoints(denseFromControlPoints(targetEdit.pts), 0.12)
    setCustomTargets((ct) => {
      const out = { ...ct, [name]: { name, points, rig: 'custom', source: 'editor' } }
      safeSetItem('customTargets', JSON.stringify(out))
      return out
    })
    setSelectedTarget(`custom:${name}`)
    setTargetEdit(null)
    setStatus(`Target "${name}" saved and selected`)
  }

  // ── Sandaran / pulih pustaka (semua data setempat kecuali sesi graf) ──
  const LIBRARY_KEYS = ['favs', 'recents', 'eqPresets', 'customTargets', 'collection', 'hearingProfile', 'savedSims', 'workspaces', 'blindHistory', 'theme', 'accent', 'lang', 'sidebarWidth']
  const exportLibrary = async () => {
    if (!window.api) return
    const data = {}
    for (const k of LIBRARY_KEYS) { const v = localStorage.getItem(k); if (v !== null) data[k] = v }
    const text = JSON.stringify({ app: 'iemunity', format: 1, exportedAt: new Date().toISOString(), data }, null, 2)
    const ok = await window.api.saveText(`iemunity-backup-${new Date().toISOString().slice(0, 10)}.json`, text)
    if (ok) setStatus(`Backup saved (${Object.keys(data).length} items: favorites, collection, presets, targets, workspaces…)`)
  }
  const importLibrary = async () => {
    if (!window.api) return
    let raw
    try { raw = await window.api.loadPreset() } catch (e) { setStatus(`Restore failed: ${e.message}`); return }
    if (!raw) return
    try {
      const b = JSON.parse(raw)
      if (!b || b.app !== 'iemunity' || b.format !== 1 || typeof b.data !== 'object') throw new Error('This is not an IEMunity backup file')
      const keys = Object.keys(b.data).filter((k) => LIBRARY_KEYS.includes(k) && typeof b.data[k] === 'string')
      if (!keys.length) throw new Error('The backup contains no restorable data')
      // validasi JSON setiap kunci (kecuali nilai teks biasa) SEBELUM menulis apa-apa
      for (const k of keys) { if (!['theme', 'accent', 'lang', 'sidebarWidth'].includes(k)) JSON.parse(b.data[k]) }
      if (!window.confirm(`Replace your current favorites, collection, presets, targets and workspaces with the backup from ${(b.exportedAt || '').slice(0, 10) || 'an unknown date'}? The app will reload.`)) return
      for (const k of keys) localStorage.setItem(k, b.data[k])
      window.location.reload()
    } catch (e) {
      setStatus(`Restore failed: ${e.message}`)
    }
  }

  // ── Laporan PNG / PDF ──
  const makeReport = async (asPdf) => {
    const svg = document.querySelector('.graph-svg')
    if (!svg || !curves.some((c) => !c.hidden)) { setStatus('Add at least one visible curve before making a report'); return }
    setStatus('Building report…')
    try {
      const rep = await buildReport({ svg, theme, curves: viewCurves, target, targetName: selectedTarget.replace(/^custom:/, ''), eqFilters, eqPreamp, eqCurveName: eqCurve ? eqCurve.name : '' })
      if (asPdf) {
        const ok = await window.api.savePdf(rep.dataUrl, 'iemunity-report.pdf', rep.width > rep.height)
        if (ok) setStatus('PDF report saved')
      } else {
        const a = document.createElement('a')
        a.download = 'iemunity-report.png'
        a.href = rep.dataUrl
        a.click()
        setStatus('PNG report exported')
      }
    } catch (e) {
      setStatus(`Report failed: ${e.message}`)
    }
  }

  const exportPng = () => {
    const svg = document.querySelector('.graph-svg')
    if (!svg) return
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
    const blob = new Blob([data], { type: 'image/svg+xml' })
    const url2 = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = 2600
      canvas.height = 1400
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = bgColor
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url2)
      try {
        const a = document.createElement('a')
        a.download = 'graph.png'
        a.href = canvas.toDataURL('image/png')
        a.click()
        setStatus('PNG exported')
      } catch (e) {
        setStatus(`PNG export failed: ${e.message}`)
      }
    }
    img.onerror = () => { URL.revokeObjectURL(url2); setStatus('PNG export failed: image load error') }
    img.src = url2
  }

  const shareState = async () => {
    const state = {
      curves: curves.map((c) => ({ name: c.name, rig: c.rig, source: c.source, channelMode: c.channelMode, hidden: c.hidden, dash: c.dash, weight: c.weight })),
      selectedTarget,
      smoothing,
      normalize,
      normFreq,
      normDb,
      xDomain,
      yDomain,
      targetAdj
    }
    const json = JSON.stringify(state)
    if (window.api) {
      const ok = await window.api.saveText('graph-share.json', JSON.stringify(JSON.parse(json), null, 2))
      if (ok) setStatus('Share state saved to file')
    }
  }

  const loadShareState = async () => {
    if (!window.api) return
    let raw = null
    try { raw = await window.api.loadPreset() } catch (e) { setStatus(`Load failed: ${e.message}`); return }
    if (!raw) return
    try {
      const p = JSON.parse(raw)
      setSmoothing(p.smoothing ?? 0.15)
      setNormalize(!!p.normalize)
      setNormFreq(p.normFreq || 1000)
      setNormDb(p.normDb || 0)
      if (p.xDomain) setXDomain(p.xDomain)
      if (p.yDomain) setYDomain(p.yDomain)
      if (p.targetAdj) setTargetAdj(p.targetAdj)
      if (p.selectedTarget) setSelectedTarget(p.selectedTarget)
      for (const sc of p.curves || []) {
        if (sc.rig === 'custom' || sc.rig === 'sim') continue // tiada measurement dalam DB untuk fetch
        await addModel({ name: sc.name, rig: sc.rig, source: sc.source }) // source: tanpanya model AutoEq/squig yang salah boleh dipadan
      }
      // apply per-curve props (hanya gaya — channelMode tak boleh dipaksa tanpa tukar points)
      setCurves((cs) => cs.map((c) => {
        const sc = (p.curves || []).find((x) => x.name === c.name && x.rig === c.rig)
        return sc ? { ...c, hidden: !!sc.hidden, dash: sc.dash || c.dash, weight: sc.weight || c.weight } : c
      }))
      setStatus('Share state loaded')
    } catch (e) {
      setStatus(`Load failed: ${e.message}`)
    }
  }

  const resetAdj = () => setTargetAdj({ tilt: 0, earGain: 0, bass: 0, treble: 0 })

  const yScaleOptions = [10, 15, 20, 30, 40, 50]
  const cycleYScale = () => {
    const cur = yDomain[1] - yDomain[0]
    const idx = yScaleOptions.findIndex((v) => Math.abs(v - cur) < 0.5)
    const next = yScaleOptions[(idx + 1) % yScaleOptions.length] || 20
    const mid = (yDomain[0] + yDomain[1]) / 2
    setYDomain([mid - next / 2, mid + next / 2])
  }

  const zoomPreset = (range) => setXDomain(range)

  const viewVisible = viewCurves.filter((c) => !c.hidden)
  // Rig berbeza pada graf yang sama → perbezaan 2–5k / 7–10k mungkin artifak rig
  const rigClass = (r) => (/4620|5128/i.test(r || '') ? '5128' : r === '711' || r === 'EARS + 711' ? '711' : null)
  const rigsOnGraph = new Set(viewVisible.filter((c) => c.rig !== 'custom' && c.rig !== 'sim').map((c) => rigClass(c.rig)).filter(Boolean))
  const mixedRigs = rigsOnGraph.has('5128') && rigsOnGraph.has('711')

  // nilai terkini untuk listener keyboard (didaftar sekali, lihat useEffect shortcut di atas)
  kb.current = { exportPng, curves, xDomain, setCurveField, undo, redo }

  return (
    <div className="app">
      <aside className={sidebarCollapsed ? 'sidebar collapsed' : 'sidebar'} style={sidebarCollapsed ? undefined : { width: sidebarWidth, minWidth: sidebarWidth }}>
        <h1>IEMunity</h1>
        <div className="tabs" role="tablist" aria-label="Sidebar sections">
          {[['db', 'Database'], ['eq', 'EQ'], ['device', 'Device'], ['tools', 'Tools'], ['extra', 'Library']].map(([id, label]) => (
            <button
              key={id}
              role="tab"
              id={`tab-${id}`}
              aria-selected={activeTab === id}
              aria-controls={`panel-${id}`}
              className={activeTab === id ? 'tab active' : 'tab'}
              onClick={() => setActiveTab(id)}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="panel-db" aria-labelledby="tab-db" className={activeTab === 'db' ? 'tabpanel' : 'tabpanel hidden'}><DbBrowser models={models} onAdd={addModel} isFav={isFav} toggleFav={toggleFav} loading={dbLoading} /></div>
        <div role="tabpanel" id="panel-eq" aria-labelledby="tab-eq" className={activeTab === 'eq' ? 'tabpanel' : 'tabpanel hidden'}>
          <EqPanel
            selectedCurve={eqCurve}
            onSelectCurve={(name) => switchEqTarget(name)}
            onFiltersChange={onFiltersChange}
            targetPoints={targets}
            curves={curves}
            deviceConstraints={deviceConstraints}
            customTargets={customTargets}
            hearingProfile={hearingProfile}
            appFilters={eqFilters}
            appPreamp={eqPreamp}
            onUndo={undo}
            onRedo={redo}
            canUndo={undoStack.current.length > 0}
            canRedo={redoStack.current.length > 0}
            preampOverride={preampOverride}
            onPreampOverride={setPreampManual}
            blind={blind}
            onApplyToDevice={async () => {
              const fn = devicePushRef.current
              if (!fn || !deviceConnected) return 'no-device'
              const ok = await fn()
              return ok ? 'ok' : 'fail'
            }}
          />
        </div>
        <div role="tabpanel" id="panel-device" aria-labelledby="tab-device" className={activeTab === 'device' ? 'tabpanel' : 'tabpanel hidden'}>
          <DevicePanel
            filters={eqFilters}
            preamp={eqPreamp}
            onConstraintsChange={(c) => { setDeviceConstraints(c); setDeviceConnected(!!c) }}
            onRegisterPush={(fn) => { devicePushRef.current = fn }}
            onFiltersFromDevice={(f) => {
              // onFiltersChange sendiri melekatkan pada curve visible pertama kalau tiada target dipilih
              if (eqForCurve || curves.some((c) => !c.hidden)) onFiltersChange(f, calcPreamp(f))
              else setStatus('Add a curve to the graph first, then pull — the EQ is shown on a curve')
            }}
          />
        </div>
        <div role="tabpanel" id="panel-tools" aria-labelledby="tab-tools" className={activeTab === 'tools' ? 'tabpanel' : 'tabpanel hidden'}>
          <div className="tools-panel">
            <h3>Universal EQ (squig.link / AutoEq / Wavelet format)</h3>
            <UniversalEqPanel filters={eqFilters} preamp={eqPreamp} onFiltersFromDevice={onFiltersChange} />
            <h3>{t('Equalizer APO — PC-wide EQ')}</h3>
            <p className="hint">Export config.txt for Equalizer APO (free Windows EQ). All PC audio (Spotify, YouTube, games) follows your EQ — no dongle needed.</p>
            <ApoApply filters={eqFilters} preamp={eqPreamp} />
            <ApoExport filters={eqFilters} preamp={eqPreamp} />
            <h3>{t('Export for your player')}</h3>
            <p className="hint">One click for Poweramp, Wavelet, JamesDSP, Equalizer APO / Peace, squig.link and JSON.</p>
            <ExportProfiles filters={eqFilters} preamp={eqPreamp} curveName={eqCurve ? eqCurve.name : 'EQ'} />
            <h3>{t('Find Similar IEMs')}</h3>
            <p className="hint">Scan database for IEMs with closest FR shape to the selected curve.</p>
            <FindSimilar curve={eqCurve || curves.filter((c) => !c.hidden)[0]} models={models} onLoad={addModel} />
            <h3>{t('Rank the database by target')}</h3>
            <p className="hint">Scores sampled models against the selected target and lists the closest matches.</p>
            <RankByTarget models={models} target={target} targetName={selectedTarget.replace(/^custom:/, '')} onLoad={addModel} />
            <h3>{t('Blind A/B Test')}</h3>
            <BlindTest
              curves={curves.filter((c) => !c.hidden)}
              blind={blind}
              setBlind={setBlind}
              hasEq={eqFilters.some((f) => f.enabled !== false)}
              onGoEq={() => setActiveTab('eq')}
              setMaskNames={setMaskNames}
            />
            <UnitVarianceCompare curves={curves.filter((c) => !c.hidden)} />
            <CrossoverSim
              curves={curves.filter((c) => !c.hidden)}
              onResult={(r) => {
                if (curves.length >= 10) { setStatus('Max 10 curves — remove one first'); return }
                if (curves.some((c) => c.name === r.name)) { setStatus('That sim already on graph'); return }
                setCurves((cs) => [...cs, { ...r, id: uid(), rig: 'sim', source: 'crossover sim', channels: {}, channelMode: 'avg', color: nextColor(cs), hidden: false, pinned: false, dash: 'dashed', weight: 2.2 }])
                setStatus(`Crossover curve added: ${r.name}`)
              }}
            />
            {curves.some((c) => c.rig === 'sim') && (
              <div className="row" style={{ marginTop: 6 }}>
                <button className="primary" onClick={saveSim}>💾 Save sim curve</button>
                <span className="hint" style={{ margin: 0 }}>Name it & add back anytime</span>
              </div>
            )}
            {savedSims.length > 0 && (
              <>
                <p className="mini-label" style={{ marginTop: 10 }}>Saved sims</p>
                <ul className="quick-list">
                  {savedSims.map((s) => (
                    <li key={s.name}>
                      <button className="model-btn" onClick={() => loadSim(s)} title={`${s.points.length} points`}>
                        <span className="mname">🔀 {s.name}</span>
                        <span className="rm" onClick={(e) => { e.stopPropagation(); deleteSim(s.name) }}>×</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <HearingTest
              onProfileSave={(p) => {
                setHearingProfile(p)
                safeSetItem('hearingProfile', JSON.stringify(p))
                setStatus('Hearing profile saved')
              }}
            />
            {hearingProfile && (
              <p className="hint">
                Hearing profile: {Object.entries(hearingProfile).map(([f, t]) => `${f >= 1000 ? f / 1000 + 'k' : f}Hz:${['normal', 'mild', 'moderate', 'severe', 'N/A'][t] || t}`).join(' · ')}
              </p>
            )}
            <AmpCalc curves={curves.filter((c) => !c.hidden)} />
          </div>
        </div>
        <div role="tabpanel" id="panel-extra" aria-labelledby="tab-extra" className={activeTab === 'extra' ? 'tabpanel' : 'tabpanel hidden'}>
          <div className="section">
            <h2>{t('Appearance')}</h2>
            <div className="row">
              <select value={theme} onChange={(e) => setTheme(e.target.value)} aria-label="Theme">
                <option value="dark">🌙 Dark</option>
                <option value="light">☀️ Light</option>
              </select>
              <select value={accent} onChange={(e) => setAccent(e.target.value)} aria-label="Accent colour">
                <option value="cyan">Cyan</option>
                <option value="purple">Purple</option>
                <option value="green">Green</option>
                <option value="orange">Orange</option>
                <option value="pink">Pink</option>
              </select>
            </div>
            <h2>{t('Language')}</h2>
            <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
              {LANGS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <h2>{t('Import')}</h2>
            <button onClick={handleImportFile}>Import file (CSV/JSON)…</button>
            <div className="row">
              <input type="text" placeholder="URL to CSV/JSON or squig.link share" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handleImportUrl() }} aria-label="Import URL" />
              <button onClick={handleImportUrl}>Fetch</button>
            </div>
            <p className="hint">CSV: "freq,db" per line. Multi-column & JSON supported. Or paste a squig.link share link (…squig.link/?share=…) to load a friend's whole graph.</p>
            <h2>{t('Share / Preset')}</h2>
            <div className="row">
              <button onClick={shareState}>Save state…</button>
              <button onClick={loadShareState}>Load state…</button>
            </div>
            <h2>{t('EQ applies to')}</h2>
            <select value={eqForCurve} onChange={(e) => switchEqTarget(e.target.value)} aria-label="EQ applies to">
              <option value="">— none —</option>
              {curves.map((c) => <option key={c.id || c.name} value={c.name}>{c.name}</option>)}
            </select>
            <h2>{t('Share & Export')}</h2>
            <div className="row">
              <button onClick={shareLink}>🔗 Share link/file</button>
              <button onClick={importShareLink}>Import share</button>
            </div>
            <div className="row">
              <button onClick={exportCsv}>Export CSV</button>
            </div>
            <h2>{t('Custom Target')}</h2>
            <div className="row">
              <button onClick={saveCurveAsTarget}>＋ Target from first curve</button>
            </div>
            {Object.keys(customTargets).length > 0 && (
              <ul className="quick-list">
                {Object.values(customTargets).map((t) => (
                  <li key={t.name}>
                    <button className="model-btn">
                      <span className="mname">🎯 {t.name} ({t.points.length} pts)</span>
                      <span className="rm" onClick={() => deleteCustomTarget(t.name)}>×</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="hint">Custom targets appear in the Target & AutoEQ dropdowns instantly.</p>
            {targetEdit ? (
              <div className="target-editor">
                <label className="field-label">Target name
                  <input type="text" value={targetEdit.name} onChange={(e) => setTargetEdit({ ...targetEdit, name: e.target.value })} aria-label="Target name" />
                </label>
                <p className="hint">Drag the squares on the graph up/down, or focus one and press ↑ ↓ (Shift = 2 dB). The dashed line is the result.</p>
                <div className="row">
                  <button className="primary" onClick={saveTargetEdit}>Save target</button>
                  <button onClick={() => setTargetEdit(null)}>Cancel</button>
                  <button onClick={() => setTargetEdit({ ...targetEdit, pts: targetEdit.pts.map(([f]) => [f, 0]) })}>Flatten</button>
                  <button onClick={() => setTargetEdit({ ...targetEdit, pts: targetEdit.origin.map((p) => [...p]) })}>Reset</button>
                </div>
              </div>
            ) : (
              <div className="row"><button onClick={startTargetEdit}>✏ Edit target on graph…</button></div>
            )}
            <h2>{t('My Collection')}</h2>
            <Collection
              collection={collection}
              curves={curves}
              onAdd={addModel}
              onRemove={toggleCollection}
              onUpdate={updateCollectionItem}
              onAddFromGraph={(name) => { const c = curves.find((x) => x.name === name); if (c) toggleCollection(c) }}
            />
            <h2>{t('Workspaces')}</h2>
            <div className="row">
              <button onClick={saveWorkspace}>💾 Save workspace</button>
            </div>
            {Object.keys(workspaces).length > 0 && (
              <ul className="quick-list">
                {Object.entries(workspaces).map(([name, ws]) => (
                  <li key={name}>
                    <button className="model-btn" onClick={() => loadWorkspace(name)} title={new Date(ws.savedAt).toLocaleDateString()}>
                      <span className="mname">📦 {name}</span>
                      <span className="rm" onClick={(e) => { e.stopPropagation(); deleteWorkspace(name) }}>×</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <h2>{t('Report')}</h2>
            <div className="row">
              <button onClick={() => makeReport(false)}>🖼 PNG report</button>
              <button onClick={() => makeReport(true)}>📄 PDF report</button>
            </div>
            <p className="hint">One page: graph, band levels, fit scores and your EQ — handy for forum posts.</p>
            <h2>{t('Backup')}</h2>
            <div className="row">
              <button onClick={exportLibrary}>⬇ Back up library…</button>
              <button onClick={importLibrary}>⬆ Restore…</button>
            </div>
            <p className="hint">Favorites, collection, presets, targets, workspaces and settings in one file.</p>
            <h2>{t('App Update')}</h2>
            <div className="row">
              <button disabled={checking} onClick={checkUpdate}>{checking ? 'Checking…' : '🔄 Check for updates'}</button>
              {updateInfo?.available && <button className="primary" onClick={downloadUpdate}>⬇ Download v{updateInfo.latest}</button>}
              {updateProgress && <span className="hint">{updateProgress.percent?.toFixed(0)}% ({updateProgress.mb} MB)</span>}
            </div>
            {updateInfo?.available && (
              <div className="row">
                <button onClick={installUpdate}>⚡ Install & restart</button>
                {updateInfo.notes && <p className="hint">{updateInfo.notes}</p>}
              </div>
            )}
            <h2>{t('Database cache')}</h2>
            {cacheInfo && (
              <p className="hint">
                {cacheInfo.books} phone books · {cacheInfo.measurements} measurements · {cacheInfo.mb} MB
              </p>
            )}
            <div className="row">
              <button className="primary" disabled={refreshing} onClick={refreshDatabase}>{refreshing ? 'Refreshing…' : '🔄 Refresh database (online)'}</button>
            </div>
            <div className="row">
              <button onClick={clearMeasurementCache}>Clear measurement cache</button>
            </div>
            <p className="hint">Refresh re-fetches crinacle + squig.link phone books (new IEM/models). Measurement cache only re-downloads when a model is opened again.</p>
            <h2>{t('Favorites & Recents')}</h2>
            {favorites.length > 0 && (
              <>
                <p className="mini-label">★ Favorites</p>
                <ul className="quick-list">
                  {favorites.map((m) => (
                    <li key={m.name + m.rig}>
                      <button className="model-btn" onClick={() => addModel(m)}>
                        <span className="mname">{m.name}</span>
                        <span className="rm" onClick={(e) => { e.stopPropagation(); toggleFav(m) }}>×</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {recents.length > 0 && (
              <>
                <p className="mini-label">🕙 Recent</p>
                <ul className="quick-list">
                  {recents.map((m) => (
                    <li key={m.name + m.rig}>
                      <button className="model-btn" onClick={() => addModel(m)}>
                        <span className="mname">{m.name}</span>
                        <span className="fav-star" onClick={(e) => { e.stopPropagation(); toggleFav(m) }} title="Toggle favorite">{isFav(m) ? '★' : '☆'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {favorites.length === 0 && recents.length === 0 && <p className="hint">Add IEMs from the database — they appear here.</p>}
            <h2>{t('EQ Presets')}</h2>
            <div className="row">
              <button onClick={saveEqPreset}>💾 Save preset</button>
            </div>
            {Object.entries(eqPresets).map(([cn, ps]) => (
              <div key={cn}>
                <p className="mini-label">{cn}</p>
                <ul className="quick-list">
                  {ps.map((p) => (
                    <li key={p.name}>
                      <button className="model-btn" onClick={() => loadEqPreset(cn, p)}>
                        <span className="mname">{p.name} ({p.filters.length}F)</span>
                        <span className="rm" onClick={(e) => { e.stopPropagation(); deleteEqPreset(cn, p.name) }}>×</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )            )}
          </div>
        </div>
      </aside>
      {!sidebarCollapsed && (
        <div
          className={draggingSidebar ? 'sidebar-resize dragging' : 'sidebar-resize'}
          onMouseDown={(e) => { e.preventDefault(); setDraggingSidebar(true) }}
          title="Drag to resize"
        />
      )}
      <main className={dragOver ? 'main dragover' : 'main'} onDragOver={(e) => { e.preventDefault(); setDragOver(true) }} onDragLeave={() => setDragOver(false)} onDrop={handleDrop}>
        {dragOver && <div className="drop-overlay">📂 Drop CSV/JSON here to add curves</div>}
        <div className="main-top">
        {/* Toolbar dikumpul ikut fungsi (dulu 25+ kawalan sebaris, dipotong max-height 30vh + scroll dalaman) */}
        <div className="toolbar" role="toolbar" aria-label="Graph controls">
          <div className="tb-group">
            <label className="tb-field">
              <span className="tb-label">{t('Target')}</span>
              <select value={selectedTarget} onChange={(e) => setSelectedTarget(e.target.value)}>
                <option value="">{t('None')}</option>
                {Object.values(targets).map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
                {Object.values(customTargets).map((t) => <option key={`c_${t.name}`} value={`custom:${t.name}`}>🎯 {t.name}</option>)}
              </select>
            </label>
            <label className="tb-field">
              <span className="tb-label">{t('Smoothing')} {smoothing === 0 ? t('off') : `${smoothing.toFixed(2)} oct`}</span>
              <input type="range" min="0" max="0.67" step="0.01" value={smoothing} onChange={(e) => setSmoothing(parseFloat(e.target.value))} aria-label="Smoothing amount" />
            </label>
            <div className="seg seg-sm" role="group" aria-label="Smoothing presets">
              {[[0, t('Off')], [0.08, '1/12'], [0.17, '1/6'], [0.33, '1/3']].map(([v, label]) => (
                <button key={label} className={Math.abs(smoothing - v) < 0.005 ? 'on' : ''} aria-pressed={Math.abs(smoothing - v) < 0.005} onClick={() => setSmoothing(v)} title={v ? `${label} octave smoothing` : 'No smoothing'}>{label}</button>
              ))}
            </div>
          </div>

          <div className="tb-group">
            <label className="chk"><input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} /> {t('Normalize')}</label>
            <label className="tb-inline" title="Frequency to align curves at">
              {t('at')} <input type="number" step="100" min="20" max="20000" value={normFreq} disabled={!normalize} onChange={(e) => setNormFreq(+e.target.value)} aria-label="Normalize frequency (Hz)" /> Hz
            </label>
            <label className="tb-inline" title="Level every curve is aligned to at that frequency">
              {t('to')} <input type="number" step="1" value={normDb} disabled={!normalize} onChange={(e) => setNormDb(+e.target.value)} aria-label="Normalize level (dB)" /> dB
            </label>
          </div>

          <div className="tb-group tb-chips" role="group" aria-label="Overlays">
            <label className="chip"><input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> {t('Labels')}</label>
            <label className="chip"><input type="checkbox" checked={inspector} onChange={(e) => setInspector(e.target.checked)} /> {t('Inspector')}</label>
            <label className="chip"><input type="checkbox" checked={showBands} onChange={(e) => setShowBands(e.target.checked)} /> {t('Bands')}</label>
            <label className="chip" title="±3→5 dB band around the target (needs a target)"><input type="checkbox" checked={showBounds} onChange={(e) => setShowBounds(e.target.checked)} /> {t('Pref bounds')}</label>
            <label className="chip" title="±2 dB typical unit-to-unit variance"><input type="checkbox" checked={unitVariance} onChange={(e) => setUnitVariance(e.target.checked)} /> {t('Unit variance')}</label>
            <label className="chip" title="Difference between the first two visible curves"><input type="checkbox" checked={diffOn} onChange={(e) => setDiffOn(e.target.checked)} /> {t('A−B diff')}</label>
          </div>

          <div className="tb-group" role="group" aria-label="View range">
            <div className="seg">
              <button onClick={() => zoomPreset([20, 20000])} className={xDomain[0] <= 20 && xDomain[1] >= 20000 ? 'on' : ''}>{t('Full')}</button>
              <button onClick={() => zoomPreset([20, 300])}>Bass</button>
              <button onClick={() => zoomPreset([200, 3000])}>{t('Mids')}</button>
              <button onClick={() => zoomPreset([2000, 20000])}>Treble</button>
            </div>
            <button onClick={cycleYScale} title="Cycle vertical range">Y ±{Math.round((yDomain[1] - yDomain[0]) / 2)} dB</button>
            <button onClick={() => { setXDomain([20, 20000]); setYDomain([-15, 15]) }} title="Reset zoom and pan">{t('Reset view')}</button>
          </div>

          <div className="tb-group tb-right">
            <button onClick={recolor} title="Shuffle curve colours">🎨 {t('Recolor')}</button>
            <button onClick={exportPng} title="Export graph as PNG (S)">📷 PNG</button>
            <button onClick={() => setShowHelp(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">?</button>
            <button onClick={() => { autoCollapsed.current = false; setSidebarCollapsed(!sidebarCollapsed) }} title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}>{sidebarCollapsed ? `☰ ${t('Sidebar')}` : `✕ ${t('Sidebar')}`}</button>
          </div>
        </div>

        {target && (
          <div className="controls targetadj">
            <span>Target adj:</span>
            <label>Tilt<input type="range" min="-0.5" max="0.5" step="0.05" value={targetAdj.tilt} onChange={(e) => setTargetAdj({ ...targetAdj, tilt: +e.target.value })} /><span className="val">{targetAdj.tilt.toFixed(2)}</span></label>
            <label>Ear<input type="range" min="-6" max="6" step="0.5" value={targetAdj.earGain} onChange={(e) => setTargetAdj({ ...targetAdj, earGain: +e.target.value })} /><span className="val">{targetAdj.earGain.toFixed(1)}</span></label>
            <label>Bass<input type="range" min="-10" max="10" step="0.5" value={targetAdj.bass} onChange={(e) => setTargetAdj({ ...targetAdj, bass: +e.target.value })} /><span className="val">{targetAdj.bass.toFixed(1)}</span></label>
            <label>Treble<input type="range" min="-10" max="10" step="0.5" value={targetAdj.treble} onChange={(e) => setTargetAdj({ ...targetAdj, treble: +e.target.value })} /><span className="val">{targetAdj.treble.toFixed(1)}</span></label>
            <button onClick={resetAdj}>Remove adj</button>
          </div>
        )}

        <div className="graph-wrap">
        {curves.length === 0 && (
          <div className="empty-state">
            <div className="empty-card">
              <h2>{t('Compare frequency responses')}</h2>
              <p>{t('Add an IEM or headphone from the database, or drop a CSV / JSON measurement anywhere on this window.')}</p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="primary" onClick={() => { setSidebarCollapsed(false); setActiveTab('db') }}>{t('Browse database')}</button>
                <button onClick={handleImportFile}>{t('Import file…')}</button>
              </div>
              <p className="hint">{dbLoading ? 'Loading database…' : `${models.length.toLocaleString()} models available`} · press <kbd>?</kbd> for shortcuts</p>
            </div>
          </div>
        )}
        <Graph
          theme={theme}
          curves={graphCurves}
          target={target}
          targetAdj={targetAdj}
          bounds={boundsFn}
          xDomain={xDomain}
          setXDomain={setXDomain}
          yDomain={yDomain}
          setYDomain={setYDomain}
          smoothing={smoothing}
          normalize={normalize}
          normFreq={normFreq}
          normDb={normDb}
          showLabels={showLabels}
          inspector={inspector}
          showBands={showBands}
          diff={diffCurve}
          eqFilters={eqFilters}
          onEqFilterChange={onEqFilterGraphChange}
          unitVariance={unitVariance}
          onContextAction={handleGraphContext}
          editPoints={targetEdit ? targetEdit.pts : null}
          onEditPointChange={editTargetPoint}
        />
        </div>
        <UnitVarianceNote enabled={unitVariance} />
        </div>

        <div className="main-bottom">
        {diffCurve && (
          <p className="hint diff-note">
            A−B diff: {viewCurves.filter((c) => !c.hidden)[0]?.name} − {viewCurves.filter((c) => !c.hidden)[1]?.name} (yellow dashed line)
          </p>
        )}

        {mixedRigs && (
          <p className="warn-msg">⚠ Curves from different rigs (5128 and 711) are on the graph. Differences around 2–5 kHz and 7–10 kHz can be rig artefacts, not real tuning differences.</p>
        )}

        {target && curves.length > 0 && (
          <ScorePanel curves={viewVisible} targets={{ ...targets, ...(selectedTarget.startsWith('custom:') ? { [selectedTarget]: target } : {}) }} selectedTarget={selectedTarget} />
        )}

        {target && viewVisible.length > 0 && target.points && (
          <DeviationPanel curves={viewVisible} targetPoints={adjustPoints(target.points, targetAdj)} targetName={selectedTarget.replace(/^custom:/, '')} />
        )}

        {viewVisible.length > 0 && (
          <CompareTable curves={viewVisible} />
        )}

        <p className="status">{status}</p>
        <p className="hint">Scroll = zoom · Drag = pan · {models.length} models in database{eqFilters.length > 0 ? ' · EQ nodes ● draggable (freq/gain), double-click remove' : ''}</p>

        <table className="manage">
          <thead>
            <tr><th scope="col"><span className="sr-only">{t('Colour')}</span></th><th scope="col">{t('Name')}</th><th scope="col">Rig</th><th scope="col">{t('Channel')}</th><th scope="col">{t('Line')}</th><th scope="col">{t('Weight')}</th><th scope="col"><span className="sr-only">{t('Actions')}</span></th></tr>
          </thead>
          <tbody>
            {curves.map((c) => (
              <tr key={c.id || c.name} className={c.name === eqForCurve ? 'eqsel' : ''}>
                <td>
                  <input type="color" value={c.color} onChange={(e) => setCurveField(c.id || c.name, 'color', e.target.value)} className="color-input" aria-label={`Colour of ${c.name}`} />
                </td>
                <td className="cname" title={maskNames?.[c.name] || c.name}>
                  {maskNames?.[c.name] || c.name}
                  {c.eqFilters && c.eqFilters.length > 0 && <span className="eqbadge" title={`${c.eqFilters.length} EQ filters`}>EQ</span>}
                </td>
                <td>{RIG_LABEL[c.rig] || c.rig}</td>
                <td>
                  {(c.channels && (c.channels.L || c.channels.R)) ? (
                    <select value={c.channelMode} onChange={(e) => changeChannel(curves.indexOf(c), e.target.value)}>
                      {c.channels.L && <option value="L">L</option>}
                      {c.channels.R && <option value="R">R</option>}
                      {c.channels.L && c.channels.R && <option value="avg">Avg</option>}
                    </select>
                  ) : '—'}
                </td>
                <td>
                  <select value={c.dash} onChange={(e) => setCurveField(c.id || c.name, 'dash', e.target.value)}>
                    <option value="solid">Solid</option>
                    <option value="dashed">Dashed</option>
                    <option value="dotted">Dotted</option>
                    <option value="dashdot">Dash-dot</option>
                  </select>
                </td>
                <td>
                  <select value={c.weight} onChange={(e) => setCurveField(c.id || c.name, 'weight', +e.target.value)}>
                    {[1, 1.5, 2.2, 3, 4].map((w) => <option key={w} value={w}>{w}</option>)}
                  </select>
                </td>
                <td className="actions">
                  <button title={c.hidden ? 'Show curve' : 'Hide curve'} aria-label={`${c.hidden ? 'Show' : 'Hide'} ${c.name}`} aria-pressed={!!c.hidden} onClick={() => setCurveField(c.id || c.name, 'hidden', !c.hidden)}>{c.hidden ? '🚫' : '👁'}</button>
                  <button title="Pin as baseline" aria-label={`Pin ${c.name} as baseline`} aria-pressed={!!c.pinned} className={c.pinned ? 'pinned' : ''} onClick={() => togglePin(c.id || c.name)}>📌</button>
                  <button title="Apply EQ to this curve" aria-label={`Apply EQ to ${c.name}`} className={c.name === eqForCurve ? 'on' : ''} onClick={() => { switchEqTarget(c.name); setActiveTab('eq') }}>🎚</button>
                  <button title="Remove curve" aria-label={`Remove ${c.name}`} className="rm-btn" onClick={() => removeCurve(c.id || c.name)}>×</button>
                </td>
              </tr>
            ))}
           </tbody>
        </table>
        </div>
      </main>
      {toast && <div className="toast" role="status" aria-live="polite" key={toast.id}>{toast.msg}</div>}
      {showHelp && (
        <div className="modal-overlay" onClick={() => setShowHelp(false)}>
          <div className="modal-box help-box" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
            <p className="modal-title">{t('Keyboard shortcuts')}</p>
            <dl className="shortcut-list">
              {SHORTCUTS.map(([keys, what]) => (
                <React.Fragment key={keys}>
                  <dt><kbd>{keys}</kbd></dt>
                  <dd>{t(what)}</dd>
                </React.Fragment>
              ))}
            </dl>
            <div className="modal-actions"><button className="primary" onClick={() => setShowHelp(false)} autoFocus>{t('Close')}</button></div>
          </div>
        </div>
      )}
      {promptModal && (
        <PromptModal
          title={promptModal.title}
          placeholder={promptModal.placeholder}
          defaultValue={promptModal.defaultValue}
          onSubmit={(v) => { promptModal.resolve(v); setPromptModal(null) }}
          onCancel={() => { promptModal.resolve(null); setPromptModal(null) }}
        />
      )}
    </div>
  )
}
