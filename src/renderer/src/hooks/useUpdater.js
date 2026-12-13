import { useState, useEffect, useCallback } from 'react'
import { warn } from '../log'

// Semakan/muat turun kemas kini. Build portable tak boleh auto-install: ia hanya menyemak versi dan membuka halaman muat turun.
export function useUpdater(setStatus) {
  const [updateInfo, setUpdateInfo] = useState(null)
  const [updateProgress, setUpdateProgress] = useState(null)
  const [checking, setChecking] = useState(false)
  const [downloaded, setDownloaded] = useState(false)
  const [appInfo, setAppInfo] = useState(null)

  useEffect(() => {
    if (!window.api?.onUpdateProgress) return undefined
    return window.api.onUpdateProgress((d) => setUpdateProgress(d))
  }, [])
  useEffect(() => {
    // Promise.resolve: kalau appInfo tiada (preload lama / ujian), `undefined.then` dulu melontar TypeError
    Promise.resolve(window.api?.appInfo?.()).then(setAppInfo).catch((e) => { warn('app-info', e); setAppInfo(null) })
  }, [])

  const checkUpdate = useCallback(async () => {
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
  }, [setStatus])

  const downloadUpdate = useCallback(async () => {
    if (!window.api?.updateDownload) return
    setStatus('Downloading update…')
    const r = await window.api.updateDownload()
    if (r.ok) { setDownloaded(true); setStatus('Update downloaded — restart to install') }
    else setStatus(`Download failed: ${r.reason}`)
    setUpdateProgress(null)
  }, [setStatus])

  const installUpdate = useCallback(() => { window.api?.updateInstall?.() }, [])
  const openReleases = useCallback(() => { window.api?.openReleases?.() }, [])

  return { updateInfo, updateProgress, checking, downloaded, appInfo, checkUpdate, downloadUpdate, installUpdate, openReleases }
}
