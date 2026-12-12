import { useState, useRef, useCallback, useEffect } from 'react'

// Mesej status (di bawah halaman) + toast sementara — status di bawah tak nampak bila pengguna klik dari bar sisi.
export function useStatus() {
  const [status, setStatusRaw] = useState('')
  const [toast, setToast] = useState(null)
  const timer = useRef(null)
  const setStatus = useCallback((msg) => {
    setStatusRaw(msg)
    clearTimeout(timer.current)
    if (!msg) { setToast(null); return }
    setToast({ msg, id: Date.now() })
    timer.current = setTimeout(() => setToast(null), 4500)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return { status, toast, setStatus }
}
