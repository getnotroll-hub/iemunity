import { useCallback } from 'react'
import { usePersisted } from './usePersisted'
import { normalizeProfiles, normalizeProfile } from '../profiles'

// source ikut dibanding — nama+rig sama boleh wujud dalam beberapa sumber (AutoEq/squig) dan bukan model yang sama
export const sameModel = (a, b) => a.name === b.name && a.rig === b.rig && (a.source || '') === (b.source || '')

// Semua data pustaka pengguna (disimpan dalam localStorage) + mutator ringkas. Updater setState semuanya pure;
// penyimpanan dibuat oleh usePersisted.
export function useLibrary() {
  const [favorites, setFavorites] = usePersisted('favs', [])
  const [recents, setRecents] = usePersisted('recents', [])
  const [eqPresets, setEqPresets] = usePersisted('eqPresets', {})
  const [customTargets, setCustomTargets] = usePersisted('customTargets', {})
  const [collection, setCollection] = usePersisted('collection', [])
  const [hearingProfile, setHearingProfile] = usePersisted('hearingProfile', null)
  const [hearingEars, setHearingEars] = usePersisted('hearingEars', {})
  const [savedSims, setSavedSims] = usePersisted('savedSims', [])
  const [workspaces, setWorkspaces] = usePersisted('workspaces', {})
  const [profiles, setProfiles] = usePersisted('profiles', [], normalizeProfiles)
  const [rigComp, setRigComp] = usePersisted('rigComp', null)
  const [autoSwitch, setAutoSwitch] = usePersisted('autoSwitch', false)

  const isFav = (m) => favorites.some((f) => sameModel(f, m))
  const toggleFav = (m) => setFavorites((fs) => (fs.some((f) => sameModel(f, m)) ? fs.filter((f) => !sameModel(f, m)) : [...fs, m]))
  const trackRecent = useCallback((m) => {
    // sim/custom curves tak masuk recents — bukan database model
    if (m.rig === 'sim' || m.rig === 'custom') return
    setRecents((rs) => [{ name: m.name, rig: m.rig, source: m.source, files: m.files }, ...rs.filter((r) => !sameModel(r, m))].slice(0, 10))
  }, [setRecents])

  const toggleCollection = (c) => setCollection((col) => (
    col.some((x) => x.name === (c.dbName || c.name))
      ? col.filter((x) => x.name !== (c.dbName || c.name))
      : [...col, { name: c.dbName || c.name, rig: c.rig, source: c.source, files: c.files, note: '', tags: [], rating: 0, price: null }]
  ))
  // patch: { note?, tags?, rating?, price? }
  const updateCollectionItem = (name, patch) => setCollection((col) => col.map((x) => (x.name === name ? { ...x, ...patch } : x)))

  const putCustomTarget = (name, obj) => setCustomTargets((ct) => ({ ...ct, [name]: obj }))
  const deleteCustomTarget = (name) => setCustomTargets((ct) => { const out = { ...ct }; delete out[name]; return out })

  const putEqPreset = (curveName, preset) => setEqPresets((ps) => {
    const list = ps[curveName] || []
    const next = list.some((p) => p.name === preset.name) ? list.map((p) => (p.name === preset.name ? preset : p)) : [...list, preset]
    return { ...ps, [curveName]: next }
  })
  const deleteEqPreset = (curveName, presetName) => setEqPresets((ps) => {
    const out = { ...ps, [curveName]: (ps[curveName] || []).filter((p) => p.name !== presetName) }
    if (!out[curveName].length) delete out[curveName]
    return out
  })

  const putSim = (entry) => setSavedSims((ss) => [...ss.filter((s) => s.name !== entry.name), entry])
  const deleteSim = (name) => setSavedSims((ss) => ss.filter((s) => s.name !== name))

  const putWorkspace = (name, ws) => setWorkspaces((w) => ({ ...w, [name]: ws }))
  const deleteWorkspace = (name) => setWorkspaces((w) => { const out = { ...w }; delete out[name]; return out })

  const addProfile = (p) => { const n = normalizeProfile(p); if (n) setProfiles((ps) => [...ps, n]); return n }
  const updateProfile = (id, patch) => setProfiles((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  const deleteProfile = (id) => setProfiles((ps) => ps.filter((p) => p.id !== id))

  return {
    favorites, recents, eqPresets, customTargets, collection, hearingProfile, hearingEars, savedSims, workspaces, profiles, rigComp, autoSwitch,
    setHearingProfile, setHearingEars, setRigComp, setAutoSwitch,
    isFav, toggleFav, trackRecent, toggleCollection, updateCollectionItem,
    putCustomTarget, deleteCustomTarget, putEqPreset, deleteEqPreset, putSim, deleteSim, putWorkspace, deleteWorkspace,
    addProfile, updateProfile, deleteProfile
  }
}
