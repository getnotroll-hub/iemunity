import { useState, useEffect, useRef } from 'react'
import { loadStored, safeSetItem } from '../storage'

// useState yang dipulihkan dari localStorage dan disimpan semula bila nilai berubah.
// Penyimpanan berlaku dalam effect (bukan di dalam updater setState yang mesti pure — StrictMode memanggilnya dua kali).
// Render pertama TIDAK menulis: data rosak/jenis salah kekal tak disentuh sehingga pengguna sendiri mengubahnya.
export function usePersisted(key, fallback, normalize) {
  const [value, setValue] = useState(() => (normalize ? normalize(loadStored(key, fallback)) : loadStored(key, fallback)))
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    safeSetItem(key, JSON.stringify(value))
  }, [key, value])
  return [value, setValue]
}
