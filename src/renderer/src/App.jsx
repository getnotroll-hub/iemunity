import React, { useState, useMemo, useEffect, useRef } from 'react'
import Graph, { smoothPoints, adjustPoints } from './Graph'
import DbBrowser from './DbBrowser'
import EqPanel from './EqPanel'
import DevicePanel from './DevicePanel'
import { ScorePanel, CompareTable, DeviationPanel } from './Stats'
import { UnitVarianceNote } from './FeaturePanels'
import PromptModal from './PromptModal'
import LibraryTab from './components/LibraryTab'
import ToolsTab from './components/ToolsTab'
import CurveTable, { rigLabel } from './components/CurveTable'
import DeviceSync from './components/DeviceSync'
import DeviceCapabilities from './components/DeviceCapabilities'
import DeviceBackups from './components/DeviceBackups'
import Card from './components/Card'
import GettingStarted from './components/GettingStarted'
import { HANDLER_CAPS } from './deviceStatus'
import { makeBackup, parseBackup, backupFileName } from './deviceBackup'
import { usePersisted } from './hooks/usePersisted'
import { parseData, cleanCurves, cleanView, mergeChannels, sameCurve, uniqueCurveName } from './data'
import { sanitizeFilters } from './eqImport'
import { replaceTagged } from './channelMatch'
import { filterChainDb, sideOf, calcPreamp, interpolate, TARGET_CTRL_FREQS, denseFromControlPoints, eqToEqualizerApo } from './dsp'
import { makeT, installDomTranslator, HTML_LANG, LANGS } from './i18n'
import { buildReport } from './report'
import { cardModel, cardFileName, drawEqCard } from './eqCard'
import { buildCsv, encodeShare, decodeShare, svgToPngDataUrl } from './shareExport'
import Toolbar from './components/Toolbar'
import { useSession } from './hooks/useSession'
import { cycleProfile } from './profiles'
import { warn } from './log'
import { safeSetItem, uid } from './storage'
import { useStatus } from './hooks/useStatus'
import { useLibrary } from './hooks/useLibrary'
import { useDatabase } from './hooks/useDatabase'
import { useUpdater } from './hooks/useUpdater'
import { useShortcuts, SHORTCUTS } from './hooks/useShortcuts'
import { useDeviceContext, useAutoProfiles } from './hooks/useAutoProfiles'

// lengkung yang memaparkan saluran L atau R menunjukkan filter saluran itu; 'avg' menunjukkan purata
const COLORS = ['#4fc3f7', '#ffb74d', '#81c784', '#f06292', '#9575cd', '#4db6ac', '#e57373', '#ba68c8', '#a1887f', '#90a4ae', '#ffd54f', '#64b5f6']
// warna pertama yang belum dipakai — `cs.length % 12` bagi warna sama bila curve tengah dibuang
const nextColor = (cs) => COLORS.find((c) => !cs.some((x) => x.color === c)) || COLORS[cs.length % COLORS.length]

// kunci localStorage yang disandarkan; nilai teks biasa (bukan JSON) disenaraikan berasingan
const LIBRARY_KEYS = ['favs', 'recents', 'eqPresets', 'customTargets', 'collection', 'hearingProfile', 'hearingEars', 'savedSims', 'workspaces', 'profiles', 'rigComp', 'autoSwitch', 'deviceAutoBackup', 'blindHistory', 'theme', 'accent', 'lang', 'sidebarWidth']
const PLAIN_KEYS = ['theme', 'accent', 'lang', 'sidebarWidth']

// nama paparan unik + nama asal (untuk muat semula daripada pangkalan data)
const curveNames = (cs, m) => {
  const name = uniqueCurveName(cs, m)
  return name === m.name ? { name } : { name, dbName: m.name }
}

export default function App() {
  const { status, toast, setStatus } = useStatus()
  const lib = useLibrary()
  const db = useDatabase(setStatus)
  const updater = useUpdater(setStatus)
  const { models, targets, dbLoading } = db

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
  const [showHelp, setShowHelp] = useState(false)
  const [blind, setBlind] = useState(null) // keadaan blind test (EQ vs asal) — dikongsi dengan EqPanel
  const [maskNames, setMaskNames] = useState(null) // { namaSebenar: 'Curve A' } semasa blind test IEM
  const [eqFilters, setEqFilters] = useState([])
  const [eqPreamp, setEqPreamp] = useState(0)
  const [eqForCurve, setEqForCurve] = useState('')
  const [activeTab, setActiveTab] = useState('db')
  const [showBands, setShowBands] = useState(true)
  const [diffOn, setDiffOn] = useState(false)
  const [deviceConstraints, setDeviceConstraints] = useState(null)
  const devicePushRef = useRef(null)
  const devicePullRef = useRef(null)
  const [guideClosed, setGuideClosed] = usePersisted('guideClosed', false)
  const [autoBackup, setAutoBackup] = usePersisted('deviceAutoBackup', true)
  const [backupTick, setBackupTick] = useState(0)
  const [deviceConnected, setDeviceConnected] = useState(false)
  const [deviceSnap, setDeviceSnap] = useState(null) // { kind: 'pulled'|'pushed', model, filters, preamp, at }
  const [unitVariance, setUnitVariance] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState(() => parseInt(localStorage.getItem('sidebarWidth')) || 360)
  const [draggingSidebar, setDraggingSidebar] = useState(false)
  const [activeProfileId, setActiveProfileId] = useState(null)

  // ── sidebar resize ──
  useEffect(() => {
    if (!draggingSidebar) return undefined
    const move = (e) => setSidebarWidth(Math.min(600, Math.max(280, e.clientX)))
    const up = () => setDraggingSidebar(false)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [draggingSidebar])
  useEffect(() => { if (!draggingSidebar) safeSetItem('sidebarWidth', String(sidebarWidth)) }, [draggingSidebar, sidebarWidth])

  // ── bahasa / tema ──
  const [lang, setLang] = useState(() => {
    const l = localStorage.getItem('lang')
    return LANGS.some(([id]) => id === l) ? l : 'en'
  })
  const t = React.useMemo(() => makeT(lang), [lang])
  useEffect(() => {
    document.documentElement.lang = HTML_LANG[lang] || 'en'
    safeSetItem('lang', lang)
    return installDomTranslator(lang) // menterjemah SEMUA panel + mesej status; pembersih memulihkan teks Inggeris
  }, [lang])
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark')
  const [accent, setAccent] = useState(() => localStorage.getItem('accent') || 'cyan')
  useEffect(() => { document.documentElement.dataset.theme = theme; safeSetItem('theme', theme) }, [theme])
  useEffect(() => { document.documentElement.dataset.accent = accent; safeSetItem('accent', accent) }, [accent])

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

  const kb = useRef({})
  useShortcuts(kb, { setShowHelp, setDiffOn, setShowLabels, setInspector, setUnitVariance, setXDomain })

  // prompt() replacement modal state
  const [promptModal, setPromptModal] = useState(null)
  const askPrompt = (title, placeholder, defaultValue = '') =>
    new Promise((resolve) => {
      setPromptModal({ title, placeholder, defaultValue, resolve })
    })

  // -- session auto-save/restore (lihat hooks/useSession.js) --
  useSession(
    { curves, eqFilters, eqPreamp, eqForCurve, selectedTarget, smoothing, normFreq, normDb, normalize, targetAdj },
    { setCurves, setEqFilters, setEqPreamp, setEqForCurve, setSelectedTarget, setSmoothing, setNormFreq, setNormDb, setNormalize, setTargetAdj },
    setStatus
  )

  // -- custom target dari curve --
  const saveCurveAsTarget = async () => {
    const c = curves.find((x) => !x.hidden)
    if (!c) { setStatus('No curve to use as target'); return }
    const name = await askPrompt(`Custom target name from "${c.name}":`, 'e.g. My Warm Target')
    if (!name) return
    lib.putCustomTarget(name, { name, points: c.points, rig: c.rig, source: c.source })
    setStatus(`Target "${name}" saved — select it in Target/AutoEQ dropdown`)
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
    const { link, kb } = encodeShare(state)
    try {
      await navigator.clipboard.writeText(link)
      setStatus(`Share link copied (${kb.toFixed(0)} KB) — friends can import it via Library → Import share`)
    } catch (e) {
      warn('clipboard write', e)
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
      const state = decodeShare(link)
      const validCurves = cleanCurves((Array.isArray(state.curves) ? state.curves : []).map((c) => c && { ...c, eqFilters: c.eq }))
      const sharedEq = Array.isArray(state.eq) ? sanitizeFilters(state.eq) : null
      if (!validCurves.length) throw new Error('No valid curves in link')
      // preamp per-curve: share lama tiada eqPreamp → kira semula supaya tak clip
      const newCurves = validCurves.slice(0, 10).map((c, i) => ({
        id: uid(), name: c.name, rig: 'custom', source: c.source || 'shared', points: c.points, channels: {}, channelMode: 'avg',
        color: COLORS[i % COLORS.length], hidden: false, pinned: false, dash: 'solid', weight: 2.2,
        eqFilters: c.eqFilters, preamp: c.eqFilters.length ? calcPreamp(c.eqFilters) : 0
      }))
      setCurves(newCurves)
      if (Number.isFinite(state.smoothing)) setSmoothing(state.smoothing)
      if (Number.isFinite(state.normFreq)) setNormFreq(state.normFreq)
      if (Number.isFinite(state.normDb)) setNormDb(state.normDb)
      if (typeof state.target === 'string') setSelectedTarget(state.target)
      if (typeof state.eqFor === 'string' && state.eqFor) setEqForCurve(state.eqFor)
      if (sharedEq) {
        setPreampOverride(null)
        setEqFilters(sharedEq)
        setEqPreamp(Number.isFinite(state.eqPreamp) ? state.eqPreamp : calcPreamp(sharedEq))
      }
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
    const ok = await window.api.saveText('graph-export.csv', buildCsv(curves))
    if (ok) setStatus('CSV exported') // dulu "CSV exported" dipaparkan walaupun pengguna membatalkan dialog simpan
  }

  // -- diff curve (A−B): dua curve pertama yang visible, normalized seperti graph --
  const diffCurve = useMemo(() => {
    if (!diffOn) return null
    const vis = curves.filter((c) => !c.hidden)
    if (vis.length < 2) return null
    const [a, b] = vis
    if (!a.points?.length || !b.points?.length) return null
    // align kedua-dua ke normFreq (sama macam graph bila normalize ON)
    const offA = normalize ? (normDb || 0) - interpolate(a.points, normFreq) : 0
    const offB = normalize ? (normDb || 0) - interpolate(b.points, normFreq) : 0
    return a.points.map(([f, v]) => [f, (v + offA) - (interpolate(b.points, f) + offB)])
  }, [diffOn, curves, normalize, normFreq, normDb])

  // -- EQ presets per curve --
  const saveEqPreset = async () => {
    if (!eqForCurve || !eqFilters.length) { setStatus('No EQ to save'); return }
    const name = await askPrompt(`EQ preset name for "${eqForCurve}":`, 'e.g. Harman -2dB bass')
    if (!name) return
    lib.putEqPreset(eqForCurve, { name, filters: eqFilters, preamp: eqPreamp })
    setStatus(`Preset "${name}" saved`)
  }
  const loadEqPreset = (curveName, preset) => {
    switchEqTarget(curveName, preset.filters, preset.preamp)
    setStatus(`Preset "${preset.name}" loaded`)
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
  const handleGraphContext = (action, freq) => {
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
        lib.putCustomTarget(name, { name, points: c.points, rig: c.rig, source: c.source })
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
    if (filters !== undefined) recordHistory(null, name) // load preset = langkah yang boleh di-undo
    setEqForCurve(name)
    if (filters !== undefined) {
      setPreampOverride(null) // pre-amp preset dipakai tepat; override lama akan menimpanya pada suntingan seterusnya (clip)
      setEqFilters(filters)
      setEqPreamp(preamp || 0)
      setCurves((cs) => cs.map((c) => (c.name === name ? { ...c, eqFilters: filters, preamp: preamp || 0 } : c)))
      return
    }
    const c = curves.find((x) => x.name === name)
    const cf = c?.eqFilters || []
    if (cf.length) {
      setPreampOverride(null)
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
    const rejection = (cs) => (sameCurve(cs, { ...m, rig: modelRig })
      ? `${m.name} is already on the graph`
      : cs.length >= 10 ? 'Max 10 curves — remove one first' : null)
    try {
      const pre = rejection(curvesRef.current)
      if (pre) { setStatus(pre); return } // tak perlu download measurement kalau pasti ditolak
      // model dengan points sendiri (crossover sim, shared, dll.) — terus add tanpa fetch
      if (Array.isArray(m.points) && m.points.length > 1) {
        setCurves((cs) => (rejection(cs) ? cs : [...cs, { id: uid(), ...curveNames(cs, { ...m, rig: modelRig }), rig: modelRig, source: m.source || 'local', points: m.points, channels: {}, channelMode: 'avg', color: nextColor(cs), hidden: false, pinned: false, dash: m.dash || 'solid', weight: 2.2, eqFilters: m.eqFilters || [], ...(props || {}) }]))
        setStatus(`Added: ${m.name}`)
        return
      }
      const channels = await window.api.dbMeasurements(m.name, m.rig, m.source)
      const { points, channelMode } = mergeChannels(channels)
      if (!points || !points.length) {
        setStatus(`Empty measurement for ${m.name}`)
        return
      }
      // semak semula selepas await (user mungkin klik dua kali / tambah curve lain sementara menunggu)
      const post = rejection(curvesRef.current)
      if (post) { setStatus(post); return }
      setCurves((cs) => (rejection(cs) ? cs : [...cs, { id: uid(), ...curveNames(cs, m), rig: m.rig, source: m.source || 'crinacle', points, channels, channelMode, color: nextColor(cs), hidden: false, pinned: false, dash: 'solid', weight: 2.2, ...(props || {}) }]))
      lib.trackRecent(m)
      setStatus(`Added: ${m.name} (${rigLabel(m.rig)}${m.source ? ` · ${m.source}` : ''})`)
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
      else if (mode === 'avg' && ch.L && ch.R) points = mergeChannels({ L: ch.L, R: ch.R }).points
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

  // ── Undo/redo EQ ──
  // Snapshot {filters, preamp, target} sebelum setiap mutasi. `key` menggabung mutasi berturut (drag node, menaip nombor)
  // dalam 0.9s menjadi SATU langkah undo.
  const undoStack = useRef([])
  const redoStack = useRef([])
  const lastRec = useRef({ key: null, t: 0 })
  const [, setHistTick] = useState(0)
  // `other` = lengkung selain `eqForCurve` yang akan ditulis ganti (preset/profil untuk lengkung lain) — undo mesti memulihkannya juga
  const snapshot = (other) => {
    const c = other && other !== eqForCurve ? curves.find((x) => x.name === other) : null
    return { filters: eqFilters, preamp: eqPreamp, target: eqForCurve, override: preampOverride, other: c ? { name: c.name, eqFilters: c.eqFilters, preamp: c.preamp } : null }
  }
  const recordHistory = (key, other) => {
    const now = Date.now()
    if (key && lastRec.current.key === key && now - lastRec.current.t < 900) { lastRec.current.t = now; return }
    lastRec.current = { key, t: now }
    undoStack.current.push(snapshot(other))
    if (undoStack.current.length > 100) undoStack.current.shift()
    redoStack.current = []
    setHistTick((n) => n + 1)
  }
  const restoreSnapshot = (s) => {
    setEqFilters(s.filters)
    setEqPreamp(s.preamp)
    setEqForCurve(s.target)
    setPreampOverride(s.override)
    setCurves((cs) => cs.map((c) => {
      if (c.name === s.target) return { ...c, eqFilters: s.filters, preamp: s.preamp }
      if (s.other && c.name === s.other.name) return { ...c, eqFilters: s.other.eqFilters, preamp: s.other.preamp }
      return c
    }))
  }
  const undo = () => {
    const s = undoStack.current.pop()
    if (!s) return
    redoStack.current.push(snapshot(s.other?.name || s.target))
    lastRec.current = { key: null, t: 0 }
    restoreSnapshot(s)
    setHistTick((n) => n + 1)
    setStatus('Undid EQ change')
  }
  const redo = () => {
    const s = redoStack.current.pop()
    if (!s) return
    undoStack.current.push(snapshot(s.other?.name || s.target))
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

  // opts.absolutePreamp: gunakan `preamp` yang diberi TEPAT (profil/preset/peranti) dan buang override manual —
  // kalau tidak, override lama menimpa pre-amp profil dan EQ boleh clip.
  const onFiltersChange = (filters, preamp, targetName, historyKey, opts) => {
    recordHistory(historyKey || null, targetName)
    if (opts && opts.absolutePreamp) setPreampOverride(null)
    else preamp = preampOverride !== null ? preampOverride : preamp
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
    } else if (target !== eqForCurve) {
      setEqForCurve(target) // profil untuk lengkung lain: tanpa ini suntingan seterusnya menulis ke lengkung lama
      eqAutoPicked.current = true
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

  // curve untuk PAPARAN: nama disembunyikan semasa blind test IEM (nama sebenar kekal di `curves` untuk logik)
  const viewCurves = useMemo(
    () => (maskNames ? curves.map((c) => (maskNames[c.name] ? { ...c, name: maskNames[c.name] } : c)) : curves),
    [curves, maskNames]
  )
  // attach eq db function to curve for graph preview
  const graphCurves = useMemo(() => viewCurves.map((c) => (
    c.eqFilters && c.eqFilters.length ? { ...c, _eqDbAt: (f) => filterChainDb(c.eqFilters, f, 48000, sideOf(c)) } : c
  )), [viewCurves])

  const target = useMemo(() => {
    if (!selectedTarget) return null
    if (selectedTarget.startsWith('custom:')) return lib.customTargets[selectedTarget.slice(7)] || null
    return targets[selectedTarget] || null
  }, [selectedTarget, targets, lib.customTargets])

  // sasaran selepas laras (tilt/bass/treble) — dipakai oleh "Rank vs target" supaya laras citarasa turut dikira
  const rankTarget = useMemo(
    () => (target && target.points ? { ...target, points: adjustPoints(target.points, targetAdj) } : target),
    [target, targetAdj]
  )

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
    setCurves((cs) => {
      const next = [...cs]
      for (const p of valid) {
        if (next.length >= 10) break
        const base = p.name && p.name !== 'Imported' ? p.name : label // 'Imported' = nama generik parser → guna nama fail
        let name = base
        for (let k = 2; next.some((c) => c.name === name); k++) name = `${base} (${k})`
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
  const saveSim = async () => {
    const sim = curves.find((c) => c.rig === 'sim')
    if (!sim) { setStatus('No sim curve on graph — simulate a crossover first'); return }
    const name = await askPrompt(`Name for this sim curve:`, sim.name.replace(/^XO: /, ''))
    if (!name) return
    lib.putSim({ name, points: sim.points, source: sim.source, savedAt: new Date().toISOString() })
    // rename curve on graph supaya senang rujuk
    setCurves((cs) => cs.map((c) => ((c.id || c.name) === (sim.id || sim.name) ? { ...c, name, savedSim: true } : c)))
    if (eqForCurve === sim.name) setEqForCurve(name)
    for (const h of [...undoStack.current, ...redoStack.current]) {
      if (h.target === sim.name) h.target = name
      if (h.other?.name === sim.name) h.other = { ...h.other, name }
    }
    setStatus(`Sim "${name}" saved`)
  }
  const loadSim = (s) => addModel({ ...s, rig: 'sim', source: 'saved sim', points: s.points })
  const onCrossoverResult = (r) => {
    if (curves.length >= 10) { setStatus('Max 10 curves — remove one first'); return }
    if (curves.some((c) => c.name === r.name)) { setStatus('That sim already on graph'); return }
    setCurves((cs) => [...cs, { ...r, id: uid(), rig: 'sim', source: 'crossover sim', channels: {}, channelMode: 'avg', color: nextColor(cs), hidden: false, pinned: false, dash: 'dashed', weight: 2.2 }])
    setStatus(`Crossover curve added: ${r.name}`)
  }

  // ── workspaces ──
  const saveWorkspace = async () => {
    const name = await askPrompt('Workspace name:', 'e.g. Wan\'er daily setup')
    if (!name) return
    lib.putWorkspace(name, {
      curves, eqFilters, eqPreamp, eqForCurve, selectedTarget, smoothing, normalize, normFreq, normDb,
      xDomain, yDomain, targetAdj, showLabels, inspector, showBands, showBounds, unitVariance, diffOn, theme, accent,
      savedAt: new Date().toISOString()
    })
    setStatus(`Workspace "${name}" saved`)
  }

  const loadWorkspace = (name) => {
    const ws = lib.workspaces[name]
    if (!ws) return
    setCurves(cleanCurves(ws.curves))
    setPreampOverride(null)
    setEqFilters(sanitizeFilters(ws.eqFilters))
    setEqPreamp(+ws.eqPreamp || 0)
    setEqForCurve(ws.eqForCurve || '')
    const view = cleanView(ws)
    setSelectedTarget(view.selectedTarget || '')
    setSmoothing(view.smoothing ?? 0.15)
    setNormalize(!!ws.normalize)
    setNormFreq(view.normFreq || 1000)
    setNormDb(view.normDb || 0)
    if (view.xDomain) setXDomain(view.xDomain)
    if (view.yDomain) setYDomain(view.yDomain)
    if (view.targetAdj) setTargetAdj(view.targetAdj)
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
        const added = addImportedCurves(res.curves.map((c) => ({ name: c.name, points: mergeChannels(c.channels).points })), res.site)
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
      const pts = adjustPoints(target.points, targetAdj)
      const off = normalize ? (normDb || 0) - interpolate(pts, normFreq) : 0
      base = pts.map(([f, v]) => [f, v + off])
    }
    const pts = TARGET_CTRL_FREQS.map((f) => [f, base ? Math.round(interpolate(base, f) * 10) / 10 : 0])
    setTargetEdit({ name: target ? `${target.name} (edited)` : 'My target', pts, origin: pts.map((p) => [...p]) })
    setStatus('Drag the squares on the graph (or focus one and use ↑ ↓). Save when you are happy.')
  }
  const editTargetPoint = (i, dbv) => setTargetEdit((te) => (te ? { ...te, pts: te.pts.map((p, j) => (j === i ? [p[0], dbv] : p)) } : te))
  const saveTargetEdit = () => {
    const name = (targetEdit?.name || '').trim()
    if (!name) { setStatus('Give the target a name first'); return }
    const points = smoothPoints(denseFromControlPoints(targetEdit.pts), 0.12)
    lib.putCustomTarget(name, { name, points, rig: 'custom', source: 'editor' })
    setSelectedTarget(`custom:${name}`)
    setTargetEdit(null)
    setStatus(`Target "${name}" saved and selected`)
  }

  // ── Sandaran / pulih pustaka (semua data setempat kecuali sesi graf) ──
  const exportLibrary = async () => {
    if (!window.api) return
    const data = {}
    for (const k of LIBRARY_KEYS) { const v = localStorage.getItem(k); if (v !== null) data[k] = v }
    const text = JSON.stringify({ app: 'iemunity', format: 1, exportedAt: new Date().toISOString(), data }, null, 2)
    const ok = await window.api.saveText(`iemunity-backup-${new Date().toISOString().slice(0, 10)}.json`, text)
    if (ok) setStatus(`Backup saved (${Object.keys(data).length} items: favorites, collection, presets, profiles, targets, workspaces…)`)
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
      for (const k of keys) { if (!PLAIN_KEYS.includes(k)) JSON.parse(b.data[k]) }
      if (!window.confirm(`Replace your current favorites, collection, presets, profiles, targets and workspaces with the backup from ${(b.exportedAt || '').slice(0, 10) || 'an unknown date'}? The app will reload.`)) return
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
    svgToPngDataUrl(svg, theme).then((dataUrl) => {
      const a = document.createElement('a')
      a.download = 'graph.png'
      a.href = dataUrl
      a.click()
      setStatus('PNG exported')
    }).catch((e) => setStatus(`PNG export failed: ${e.message}`))
  }

  // ── Kad EQ untuk dikongsi ──
  const makeEqCard = async (how) => {
    const svg = document.querySelector('.graph-svg')
    const curve = viewCurves.find((c) => c.name === (maskNames?.[eqCurve?.name] || eqCurve?.name))
    const model = cardModel({
      curveName: curve?.name, filters: eqFilters, preamp: eqPreamp, targetName: target ? selectedTarget.replace(/^custom:/, '') : '',
      side: curve ? sideOf(curve) : undefined, curvePoints: curve?.points, targetPoints: target?.points ? adjustPoints(target.points, targetAdj) : null,
      rig: curve?.rig, targetKey: selectedTarget, baseTargetPoints: target?.points
    })
    if (!svg || !curve || !model) { setStatus('Add a curve and at least one EQ filter before making an EQ card'); return }
    try {
      const canvas = await drawEqCard(model, svg, theme)
      if (how === 'copy') {
        const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png'))
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        setStatus('EQ card copied — paste it into Discord, Reddit or a chat')
      } else {
        const a = document.createElement('a')
        a.download = cardFileName(model.title)
        a.href = canvas.toDataURL('image/png')
        a.click()
        setStatus('EQ card saved')
      }
    } catch (e) {
      setStatus(`EQ card failed: ${e.message}`)
    }
  }

  const shareState = async () => {
    const state = {
      curves: curves.map((c) => ({ name: c.dbName || c.name, rig: c.rig, source: c.source, channelMode: c.channelMode, hidden: c.hidden, dash: c.dash, weight: c.weight })),
      selectedTarget, smoothing, normalize, normFreq, normDb, xDomain, yDomain, targetAdj
    }
    if (window.api) {
      const ok = await window.api.saveText('graph-share.json', JSON.stringify(state, null, 2))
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
      const view = cleanView(p)
      setSmoothing(view.smoothing ?? 0.15)
      setNormalize(!!p.normalize)
      setNormFreq(view.normFreq || 1000)
      setNormDb(view.normDb || 0)
      if (view.xDomain) setXDomain(view.xDomain)
      if (view.yDomain) setYDomain(view.yDomain)
      if (view.targetAdj) setTargetAdj(view.targetAdj)
      if (view.selectedTarget) setSelectedTarget(view.selectedTarget)
      for (const sc of p.curves || []) {
        if (sc.rig === 'custom' || sc.rig === 'sim') continue // tiada measurement dalam DB untuk fetch
        await addModel({ name: sc.name, rig: sc.rig, source: sc.source }) // source: tanpanya model AutoEq/squig yang salah boleh dipadan
      }
      // apply per-curve props (hanya gaya — channelMode tak boleh dipaksa tanpa tukar points)
      setCurves((cs) => cs.map((c) => {
        const sc = (p.curves || []).find((x) => sameCurve([c], x))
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

  // ═════════ Profil auto-switch, sinkron peranti, tray ═════════
  const dev = useDeviceContext()
  const deviceModel = deviceConstraints?.model || ''
  const currentEq = useMemo(() => ({ filters: eqFilters, preamp: eqPreamp }), [eqFilters, eqPreamp])

  const applyApoText = async (filters, preamp) => {
    try {
      await window.api.apoApply(eqToEqualizerApo(filters, preamp))
      return null
    } catch (e) {
      return e.message
    }
  }
  // Tolak ke dongle SELEPAS render yang membawa EQ baharu (push() di DevicePanel membaca prop `filters` terkini).
  const pendingPush = useRef(null)
  const [pushTick, setPushTick] = useState(0)
  const requestPush = (opts) => { pendingPush.current = opts; setPushTick((n) => n + 1) }
  useEffect(() => {
    if (!pendingPush.current) return
    const opts = pendingPush.current
    pendingPush.current = null
    devicePushRef.current?.(opts)
  }, [pushTick])

  const applyProfile = async (p, ctx) => {
    const tgt = p.curveName && curvesRef.current.some((c) => c.name === p.curveName) ? p.curveName : undefined
    onFiltersChange(p.filters.map((f) => ({ ...f })), p.preamp, tgt, null, { absolutePreamp: true })
    setActiveProfileId(p.id)
    const via = ctx && ctx.matchedBy ? ` — device “${ctx.matchedBy}”` : ''
    let msg
    if (p.applyApo && window.api?.apoApply) {
      const err = await applyApoText(p.filters, p.preamp)
      msg = err ? `Profile “${p.name}” loaded${via}, but Equalizer APO failed: ${err}` : `Profile “${p.name}” loaded${via} and applied to Equalizer APO`
    } else {
      msg = `Profile “${p.name}” loaded${via}`
    }
    if (p.pushToDevice) {
      if (deviceConnected) {
        // automatik = tiada dialog; langkau jika dongle sudah ada EQ ini; sandaran dibuat dahulu (hasil dilapor melalui onNotify)
        requestPush({ automatic: true, skipIfSame: true })
        msg += ' — checking the dongle…'
      } else {
        msg += ' (dongle not connected, so it was not pushed)'
      }
    }
    setStatus(msg)
  }

  // ── Sandaran / pulihan EQ dongle ──
  const backupDeviceToFile = async () => {
    const got = await devicePullRef.current?.()
    if (!got) { setStatus('Could not read the dongle’s EQ (it may be empty, or this dongle cannot be read back)'); return }
    const b = makeBackup({ model: deviceModel, productName: deviceConstraints?.productName, vendorId: deviceConstraints?.vendorId, productId: deviceConstraints?.productId, filters: got, preamp: calcPreamp(got), reason: 'manual' })
    const ok = await window.api.saveText(backupFileName(deviceModel), JSON.stringify(b, null, 2))
    if (ok) setStatus(`Dongle EQ saved to file (${got.length} filters)`)
  }
  const restoreFromText = (text) => {
    let r
    try { r = parseBackup(text) } catch (e) { setStatus(`Restore failed: ${e.message}`); return }
    const load = () => onFiltersChange(r.filters.map((f) => ({ ...f })), r.preamp, undefined, null, { absolutePreamp: true })
    if (!deviceConnected) {
      load()
      setStatus(`Backup loaded into the editor (${r.filters.length} filters) — connect the dongle, then Push to write it`)
      return
    }
    const other = r.model && deviceModel && r.model !== deviceModel
    if (!window.confirm(`Write ${r.filters.length} filters${r.savedAt ? ` (saved ${new Date(r.savedAt).toLocaleString()})` : ''} to the connected dongle (${deviceModel})?\n\nThis overwrites the EQ currently stored on it${autoBackup ? ' (it is backed up first)' : ''}.${other ? `\n\nWARNING: this backup was made on a different model (${r.model}).` : ''}`)) return
    load()
    requestPush({ restore: true })
  }
  const restoreFromFile = async () => {
    try {
      const raw = await window.api.loadPreset()
      if (raw) restoreFromText(raw)
    } catch (e) { setStatus(`Restore failed: ${e.message}`) }
  }
  const restoreEntry = async (b) => {
    try { restoreFromText(await window.api.deviceBackupRead(b.file)) } catch (e) { setStatus(`Restore failed: ${e.message}`) }
  }
  const saveProfile = (name, match) => {
    const n = lib.addProfile({ name, match, filters: eqFilters, preamp: eqPreamp, curveName: eqForCurve, applyApo: false })
    if (n) { setActiveProfileId(n.id); setStatus(`Profile “${name}” saved${match ? ` — matches “${match}”` : ''}`) }
  }
  useAutoProfiles({
    profiles: lib.profiles,
    enabled: lib.autoSwitch,
    output: dev.output,
    devices: [...dev.hid, deviceModel, deviceConstraints?.productName].filter(Boolean),
    onMatch: (p, ctx) => applyProfile(p, ctx)
  })

  const toggleSystemEq = async () => {
    if (!window.api?.apoDetect) return
    try {
      const info = await window.api.apoDetect()
      if (!info.found) { setStatus(info.reason || 'Equalizer APO was not found'); return }
      if (info.active) {
        await window.api.apoDisable()
        setStatus('System EQ off (Equalizer APO)')
      } else if (!eqFilters.some((f) => f.enabled !== false)) {
        setStatus('Create some EQ filters first, then toggle the system EQ')
      } else {
        await window.api.apoApply(eqToEqualizerApo(eqFilters, eqPreamp))
        setStatus('System EQ on (Equalizer APO)')
      }
    } catch (e) {
      setStatus(`System EQ toggle failed: ${e.message}`)
    }
  }
  // tindakan dari tray / hotkey global (proses utama). ref supaya sentiasa guna closure terkini tanpa daftar semula pendengar.
  const trayRef = useRef(null)
  trayRef.current = (msg) => {
    if (!msg) return
    if (msg.action === 'toggle-eq') toggleSystemEq()
    else if (msg.action === 'profile') {
      const p = lib.profiles.find((x) => x.name === msg.name)
      if (p) applyProfile(p)
    } else if (msg.action === 'next-profile' || msg.action === 'prev-profile') {
      const p = cycleProfile(lib.profiles, activeProfileId, msg.action === 'next-profile' ? 1 : -1)
      if (p) applyProfile(p)
      else setStatus('No profiles saved yet — save one in Library → Profiles')
    }
  }
  useEffect(() => {
    if (!window.api?.onTrayAction) return undefined
    return window.api.onTrayAction((msg) => trayRef.current && trayRef.current(msg))
  }, [])
  useEffect(() => {
    const active = lib.profiles.find((p) => p.id === activeProfileId)
    window.api?.trayState?.({ profiles: lib.profiles.map((p) => p.name), active: active ? active.name : null })?.catch?.((e) => warn('tray-state', e))
  }, [lib.profiles, activeProfileId])

  const compareSources = useMemo(() => {
    const out = []
    for (const [cn, ps] of Object.entries(lib.eqPresets)) for (const p of ps) out.push({ id: `preset:${cn}:${p.name}`, label: `Preset — ${cn}: ${p.name}`, filters: p.filters, preamp: p.preamp || 0 })
    for (const p of lib.profiles) out.push({ id: `profile:${p.id}`, label: `Profile — ${p.name}`, filters: p.filters, preamp: p.preamp })
    if (deviceSnap) out.push({ id: 'device', label: `Device — last ${deviceSnap.kind}${deviceSnap.model ? ` (${deviceSnap.model})` : ''}`, filters: deviceSnap.filters, preamp: deviceSnap.preamp })
    return out
  }, [lib.eqPresets, lib.profiles, deviceSnap])

  const viewVisible = viewCurves.filter((c) => !c.hidden)
  // Rig berbeza pada graf yang sama → perbezaan 2–5k / 7–10k mungkin artifak rig
  const rigClass = (r) => (/4620|5128/i.test(r || '') ? '5128' : r === '711' || r === 'EARS + 711' ? '711' : null)
  const rigsOnGraph = new Set(viewVisible.filter((c) => c.rig !== 'custom' && c.rig !== 'sim').map((c) => rigClass(c.rig)).filter(Boolean))
  const mixedRigs = rigsOnGraph.has('5128') && rigsOnGraph.has('711')

  // nilai terkini untuk listener keyboard (didaftar sekali, lihat useShortcuts)
  kb.current = { exportPng, curves, xDomain, setCurveField, undo, redo }

  const libraryCtx = {
    t, lang, setLang, theme, setTheme, accent, setAccent, url, setUrl, curves, eqForCurve, switchEqTarget,
    handleImportFile, handleImportUrl, shareState, loadShareState, shareLink, importShareLink, exportCsv,
    saveCurveAsTarget, customTargets: lib.customTargets, deleteCustomTarget: lib.deleteCustomTarget,
    targetEdit, setTargetEdit, startTargetEdit, saveTargetEdit,
    rigComp: lib.rigComp, setRigComp: lib.setRigComp,
    collection: lib.collection, addModel, toggleCollection: lib.toggleCollection, updateCollectionItem: lib.updateCollectionItem,
    workspaces: lib.workspaces, saveWorkspace, loadWorkspace, deleteWorkspace: lib.deleteWorkspace,
    profilesProps: {
      profiles: lib.profiles, activeId: activeProfileId, autoSwitch: lib.autoSwitch, onAutoSwitch: lib.setAutoSwitch,
      ctx: dev, deviceModel, hasEq: eqFilters.length > 0, onSave: saveProfile, onApply: (p) => applyProfile(p),
      onDelete: lib.deleteProfile, onUpdate: lib.updateProfile
    },
    makeReport, exportLibrary, importLibrary, updater, db,
    favorites: lib.favorites, recents: lib.recents, isFav: lib.isFav, toggleFav: lib.toggleFav,
    eqPresets: lib.eqPresets, saveEqPreset, loadEqPreset, deleteEqPreset: lib.deleteEqPreset
  }
  const toolsCtx = {
    t, eqFilters, eqPreamp, onFiltersChange, compareSources, currentEq, eqCurve, curves, models, addModel,
    rankTarget, baseTargetPoints: target?.points, selectedTarget, collection: lib.collection, favorites: lib.favorites, blind, setBlind, setActiveTab, setMaskNames,
    onCrossoverResult, saveSim, savedSims: lib.savedSims, loadSim, deleteSim: lib.deleteSim,
    hearingProfile: lib.hearingProfile,
    onHearingSave: (p) => { lib.setHearingProfile(p); setStatus('Hearing profile saved') },
    hearingEars: lib.hearingEars, setHearingEars: lib.setHearingEars,
    onHearingBalance: (next) => {
      const all = replaceTagged(eqFilters, 'hearing', next)
      onFiltersChange(all, calcPreamp(all))
      setStatus(next.length ? `Added ${next.length} hearing balance filters` : 'Hearing balance filters removed')
    }
  }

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
        <div role="tabpanel" id="panel-db" aria-labelledby="tab-db" className={activeTab === 'db' ? 'tabpanel' : 'tabpanel hidden'}><DbBrowser models={models} onAdd={addModel} isFav={lib.isFav} toggleFav={lib.toggleFav} loading={dbLoading} /></div>
        <div role="tabpanel" id="panel-eq" aria-labelledby="tab-eq" className={activeTab === 'eq' ? 'tabpanel' : 'tabpanel hidden'}>
          <EqPanel
            selectedCurve={eqCurve}
            onSelectCurve={(name) => switchEqTarget(name)}
            onFiltersChange={onFiltersChange}
            targetPoints={targets}
            curves={curves}
            deviceConstraints={deviceConstraints}
            customTargets={lib.customTargets}
            hearingProfile={lib.hearingProfile}
            appFilters={eqFilters}
            appPreamp={eqPreamp}
            onUndo={undo}
            onRedo={redo}
            canUndo={undoStack.current.length > 0}
            canRedo={redoStack.current.length > 0}
            preampOverride={preampOverride}
            onPreampOverride={setPreampManual}
            blind={blind}
            rigCompTable={lib.rigComp}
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
            onConstraintsChange={(c) => { setDeviceConstraints(c); setDeviceConnected(!!c); if (!c) setDeviceSnap(null) }}
            onRegisterPush={(fn) => { devicePushRef.current = fn }}
            onRegisterPull={(fn) => { devicePullRef.current = fn }}
            onNotify={setStatus}
            onBackupSaved={() => setBackupTick((n) => n + 1)}
            autoBackup={autoBackup}
            onPushed={(p) => setDeviceSnap({ kind: 'pushed', model: p.model, filters: p.filters, preamp: p.preamp, at: Date.now() })}
            onFiltersFromDevice={(f) => {
              const pa = calcPreamp(f)
              setDeviceSnap({ kind: 'pulled', model: deviceModel, filters: f, preamp: pa, at: Date.now() })
              // onFiltersChange sendiri melekatkan pada curve visible pertama kalau tiada target dipilih
              if (eqForCurve || curves.some((c) => !c.hidden)) onFiltersChange(f, pa, undefined, null, { absolutePreamp: true })
              else setStatus('Add a curve to the graph first, then pull — the EQ is shown on a curve')
            }}
          />
          {deviceConnected && (
            <Card title="Dongle sync">
              <DeviceSync
                snapshot={deviceSnap}
                current={currentEq}
                maxFilters={deviceConstraints?.maxFilters}
                onLoadSnapshot={() => deviceSnap && onFiltersChange(deviceSnap.filters, deviceSnap.preamp, undefined, null, { absolutePreamp: true })}
                onSaveProfile={() => {
                  if (!deviceSnap) return
                  const n = lib.addProfile({ name: `${deviceSnap.model || 'Device'} (from device)`, match: deviceSnap.model || '', filters: deviceSnap.filters, preamp: deviceSnap.preamp })
                  if (n) setStatus(`Profile “${n.name}” saved — edit its match text in Library → Profiles`)
                }}
              />
            </Card>
          )}
          <DeviceBackups
            canRead={deviceConnected && !!(HANDLER_CAPS[deviceConstraints?.handler] || {}).pull && !deviceConstraints?.serial}
            autoBackup={autoBackup}
            onAutoBackup={setAutoBackup}
            tick={backupTick}
            onBackupToFile={backupDeviceToFile}
            onRestoreFromFile={restoreFromFile}
            onRestoreEntry={restoreEntry}
          />
          <DeviceCapabilities />
        </div>
        <div role="tabpanel" id="panel-tools" aria-labelledby="tab-tools" className={activeTab === 'tools' ? 'tabpanel' : 'tabpanel hidden'}>
          <ToolsTab c={toolsCtx} />
        </div>
        <div role="tabpanel" id="panel-extra" aria-labelledby="tab-extra" className={activeTab === 'extra' ? 'tabpanel' : 'tabpanel hidden'}>
          <LibraryTab c={libraryCtx} />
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
        <Toolbar
          t={t} targets={targets} customTargets={lib.customTargets} selectedTarget={selectedTarget} setSelectedTarget={setSelectedTarget}
          target={target} targetAdj={targetAdj} setTargetAdj={setTargetAdj}
          smoothing={smoothing} setSmoothing={setSmoothing} normalize={normalize} setNormalize={setNormalize}
          normFreq={normFreq} setNormFreq={setNormFreq} normDb={normDb} setNormDb={setNormDb}
          showLabels={showLabels} setShowLabels={setShowLabels} inspector={inspector} setInspector={setInspector}
          showBands={showBands} setShowBands={setShowBands} showBounds={showBounds} setShowBounds={setShowBounds}
          unitVariance={unitVariance} setUnitVariance={setUnitVariance} diffOn={diffOn} setDiffOn={setDiffOn}
          xDomain={xDomain} setXDomain={setXDomain} yDomain={yDomain} setYDomain={setYDomain} cycleYScale={cycleYScale}
          recolor={recolor} exportPng={exportPng} makeEqCard={makeEqCard} setShowHelp={setShowHelp} sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => { autoCollapsed.current = false; setSidebarCollapsed(!sidebarCollapsed) }}
        />

        {!guideClosed && (
          <GettingStarted curves={curves} filters={eqFilters} onClose={() => setGuideClosed(true)} onGo={(id) => { setSidebarCollapsed(false); setActiveTab(id) }} />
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
            A−B diff: {viewVisible[0]?.name} − {viewVisible[1]?.name} (yellow dashed line)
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
          <Card title="Band levels"><CompareTable curves={viewVisible} /></Card>
        )}

        <p className="status">{status}</p>
        <p className="hint">Scroll = zoom · Drag = pan · {models.length} models in database{eqFilters.length > 0 ? ' · EQ nodes ● draggable (freq/gain), double-click remove' : ''}</p>

        <Card title="Curves">
        <CurveTable
          t={t}
          curves={curves}
          maskNames={maskNames}
          eqForCurve={eqForCurve}
          setCurveField={setCurveField}
          changeChannel={changeChannel}
          togglePin={togglePin}
          switchEqTarget={switchEqTarget}
          setActiveTab={setActiveTab}
          removeCurve={removeCurve}
        />
        </Card>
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
