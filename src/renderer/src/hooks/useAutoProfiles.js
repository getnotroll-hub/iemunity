import { useState, useEffect, useCallback, useRef } from 'react'
import { matchProfile, matchedBy, cleanOutputLabel } from '../profiles'
import { warn } from '../log'

// Maklumat peranti semasa: output audio lalai (label dari enumerateDevices) + peranti HID yang telah diberi kebenaran.
// Label output hanya ada bila Chromium membenarkan (proses utama menjawab 'media' = benar); kalau kosong, UI memberitahu pengguna.
export function useDeviceContext() {
  const [info, setInfo] = useState({ output: '', hid: [], labelsAvailable: true })
  const read = useCallback(async () => {
    let output = ''
    let labelsAvailable = true
    try {
      const devs = (await navigator.mediaDevices?.enumerateDevices?.()) || []
      const outs = devs.filter((d) => d.kind === 'audiooutput')
      const def = outs.find((d) => d.deviceId === 'default') || outs[0]
      output = def ? def.label : ''
      labelsAvailable = !def || !!def.label
    } catch (e) {
      warn('enumerateDevices', e)
    }
    let hid = []
    try {
      if (navigator.hid) hid = (await navigator.hid.getDevices()).map((d) => d.productName).filter(Boolean)
    } catch (e) {
      warn('hid.getDevices', e)
    }
    setInfo((prev) => (prev.output === output && prev.labelsAvailable === labelsAvailable && prev.hid.join('|') === hid.join('|') ? prev : { output, hid, labelsAvailable }))
  }, [])

  useEffect(() => {
    read()
    const md = navigator.mediaDevices
    md?.addEventListener?.('devicechange', read)
    navigator.hid?.addEventListener?.('connect', read)
    navigator.hid?.addEventListener?.('disconnect', read)
    window.addEventListener('focus', read)
    return () => {
      md?.removeEventListener?.('devicechange', read)
      navigator.hid?.removeEventListener?.('connect', read)
      navigator.hid?.removeEventListener?.('disconnect', read)
      window.removeEventListener('focus', read)
    }
  }, [read])

  return { ...info, refresh: read }
}

// Auto-switch: bila konteks peranti BERUBAH dan sepadan dengan satu profil, panggil onMatch(profil, ctx) sekali.
// Menyunting profil, atau memuatkan semula halaman dengan peranti yang sama, tidak mencetuskan semula (kunci konteks yang sama).
export function useAutoProfiles({ profiles, enabled, output, devices, onMatch }) {
  const lastKey = useRef(null)
  const onMatchRef = useRef(onMatch)
  onMatchRef.current = onMatch
  const devKey = devices.join('|')
  useEffect(() => {
    if (!enabled) { lastKey.current = null; return }
    const key = `${cleanOutputLabel(output)}||${devKey}`
    if (lastKey.current === key) return
    const first = lastKey.current === null
    lastKey.current = key
    // sesi baru dengan peranti sama seperti sebelumnya tetap dipadan sekali (supaya EQ betul bila app dibuka)
    const ctx = { output, devices: devKey ? devKey.split('|') : [] }
    const p = matchProfile(profiles, ctx)
    if (p) onMatchRef.current(p, { output: cleanOutputLabel(output), devices: ctx.devices, first, matchedBy: matchedBy(p, ctx) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, output, devKey, profiles])
}
