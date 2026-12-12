import { useState, useEffect, useCallback } from 'react'
import { warn } from '../log'

// Indeks pangkalan data model + sasaran + maklumat cache; Refresh & Clear cache.
export function useDatabase(setStatus) {
  const [models, setModels] = useState([])
  const [targets, setTargets] = useState({})
  const [dbLoading, setDbLoading] = useState(!!window.api)
  const [refreshing, setRefreshing] = useState(false)
  const [cacheInfo, setCacheInfo] = useState(null)

  useEffect(() => {
    if (!window.api) return
    window.api.dbIndex()
      .then(async (m) => {
        setModels(m)
        // beritahu jika sebahagian sumber tak dapat dicapai (dulu senyap — pangkalan data nampak "kecil" tanpa sebab)
        try {
          const st = await window.api.dbStatus?.()
          if (st && st.failed && st.failed.length) {
            setStatus(`Some sources could not be reached (${st.failed.join('; ')}). Showing cached/bundled data (${m.length.toLocaleString()} models) — connect to the internet, then Library → Refresh database.`)
          }
        } catch (e) {
          warn('db-status', e)
        }
      })
      .catch((e) => setStatus(`DB index failed: ${e.message}`))
      .finally(() => setDbLoading(false))
    window.api.dbTargets().then((t) => setTargets(t)).catch((e) => setStatus(`Targets failed: ${e.message}`))
    window.api.dbCacheInfo?.().then(setCacheInfo).catch((e) => warn('db-cache-info', e))
  }, [setStatus])

  const refreshDatabase = useCallback(async () => {
    if (!window.api) return
    setRefreshing(true)
    setStatus('Refreshing database… (internet required)')
    try {
      const r = await window.api.dbRefresh()
      const m = await window.api.dbIndex()
      setModels(m)
      setCacheInfo(await window.api.dbCacheInfo())
      // jujur kalau sesetengah sumber gagal (offline) — cache lama dikekalkan, bukan dikosongkan
      if (r?.failed?.length) {
        const hint = r.failed.length >= 3 ? ' Most sources failed — check your internet connection, VPN/proxy, or whether a firewall/antivirus is blocking IEMunity.' : ''
        setStatus(`Refresh finished with problems: ${r.failed.join('; ')}. Kept cached data (${m.length.toLocaleString()} models).${hint}`)
      } else {
        setStatus(`Database refreshed: ${m.length} models`)
      }
    } catch (e) {
      setStatus(`Refresh failed: ${e.message}`)
    }
    setRefreshing(false)
  }, [setStatus])

  // Muat semula indeks sahaja (cth. selepas laman squig.link tambahan ditambah/dibuang) — tanpa muat turun semula semuanya
  const reloadIndex = useCallback(async () => {
    if (!window.api) return
    try { setModels(await window.api.dbIndex()) } catch (e) { setStatus(`Index failed: ${e.message}`) }
  }, [setStatus])

  const clearMeasurementCache = useCallback(async () => {
    if (!window.api) return
    try {
      const { removed } = await window.api.dbClearMeasurementCache()
      setCacheInfo(await window.api.dbCacheInfo())
      setStatus(`Cleared ${removed} cached measurements`)
    } catch (e) {
      setStatus(`Clear failed: ${e.message}`)
    }
  }, [setStatus])

  return { models, targets, dbLoading, refreshing, cacheInfo, refreshDatabase, reloadIndex, clearMeasurementCache }
}
