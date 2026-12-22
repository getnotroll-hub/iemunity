import React, { useState, useCallback, useRef, useEffect } from 'react'
import { HID_DEVICE_CONFIG, SERIAL_DEVICE_CONFIG, matchHidDevice, resolveConstraints } from './deviceConfig'
import { warn, getLog } from './log'
import { buildDeviceReport, ISSUES_URL } from './deviceReport'
import Card from './components/Card'
import { calcPreamp, hasChannelFilters } from './dsp'
import { HANDLER_CAPS, canVerifyPush, balanceLabel, sendsPreamp, canOfferPreamp, pregainToSend } from './deviceStatus'
import { usePersisted } from './hooks/usePersisted'
import { makeBackup } from './deviceBackup'
import {
  FIIO, fiioParseGain, NUM_TO_TYPE, WP, WP_NUM_TYPE, KTM, MD,
  fiioGlobalGainPacket, fiioCountPacket, fiioFilterPacket, fiioSavePacket,
  walkplayFilterPacket, walkplayGainPacket, WALKPLAY_COMMIT, NEUTRAL_FILTER, verifyReadback,
  KTM_CLEAR_PACKET, KTM_COMMIT_PACKET, ktmBandPackets, ktmPregainPacket,
  moondropFilterPacket, moondropCoeffPacket, moondropPregainPacket, MOONDROP_SAVE_PACKET,
  fosiFilterPacket, fosiSelectPacket, fosiApplyPacket, fosiCommitPacket, jdsCommand, moondropParseSlot
} from './devicePackets'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── WalkPlay device extras: DAC filter, gain mode, work mode, mic gain, balance ──

// Pembina paket protokol (FiiO, WalkPlay, KT Micro, Moondrop, Fosi, JDS) ada dalam devicePackets.js — fungsi tulen yang diuji
// byte-demi-byte (test/packets.test.js). Komponen ini hanya mengurus sambungan, urutan hantaran dan status.

// ── Device info dashboard: firmware, battery, active filter, gain mode ──
function DeviceInfoPanel({ device, handler, model }) {
  const [info, setInfo] = useState({})
  const [loading, setLoading] = useState(false)

  const read = async (cmd, parseFn) => {
    if (!device) return null
    return new Promise((resolve) => {
      let done = false
      const timer = setTimeout(() => { if (!done) { done = true; try { device.removeEventListener('inputreport', h) } catch (_) {}; resolve(null) } }, 1200)
      const h = (event) => {
        if (done) return
        const d = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
        if (d[0] !== WP.READ || d[1] !== cmd) return
        done = true
        clearTimeout(timer)
        try { device.removeEventListener('inputreport', h) } catch (_) {}
        resolve(parseFn(d))
      }
      device.addEventListener('inputreport', h)
      device.sendReport(WP.REPORT_ID, new Uint8Array([WP.READ, cmd, 0x00])).catch(() => { if (!done) { done = true; clearTimeout(timer); resolve(null) } })
    })
  }

  const load = async () => {
    if (!device) return
    setLoading(true)
    const out = {}
    // firmware version (WalkPlay)
    if (handler === 'walkplay') {
      const ver = await read(WP.CMD.VERSION, (d) => String.fromCharCode(d[3], d[4], d[5]))
      if (ver) out.firmware = ver
      // global gain
      const gg = await read(WP.CMD.GLOBAL_GAIN, (d) => new Int8Array([d[4]])[0])
      if (gg !== null) out.globalGain = gg
      // gain mode
      const gm = await read(WP.CMD.GAIN_MODE, (d) => d[3] === 1)
      if (gm !== null) out.gainMode = gm ? 'High' : 'Low'
      // DAC work mode
      const wm = await read(WP.CMD.DAC_WORK_MODE, (d) => d[3])
      if (wm !== null) out.workMode = wm === 0 ? 'Class AB' : 'Class H'
    }
    setInfo(out)
    setLoading(false)
  }

  return (
    <div className="extras">
      <button className="extras-toggle" onClick={load} disabled={loading}>
        📊 Device info {loading ? '…' : ''}
      </button>
      {Object.keys(info).length > 0 && (
        <div className="extras-panel" style={{ marginTop: 6 }}>
          {info.firmware && <div className="extras-row"><span className="extras-label">Firmware</span><span className="hint">{info.firmware}</span></div>}
          {info.gainMode && <div className="extras-row"><span className="extras-label">Gain mode</span><span className="hint">{info.gainMode}</span></div>}
          {info.workMode && <div className="extras-row"><span className="extras-label">Work mode</span><span className="hint">{info.workMode}</span></div>}
          {info.globalGain !== undefined && <div className="extras-row"><span className="extras-label">Global gain</span><span className="hint">{info.globalGain} dB</span></div>}
        </div>
      )}
    </div>
  )
}
const DAC_FILTER_NAMES = { 1: 'FAST-LL', 2: 'FAST-PC', 3: 'SLOW-LL', 4: 'SLOW-PC', 5: 'NON-OS' }
const DAC_FILTERS = ['FAST-LL', 'FAST-PC', 'SLOW-LL', 'SLOW-PC', 'NON-OS']
const DAC_FILTER_NUM = { 'FAST-LL': 1, 'FAST-PC': 2, 'SLOW-LL': 3, 'SLOW-PC': 4, 'NON-OS': 5 }

function WalkplayExtras({ device, onLog }) {
  const [open, setOpen] = useState(false)
  const [dacFilter, setDacFilter] = useState(null)
  const [gainMode, setGainMode] = useState(null)
  const [workMode, setWorkMode] = useState(null)
  const [micGain, setMicGain] = useState(null)
  const [balance, setBalance] = useState(null)

  const send = async (packet) => {
    try {
      await device.sendReport(WP.REPORT_ID, new Uint8Array(packet))
      return true
    } catch (e) {
      console.warn('HID send failed:', e.message)
      return false
    }
  }

  const read = async (cmd, parseFn) => {
    if (!device) return null
    return new Promise((resolve) => {
      let done = false
      const timer = setTimeout(() => {
        if (!done) { done = true; try { device.removeEventListener('inputreport', h) } catch (_) {} resolve(null) }
      }, 1200)
      const h = (event) => {
        if (done) return
        const d = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
        if (d[0] !== WP.READ || d[1] !== cmd) return
        done = true
        clearTimeout(timer)
        try { device.removeEventListener('inputreport', h) } catch (_) {}
        resolve(parseFn(d))
      }
      device.addEventListener('inputreport', h)
      send([WP.READ, cmd, 0x00]).catch(() => {
        if (!done) { done = true; clearTimeout(timer); resolve(null) }
      })
    })
  }

  // read current values when panel opens
  useEffect(() => {
    if (!open) return
    read(WP.CMD.DAC_FILTER, (d) => DAC_FILTER_NAMES[d[3]] || String(d[3])).then(setDacFilter)
    read(WP.CMD.GAIN_MODE, (d) => d[3] === 1).then(setGainMode)
    read(WP.CMD.DAC_WORK_MODE, (d) => d[3]).then(setWorkMode)
    read(WP.CMD.MIC_GAIN, (d) => {
      const raw = d[3] | (d[4] << 8)   // 16-bit value di bytes 3-4 (bukan 2-3)
      const signed = raw > 32767 ? raw - 65536 : raw
      return Math.round((signed * 15 / 32767) * 10) / 10
    }).then(setMicGain)
  }, [open])

  const apply = async (label, packet, val, setter) => {
    const ok = await send(packet)
    if (ok) {
      setter(val)
      onLog(`${label}: saved ✓`)
    } else {
      onLog(`${label}: failed to write — device disconnected?`)
    }
  }

  return (
    <div className="extras">
      <button className="extras-toggle" onClick={() => setOpen(!open)}>
        ⚙️ Device extras {open ? '▲' : '▼'}
      </button>
      {open && (
        <div className="extras-panel">
          {/* DAC Filter */}
          <div className="extras-row">
            <span className="extras-label">DAC Filter</span>
            <select value={dacFilter ?? ''} onChange={(e) => setDacFilter(e.target.value)} aria-label="DAC filter">
              {dacFilter === null && <option value="" disabled>Reading…</option>}
              {DAC_FILTERS.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
            {/* dacFilter null (bacaan device timeout) → DAC_FILTER_NUM[null] = undefined → menulis nilai 0 ke device. Sekat. */}
            <button disabled={!DAC_FILTER_NUM[dacFilter]} title={DAC_FILTER_NUM[dacFilter] ? '' : 'Pick a filter first'} onClick={() => apply('DAC filter', [WP.WRITE, WP.CMD.DAC_FILTER, 0x01, DAC_FILTER_NUM[dacFilter]], dacFilter, setDacFilter)}>Apply</button>
          </div>

          {/* Gain Mode */}
          <div className="extras-row">
            <span className="extras-label">Gain Mode</span>
            <label className="chk">
              <input type="checkbox" checked={gainMode === true} onChange={(e) => apply('Gain mode', [WP.WRITE, WP.CMD.GAIN_MODE, 0x01, e.target.checked ? 1 : 0], e.target.checked, setGainMode)} />
              High gain
            </label>
            {gainMode !== null && <span className="hint">{gainMode ? 'On' : 'Off'}</span>}
          </div>

          {/* DAC Work Mode */}
          <div className="extras-row">
            <span className="extras-label">DAC Work Mode</span>
            <select value={workMode ?? 0} onChange={(e) => apply('Work mode', [WP.WRITE, WP.CMD.DAC_WORK_MODE, 0x01, +e.target.value], +e.target.value, setWorkMode)}>
              <option value={0}>Class AB</option>
              <option value={1}>Class H</option>
            </select>
            {workMode !== null && <span className="hint">{workMode === 0 ? 'Class AB' : 'Class H'}</span>}
          </div>

          {/* Mic Gain */}
          <div className="extras-row">
            <span className="extras-label">Mic Gain</span>
            <input type="range" min="-15" max="15" step="1" value={micGain ?? 0} onChange={(e) => setMicGain(+e.target.value)} />
            <span className="hint">{micGain ?? 0}dB</span>
            <button onClick={() => {
              const v = Math.round((micGain ?? 0) * (32767 / 15))
              const enc = v < 0 ? v + 65536 : v
              apply('Mic gain', [WP.WRITE, WP.CMD.MIC_GAIN, 0x02, enc & 0xff, (enc >> 8) & 0xff], micGain, setMicGain)
            }}>Apply</button>
          </div>

          {/* Balance */}
          <div className="extras-row">
            <span className="extras-label">L/R Balance</span>
            <input type="range" min="-20" max="20" step="1" value={balance ?? 0} onChange={(e) => setBalance(+e.target.value)} />
            <span className="hint">{balanceLabel(balance)}</span>
            <button onClick={async () => {
              const v = balance ?? 0
              if (v > 0) {
                await apply('Balance L', [WP.WRITE, WP.CMD.DAC_BALANCE, 0x04, 0x01, 0x00, v & 0xff, 0x00], v, setBalance)
                await send([WP.WRITE, WP.CMD.DAC_BALANCE, 0x04, 0x00, 0x00, 0x00, 0x00])
              } else if (v < 0) {
                await send([WP.WRITE, WP.CMD.DAC_BALANCE, 0x04, 0x01, 0x00, 0x00, 0x00])
                await apply('Balance R', [WP.WRITE, WP.CMD.DAC_BALANCE, 0x04, 0x00, 0x00, (-v) & 0xff, 0x00], v, setBalance)
              } else {
                await send([WP.WRITE, WP.CMD.DAC_BALANCE, 0x04, 0x00, 0x01, 0x00, 0x00])
                await send([WP.WRITE, WP.CMD.DAC_BALANCE, 0x04, 0x00, 0x00, 0x00, 0x00])
                setBalance(0)
                onLog('Balance: centered ✓')
              }
            }}>Apply</button>
          </div>
          <p className="hint">DAC filter changes rolloff character (FAST-LL = cleanest, NON-OS = most analog-sounding). Work mode Class H = power saving.</p>
        </div>
      )}
    </div>
  )
}

export default function DevicePanel({ filters, preamp, onFiltersFromDevice, onConstraintsChange, onRegisterPush, onRegisterPull, onPushed, onNotify, onBackupSaved, autoBackup = true }) {
  const [connected, setConnected] = useState(null)
  const [status, setStatus] = useState('')
  const [slot, setSlot] = useState(-1)
  const [busy, setBusy] = useState(false)
  const devRef = useRef(null)
  // sejarah mesej untuk laporan dongle
  const history = useRef([])
  useEffect(() => { if (status) history.current = [...history.current, status].slice(-12) }, [status])
  const [reportMsg, setReportMsg] = useState('')
  const copyReport = async () => {
    const d = devRef.current
    if (!d) return
    try {
      const appInfo = await window.api?.appInfo?.()
      await navigator.clipboard.writeText(buildDeviceReport({
        appVersion: appInfo?.version, model: d.model, handler: d.handler, productName: d.rawDevice?.productName,
        vendorId: d.rawDevice?.vendorId, productId: d.rawDevice?.productId, constraints: d.constraints, slot,
        messages: history.current, log: getLog()
      }))
      setReportMsg('Report copied — paste it into a new GitHub issue')
    } catch (e) {
      setReportMsg(`Could not copy the report: ${e.message}`)
    }
  }
  const responseWaiter = useRef(null)
  // Pilihan eksperimen: tulis pre-amp ke dongle yang tidak diketahui mengurusnya sendiri (mati secara lalai).
  const [sendPre, setSendPre] = usePersisted('devicePregain', false)
  // pre-amp terakhir yang berjaya ditulis; tak boleh dibaca semula, jadi "dongle sudah ada EQ ini" bergantung padanya
  const lastPregainRef = useRef({ device: null, value: null })
  // Hasil Pull terakhir. `captureOnly` = baca tanpa mengubah penyunting (dipakai untuk sandaran sebelum Push).
  const lastPulledRef = useRef(null)
  const captureOnlyRef = useRef(false)
  const emitPulled = (f) => {
    lastPulledRef.current = f
    if (!captureOnlyRef.current) onFiltersFromDevice(f)
  }

  const wireListener = useCallback((event) => {
    const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
    if (responseWaiter.current) responseWaiter.current(data)
  }, [])

  const sendReport = async (device, reportId, packet) => {
    const data = new Uint8Array(packet)
    await device.sendReport(reportId, data)
  }

  const waitResponse = (device, matchFn, timeout = 3000) => {
    return new Promise((resolve) => {
      let done = false
      const timer = setTimeout(() => {
        if (!done) { done = true; responseWaiter.current = null; resolve(null) }
      }, timeout)
      responseWaiter.current = (data) => {
        if (matchFn(data)) {
          done = true
          clearTimeout(timer)
          responseWaiter.current = null
          resolve(data)
        }
      }
    })
  }

  const connectHid = async () => {
    try {
      if (!navigator.hid) {
        setStatus('WebHID not available in this build!')
        return
      }
      setStatus('Opening device picker…')
      const allVendorIds = HID_DEVICE_CONFIG.flatMap((v) => v.vendorIds || []).filter(Boolean)
      const filters = allVendorIds.length ? allVendorIds.map((vendorId) => ({ vendorId })) : undefined
      let device
      try {
        const [d] = await navigator.hid.requestDevice({ filters })
        device = d
      } catch (e) {
        if (e.name === 'NotFoundError') {
          // user cancel — diam sahaja
          setStatus('')
          return
        }
        throw e
      }
      if (!device) {
        setStatus('No device selected (picker cancelled or empty)')
        return
      }
      setStatus(`Selected: ${device.productName || 'unnamed'} (VID 0x${device.vendorId.toString(16)} PID 0x${device.productId.toString(16)})`)
      await device.open()
      const matched = matchHidDevice(device.vendorId, device.productId, device.productName)
      if (!matched) {
        setStatus(`Device not supported: "${device.productName}" VID 0x${device.vendorId.toString(16)} PID 0x${device.productId.toString(16)} — report this VID/PID to request support`)
        await device.close()
        return
      }
      device.oninputreport = wireListener
      devRef.current = { rawDevice: device, ...matched, constraints: resolveConstraints(matched.modelConfig) }
      const displayName = matched.model !== device.productName ? `${matched.model} (${device.productName})` : matched.model
      setConnected({ name: displayName, manufacturer: matched.manufacturer, constraints: devRef.current.constraints, slots: matched.modelConfig.availableSlots || [] })
      // productName/vid/pid: dipakai profil untuk padanan nama dongle & dalam fail sandaran
      if (onConstraintsChange) onConstraintsChange({ model: matched.model, handler: matched.handler, productName: device.productName || '', vendorId: device.vendorId, productId: device.productId, ...devRef.current.constraints })
      setSlot(matched.modelConfig.firstWritableEQSlot ?? 0)
      setStatus(`Connected: ${displayName} (${matched.manufacturer})`)
    } catch (e) {
      setStatus(`HID connect failed: ${e.message}`)
    }
  }

  const connectSerial = async () => {
    try {
      const filters = SERIAL_DEVICE_CONFIG
        .filter((d) => d.vendorId)
        .flatMap((d) => Object.values(d.devices).map((dev) => ({ usbVendorId: d.vendorId, usbProductId: dev.usbProductId })))
      const port = await navigator.serial.requestPort({ filters })
      if (!port) return
      // identify device
      const info = port.getInfo()
      let matched = null
      for (const vendor of SERIAL_DEVICE_CONFIG) {
        for (const [name, cfg] of Object.entries(vendor.devices)) {
          if (info.usbVendorId === vendor.vendorId && info.usbProductId === cfg.usbProductId) {
            matched = { manufacturer: vendor.manufacturer, handler: vendor.handler, model: name, modelConfig: { disconnectOnSave: false, disabledPresetId: -1, ...cfg } }
            break
          }
        }
        if (matched) break
      }
      if (!matched) {
        setStatus(`Serial device not supported (VID ${info.usbVendorId?.toString(16) || 'BT'} PID ${info.usbProductId?.toString(16) || '-'})`)
        return
      }
      await port.open({ baudRate: matched.modelConfig.baudRate || 115200 })
      const writer = port.writable.getWriter()
      const reader = port.readable.getReader()
      devRef.current = { rawDevice: port, writer, reader, ...matched, constraints: resolveConstraints(matched.modelConfig), serial: true }
      setConnected({ name: matched.model, manufacturer: matched.manufacturer, constraints: devRef.current.constraints, slots: matched.modelConfig.availableSlots || [{ id: 0, name: 'Custom EQ' }] })
      if (onConstraintsChange) onConstraintsChange({ model: matched.model, handler: matched.handler, serial: true, ...devRef.current.constraints })
      setSlot(matched.modelConfig.firstWritableEQSlot ?? 0)
      setStatus(`Connected: ${matched.model} via Serial`)
    } catch (e) {
      setStatus(`Serial connect failed: ${e.message}`)
    }
  }

  const disconnect = async () => {
    const d = devRef.current
    if (!d) return
    try {
      if (d.serial) {
        await d.reader?.cancel()
        d.reader?.releaseLock()
        d.writer?.releaseLock()
        await d.rawDevice.close()
      } else {
        d.rawDevice.oninputreport = null
        await d.rawDevice.close()
      }
    } catch (e) {
      warn('device disconnect', e) // peranti mungkin sudah dicabut; sambungan tetap dilepaskan di bawah
    }
    devRef.current = null
    setConnected(null)
    if (onConstraintsChange) onConstraintsChange(null)
    setStatus('Disconnected')
  }

  const pushFiio = async () => {
    const d = devRef.current
    if (!d) return
    setBusy(true)
    try {
      const device = d.rawDevice
      const reportId = d.modelConfig.reportId ?? 7
      const mc = d.modelConfig
      const maxGain = d.constraints?.maxGain ?? 12
      const activeFilters = filters.filter((f) => f.enabled !== false)
      const n = Math.min(activeFilters.length, d.constraints?.maxFilters ?? 10)

      // global gain: maxGain + preamp (device auto-cuts headroom)
      await sendReport(device, reportId, fiioGlobalGainPacket(maxGain, preamp))
      await sleep(100)

      // filter count
      await sendReport(device, reportId, fiioCountPacket(n))
      await sleep(100)

      // each filter
      for (let i = 0; i < n; i++) {
        await sendReport(device, reportId, fiioFilterPacket(i, activeFilters[i]))
        await sleep(50)
      }
      await sleep(100)

      // save
      await sendReport(device, reportId, fiioSavePacket(mc.saveCommandId, slot))
      setStatus(`Pushed ${n} filters to ${d.model} (slot ${slot})`)
      if (mc.disconnectOnSave) {
        await sleep(500)
        await disconnect()
      }
    } catch (e) {
      pushFailedRef.current = true
      setStatus(`Push failed: ${e.message}`)
    }
    setBusy(false)
  }

  const pullFiio = async () => {
    const d = devRef.current
    if (!d) return
    setBusy(true)
    try {
      const device = d.rawDevice
      const reportId = d.modelConfig.reportId ?? 7
      const filtersOut = []
      let peqCount = 0

      device.oninputreport = async (event) => {
        const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
        if (data[0] !== FIIO.GET_H1) return
        if (data[4] === FIIO.FILTER_COUNT) {
          peqCount = data[6]
          for (let i = 0; i < peqCount; i++) {
            await sleep(30)
            await sendReport(device, reportId, [FIIO.GET_H1, FIIO.GET_H2, 0, 0, FIIO.FILTER_PARAMS, 1, i, 0, FIIO.END])
          }
        } else if (data[4] === FIIO.FILTER_PARAMS) {
          const idx = data[6]
          filtersOut[idx] = {
            type: NUM_TO_TYPE[data[13]] || 'PK',
            freq: (data[9] << 8) | data[10],
            gain: fiioParseGain(data[7], data[8]),
            q: ((data[11] << 8) | data[12]) / 100 || 1,
            enabled: true
          }
        }
      }

      await sendReport(device, reportId, [FIIO.GET_H1, FIIO.GET_H2, 0, 0, FIIO.FILTER_COUNT, 0, 0, FIIO.END])
      await sleep(2500)

      // peranti memberitahu bilangan filter (peqCount): minta semula yang hilang, dan jangan pulangkan hasil separuh (filter beralih slot)
      const missingF = () => Array.from({ length: peqCount }, (_, i) => i).filter((i) => !filtersOut[i])
      for (let round = 0; round < 2 && missingF().length; round++) {
        for (const i of missingF()) {
          await sendReport(device, reportId, [FIIO.GET_H1, FIIO.GET_H2, 0, 0, FIIO.FILTER_PARAMS, 1, i, 0, FIIO.END])
          await sleep(60)
        }
        await sleep(900)
      }
      if (missingF().length) {
        warn('fiio pull incomplete', new Error(`no answer for slot(s) ${missingF().map((i) => i + 1).join(', ')}`))
        setStatus(`Pull incomplete — the dongle did not answer for slot ${missingF().map((i) => i + 1).join(', ')}. Nothing was changed; try again`)
        return
      }
      const got = filtersOut.filter(Boolean)
      if (got.length) {
        emitPulled(got)
        setStatus(`Pulled ${got.length} filters from ${d.model}`)
      } else {
        setStatus('No filters received (device may be empty or timeout)')
      }
    } catch (e) {
      setStatus(`Pull failed: ${e.message}`)
    } finally {
      // sentiasa restore wireListener
      if (devRef.current?.rawDevice) devRef.current.rawDevice.oninputreport = wireListener
      setBusy(false)
    }
  }

  // Setiap pushXxx menangkap ralatnya sendiri & papar status — jadi `push` dulu SENTIASA pulang true
  // ("✓ EQ applied to device" walaupun gagal). Kini handler menanda pushFailedRef bila gagal.
  const pushFailedRef = useRef(false)
  // Baca EQ yang ada pada dongle TANPA mengubah penyunting. Pulang senarai penapis, atau null (gagal / kosong / tak boleh dibaca).
  const pullForBackup = async () => {
    const d = devRef.current
    if (!d || d.serial || !(HANDLER_CAPS[d.handler] || {}).pull) return null
    lastPulledRef.current = null
    captureOnlyRef.current = true
    try { await pull() } finally { captureOnlyRef.current = false }
    const got = lastPulledRef.current
    lastPulledRef.current = null
    return got && got.length ? got : null
  }
  const saveBackup = async (d, current) => {
    if (!window.api?.deviceBackupSave) return false
    try {
      const b = makeBackup({ model: d.model, productName: d.rawDevice?.productName, vendorId: d.rawDevice?.vendorId, productId: d.rawDevice?.productId, filters: current, preamp: calcPreamp(current), reason: 'before-push' })
      await window.api.deviceBackupSave(d.model, JSON.stringify(b))
      if (onBackupSaved) onBackupSaved()
      return true
    } catch (e) {
      warn('device backup', e)
      return false
    }
  }

  // opts (pilihan): { automatic } = dicetus profil (tiada dialog; hasil dilapor melalui onNotify), { skipIfSame } = langkau jika dongle sudah ada EQ ini.
  // Bila `autoBackup` hidup dan dongle boleh dibaca, EQ dongle yang sedia ada DISANDARKAN dahulu — tanpa sandaran, Push tak diteruskan (automatik) atau ditanya (manual).
  // KUNCI operasi dongle: hanya satu Push/Pull/sandaran pada satu masa. Semakan `busy` (state React) lapuk dalam closure dan tidak
  // menghalang dua operasi serentak (cth. Push automatik dari profil + Pulihan manual) — tulisan bercampur dan susunan filter rosak.
  const lockRef = useRef(false)
  const withLock = async (fn, onBusy) => {
    if (lockRef.current) { if (onBusy) onBusy(); return undefined }
    lockRef.current = true
    try { return await fn() } finally { lockRef.current = false }
  }
  const normOpts = (o) => (o && typeof o === 'object' && !o.nativeEvent && !o.target ? o : {}) // butang menghantar event, bukan opsyen
  const BUSY_MSG = 'Device is busy — wait for the current operation to finish'
  const push = async (optsIn) => {
    const opts = normOpts(optsIn)
    const r = await withLock(() => pushRaw(opts), () => {
      setStatus(BUSY_MSG)
      if (opts.automatic && onNotify) onNotify('The dongle was busy, so the profile was not pushed to it')
    })
    return r === undefined ? false : r
  }
  const pullLocked = async () => { await withLock(pull, () => setStatus(BUSY_MSG)) }
  const pullForBackupLocked = async () => {
    const r = await withLock(pullForBackup, () => setStatus(BUSY_MSG))
    return r === undefined ? null : r
  }
  const pushRaw = async (opts) => {
    const d = devRef.current
    if (!d) return false
    // Protokol peranti hanya mengenali PK/LSQ/HSQ. Tanpa semakan ini, filter LP/HP/notch ditulis senyap sebagai PK
    // (TYPE_TO_NUM[...] ?? 0) — menulis penapis yang salah ke perkakasan.
    const unsupported = filters.filter((f) => f.enabled !== false && !['PK', 'LSQ', 'HSQ'].includes(f.type))
    if (unsupported.length) {
      pushFailedRef.current = true
      setStatus(`Device supports only PK / LSQ / HSQ filters — disable or remove the ${unsupported.map((f) => f.type).join('/')} filter(s) before pushing`)
      return false
    }
    if (hasChannelFilters(filters)) {
      pushFailedRef.current = true
      setStatus('This dongle cannot hold separate left and right filters — set them to L+R or disable them before pushing')
      return false
    }
    // Gandaan di luar had peranti TAK dikapit senyap: tolak Push dengan mesej jelas.
    const gMax = d.constraints?.maxGain ?? null
    const gMin = d.constraints?.minGain ?? null
    const overGain = filters.filter((f) => f.enabled !== false && !['LP', 'HP', 'NO'].includes(f.type) && ((gMax !== null && f.gain > gMax) || (gMin !== null && f.gain < gMin)))
    if (overGain.length) {
      pushFailedRef.current = true
      setStatus(`Push refused — ${overGain.length} filter(s) are outside the device gain range (${gMin ?? '?'} to +${gMax ?? '?'} dB): ${overGain.map((f) => `${f.gain > 0 ? '+' : ''}${f.gain} dB @ ${Math.round(f.freq)} Hz`).join(', ')}. Lower the gain (or run AutoEQ with the device limits) and push again.`)
      return false
    }
    pushFailedRef.current = false
    const fn =
      d.handler === 'fiio' ? pushFiio
      : d.handler === 'walkplay' ? pushWalkplay
      : d.handler === 'ktmicro' ? pushKtmicro
      : d.handler === 'moondrop' ? pushMoondrop
      : d.handler === 'fosi' ? pushFosi
      : (d.serial && d.handler === 'jdslabs') ? pushJds
      : null
    if (!fn) {
      setStatus(`Push not yet implemented for handler: ${d.handler}`)
      return false
    }
    try {
      const want = filters.filter((f) => f.enabled !== false).slice(0, d.constraints?.maxFilters ?? 10)
      const canRead = !d.serial && !!(HANDLER_CAPS[d.handler] || {}).pull
      let backedUp = false
      const pregain = pregainToSend(d.handler, d.modelConfig, preamp, sendPre)
      const pregainSame = pregain === null || (lastPregainRef.current.device === d.rawDevice && lastPregainRef.current.value === pregain)
      if (canRead && (autoBackup || opts.skipIfSame)) {
        setStatus('Reading the dongle’s current EQ…')
        const current = await pullForBackup()
        // verifyReadback mengabaikan band kosong (gandaan 0) yang dipulangkan peranti selain filter kita
        if (opts.skipIfSame && current && pregainSame && !verifyReadback(want, current).length) {
          const msg = 'The dongle already holds this EQ — nothing to push'
          setStatus(msg)
          if (opts.automatic && onNotify) onNotify(msg)
          return true
        }
        if (autoBackup) {
          if (current && (await saveBackup(d, current))) {
            backedUp = true
          } else if (opts.automatic) {
            const msg = 'Could not back up the dongle’s current EQ, so the profile was NOT pushed to it'
            setStatus(msg)
            if (onNotify) onNotify(msg)
            return false
          } else if (!window.confirm('The dongle’s current EQ could not be read, so it cannot be backed up first (it may simply be empty).\n\nPush anyway and overwrite whatever it holds?')) {
            setStatus('Push cancelled — nothing was written to the dongle')
            return false
          }
        }
      }
      // Tulis, kemudian BACA SEMULA dan sahkan (sehingga 3 percubaan). Satu tulisan boleh hilang senyap — dulu push dilapor
      // berjaya walaupun satu slot tak berubah. Peranti yang tak boleh dibaca semula tidak dapat disahkan.
      const canVerify = canRead && canVerifyPush(d.handler, d.modelConfig, want.length)
      let ok = false
      let verified = canVerify ? false : null
      let badSlots = []
      for (let attempt = 1; attempt <= 3; attempt++) {
        pushFailedRef.current = false
        await fn()
        ok = !pushFailedRef.current
        if (!ok || !canVerify) break
        setStatus(attempt === 1 ? 'Verifying — reading the dongle back…' : `Verifying again (attempt ${attempt})…`)
        const after = await pullForBackup()
        badSlots = after ? verifyReadback(want, after) : [-1]
        if (!badSlots.length) { verified = true; break }
        warn('device push verify', new Error(`attempt ${attempt}: ${after ? `slot(s) ${badSlots.map((i) => i + 1).join(', ')} differ` : 'could not read back'}`))
      }
      if (ok && verified === false) {
        ok = false
        pushFailedRef.current = true
        setStatus(badSlots[0] === -1
          ? 'Pushed, but the dongle could not be read back to verify it — check with Pull'
          : `Push NOT verified — slot ${badSlots.map((i) => i + 1).join(', ')} still differs after 3 attempts. Pull to see what the dongle holds, or try again`)
      } else if (ok && canVerify) {
        // mesej baharu (bukan tambah pada status lama: bacaan semula menulis ganti "Pushed …" dengan "Pulled …")
        setStatus(`Pushed ${want.length} filters to ${d.model}${verified ? ' — verified by reading it back' : ''}${backedUp ? ' — previous dongle EQ backed up' : ''}`)
      }
      else if (ok && canRead) {
        // ditulis selepas disconnect() (yang menetapkan status "Disconnected")
        setStatus(`Pushed ${want.length} filters to ${d.model} — not read back to verify${backedUp ? ' — previous dongle EQ backed up' : ''}`)
      }
      if (opts.automatic && onNotify) onNotify(ok ? `Dongle updated: ${want.length} filters pushed to ${d.model}${backedUp ? ' (previous EQ backed up)' : ''}` : 'Pushing the profile to the dongle failed — see the Device tab')
      if (ok && pregain !== null) lastPregainRef.current = { device: d.rawDevice, value: pregain }
      if (ok && onPushed) {
        // apa yang SEBENARNYA dihantar: filter aktif dipotong kepada had peranti — dipakai untuk status sinkron
        onPushed({ model: d.model, filters: filters.filter((f) => f.enabled !== false).slice(0, d.constraints?.maxFilters ?? 10), preamp: preamp || 0 })
      }
      return ok
    } catch (e) {
      warn('device push', e)
      setStatus(`Push failed: ${e.message}`)
      if (opts.automatic && onNotify) onNotify(`Pushing the profile to the dongle failed: ${e.message}`)
      return false
    }
  }

  // expose push function ke App (untuk "Apply to Device" button)
  const pushFnRef = useRef(null)
  pushFnRef.current = push
  useEffect(() => {
    if (onRegisterPush) onRegisterPush((opts) => pushFnRef.current?.(opts) ?? false)
  }, [onRegisterPush])
  const pullBackupRef = useRef(null)
  pullBackupRef.current = pullForBackupLocked
  useEffect(() => {
    if (onRegisterPull) onRegisterPull(() => pullBackupRef.current?.() ?? null)
  }, [onRegisterPull])

  // Device dicabut: dulu UI kekal "Connected" dan setiap Push gagal dengan ralat samar.
  useEffect(() => {
    const onGone = (e) => {
      const d = devRef.current
      const gone = e.device || e.target
      if (d && (d.rawDevice === gone)) {
        devRef.current = null
        setConnected(null)
        setBusy(false)
        if (onConstraintsChange) onConstraintsChange(null)
        setStatus('Device was unplugged')
      }
    }
    const subs = [navigator.hid, navigator.serial].filter(Boolean)
    subs.forEach((s) => s.addEventListener('disconnect', onGone))
    return () => subs.forEach((s) => s.removeEventListener('disconnect', onGone))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pull = async () => {
    const d = devRef.current
    if (!d) return
    if (d.handler === 'fiio') return pullFiio()
    if (d.handler === 'walkplay') return pullWalkplay()
    if (d.handler === 'ktmicro') return pullKtmicro()
    if (d.handler === 'moondrop') return pullMoondrop()
    if (d.handler === 'fosi') return pullFosi()
    setStatus(`Pull not yet implemented for handler: ${d.handler}`)
  }

  // ── KT Micro protocol (Moondrop CDSP, Tanchjim DSP, KiwiEars) ──
  const ktmWaitResponse = (device, reg, cmd, timeoutMs = 1000) => {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { responseWaiter.current = null; reject(new Error('KT Micro timeout')) }, timeoutMs)
      responseWaiter.current = (data) => {
        if (data[0] === reg && data[4] === cmd) {
          clearTimeout(timer)
          responseWaiter.current = null
          resolve(data)
        }
      }
    })
  }

  const ktmBandRegs = (mc, i) => {
    if (Array.isArray(mc.bandRegisters) && mc.bandRegisters[i]) return { g: mc.bandRegisters[i].freq, q: mc.bandRegisters[i].q }
    const base = mc.baseRegisterOffset || 0x26
    return { g: base + i * 2, q: base + i * 2 + 1 }
  }

  const pushKtmicro = async () => {
    const d = devRef.current
    setBusy(true)
    try {
      const device = d.rawDevice
      const mc = d.modelConfig
      const maxF = d.constraints?.maxFilters ?? mc.maxFilters ?? 5
      const active = filters.filter((f) => f.enabled !== false).slice(0, maxF)

      // clear first
      responseWaiter.current = null
      const clearP = ktmWaitResponse(device, 0, KTM.CLEAR)
      await sendReport(device, KTM.REPORT_ID, KTM_CLEAR_PACKET)
      await clearP.catch((e) => warn('ktmicro clear (no reply)', e)) // sesetengah firmware tak membalas arahan clear
      await sleep(200)

      for (let i = 0; i < maxF; i++) {
        const f = active[i] || { freq: 100, gain: 0, q: 1, type: 'PK' }
        const { g, q } = ktmBandRegs(mc, i)
        const [gainPacket, qPacket] = ktmBandPackets(g, q, f, mc.compensate2X)
        await sendReport(device, KTM.REPORT_ID, gainPacket)
        await sendReport(device, KTM.REPORT_ID, qPacket)
        await sleep(30)
      }

      const pregain = pregainToSend(d.handler, mc, preamp, sendPre)
      if (pregain !== null) {
        await sendReport(device, KTM.REPORT_ID, ktmPregainPacket(pregain))
      }

      await sendReport(device, KTM.REPORT_ID, KTM_COMMIT_PACKET)
      await sleep(1000)
      setStatus(`Pushed ${active.length} filters to ${d.model}`)
      if (mc.disconnectOnSave) await sleep(300)
    } catch (e) {
      pushFailedRef.current = true
      setStatus(`KT Micro push failed: ${e.message}`)
    }
    setBusy(false)
  }

  const pullKtmicro = async () => {
    const d = devRef.current
    setBusy(true)
    try {
      const device = d.rawDevice
      const mc = d.modelConfig
      const maxF = d.constraints?.maxFilters ?? mc.maxFilters ?? 5
      const out = []
      for (let i = 0; i < maxF; i++) {
        const { g, q } = ktmBandRegs(mc, i)
        const pG = ktmWaitResponse(device, g, KTM.READ)
        await sendReport(device, KTM.REPORT_ID, [g, 0, 0, 0, KTM.READ, 0, 0, 0, 0, 0])
        const dg = await pG
        let gainRaw = dg[6] | (dg[7] << 8)
        if (gainRaw > 0x7fff) gainRaw -= 0x10000
        let freq = dg[8] | (dg[9] << 8)
        if (mc.compensate2X) freq *= 2
        const pQ = ktmWaitResponse(device, q, KTM.READ)
        await sendReport(device, KTM.REPORT_ID, [q, 0, 0, 0, KTM.READ, 0, 0, 0, 0, 0])
        const dq = await pQ
        const qv = (dq[6] | (dq[7] << 8)) / 1000
        const typeVal = dq[8]
        out.push({ type: typeVal === 3 ? 'LSQ' : typeVal === 4 ? 'HSQ' : 'PK', freq, q: qv || 1, gain: gainRaw / 10, enabled: true })
        await sleep(30)
      }
      responseWaiter.current = null
      emitPulled(out)
      setStatus(`Pulled ${out.length} filters from ${d.model}`)
    } catch (e) {
      setStatus(`KT Micro pull failed: ${e.message}`)
    }
    setBusy(false)
  }

  // ── Moondrop protocol (Rays, Marigold, FreeDSP, Moonriver...) ──
  const pushMoondrop = async () => {
    const d = devRef.current
    setBusy(true)
    try {
      const device = d.rawDevice
      const mc = d.modelConfig
      const maxF = d.constraints?.maxFilters ?? mc.maxFilters ?? 8
      const active = filters.filter((f) => f.enabled !== false).slice(0, maxF)

      for (let i = 0; i < maxF; i++) {
        const f = active[i] || { freq: 100, gain: 0, q: 1, type: 'PK' }
        await sendReport(device, WP.REPORT_ID, moondropFilterPacket(i, f))
        await sleep(20)
        // coeff-to-reg enable
        await sendReport(device, WP.REPORT_ID, moondropCoeffPacket(i))
        await sleep(20)
      }

      const pregain = pregainToSend(d.handler, mc, preamp, sendPre)
      if (pregain !== null) {
        await sendReport(device, WP.REPORT_ID, moondropPregainPacket(pregain))
        await sleep(50)
      }

      await sendReport(device, WP.REPORT_ID, MOONDROP_SAVE_PACKET)
      setStatus(`Pushed ${active.length} filters to ${d.model}`)
    } catch (e) {
      pushFailedRef.current = true
      setStatus(`Moondrop push failed: ${e.message}`)
    }
    setBusy(false)
  }

  const pullMoondrop = async () => {
    const d = devRef.current
    setBusy(true)
    try {
      const device = d.rawDevice
      const maxF = d.constraints?.maxFilters ?? d.modelConfig.maxFilters ?? 8
      const out = []
      for (let i = 0; i < maxF; i++) {
        // sehingga 3 percubaan setiap slot — balasan yang hilang dulu melangkau slot senyap dan menggeser filter selepasnya
        let data = null
        for (let attempt = 0; attempt < 3 && !data; attempt++) {
          const p = new Promise((resolve) => {
            const timer = setTimeout(() => { responseWaiter.current = null; resolve(null) }, 1000)
            responseWaiter.current = (resp) => {
              if (resp[1] === 0x09 && resp[4] === i) {
                clearTimeout(timer)
                responseWaiter.current = null
                resolve(resp)
              }
            }
          })
          await sendReport(device, WP.REPORT_ID, [MD.READ, 0x09, 0x18, 0x00, i, 0x00])
          data = await p
        }
        const parsed = moondropParseSlot(data)
        if (!parsed) {
          responseWaiter.current = null
          warn('moondrop pull incomplete', new Error(`no answer for slot ${i + 1}`))
          setStatus(`Pull incomplete — the dongle did not answer for slot ${i + 1}. Nothing was changed; try again`)
          setBusy(false)
          return
        }
        out.push(parsed)
        await sleep(50)
      }
      responseWaiter.current = null
      emitPulled(out)
      setStatus(`Pulled ${out.length} filters from ${d.model}`)
    } catch (e) {
      setStatus(`Moondrop pull failed: ${e.message}`)
    }
    setBusy(false)
  }

  // ── Fosi Audio protocol (DS3) — feature reports ──
  const pushFosi = async () => {
    const d = devRef.current
    setBusy(true)
    try {
      const device = d.rawDevice
      const maxF = d.constraints?.maxFilters ?? 10
      const active = filters.filter((f) => f.enabled !== false).slice(0, maxF)
      const slotId = slot >= 0 ? slot : 7

      await device.receiveFeatureReport(0x91).catch((e) => warn('fosi receiveFeatureReport 0x91', e))
      await sleep(50)
      await device.sendFeatureReport(1, new Uint8Array(fosiSelectPacket(slotId)))
      await sleep(30)

      for (let i = 0; i < maxF; i++) {
        const f = active[i] || { freq: 1000, gain: 0, q: 1, type: 'PK' }
        const padded = fosiFilterPacket(slotId, i, f)
        await device.sendFeatureReport(1, new Uint8Array(padded)).catch(async (e) => {
          warn('fosi sendFeatureReport failed — retrying as an output report', e)
          await sendReport(device, 1, padded)
        })
        await sleep(20)
        await sendReport(device, 1, fosiApplyPacket(slotId, i))
        await sleep(20)
      }

      // Laporan komit terakhir: dulu kegagalan ditelan senyap dan push dilaporkan berjaya walaupun EQ mungkin tak kekal.
      // Kekal tak-fatal (sesetengah firmware menolak laporan ini tetapi berfungsi) tetapi beritahu pengguna.
      let commitNote = ''
      await device.sendFeatureReport(1, new Uint8Array(fosiCommitPacket(slotId))).catch((e) => {
        warn('fosi commit report', e)
        commitNote = ' — the final commit report was not acknowledged; check that the EQ is active on the device'
      })
      await sleep(50)
      setStatus(`Pushed ${active.length} filters to ${d.model} (slot ${slotId})${commitNote}`)
    } catch (e) {
      pushFailedRef.current = true
      setStatus(`Fosi push failed: ${e.message}`)
    }
    setBusy(false)
  }

  const pullFosi = async () => {
    setStatus('Fosi pull: use Push only (pull not supported for Fosi)')
  }

  // WalkPlay push (CrinEar Protocol Max etc.)
  const pushWalkplay = async () => {
    const d = devRef.current
    setBusy(true)
    try {
      const device = d.rawDevice
      const mc = d.modelConfig
      const maxFilters = d.constraints?.maxFilters ?? mc.maxFilters ?? 8
      const active = filters.filter((f) => f.enabled !== false)
      const n = Math.min(active.length, maxFilters)
      const defaultSlot = mc.firstWritableEQSlot ?? 101

      // Tulis SEMUA slot: yang tak digunakan diisi filter neutral (gandaan 0). WalkPlay tiada paket "bilangan filter", jadi slot yang
      // tak ditulis kekal dengan filter lama dan terus aktif.
      for (let i = 0; i < maxFilters; i++) {
        await sendReport(device, WP.REPORT_ID, walkplayFilterPacket(i, i < n ? active[i] : NEUTRAL_FILTER, mc, defaultSlot))
        await sleep(20)
      }
      await sleep(100)

      // preamp via global gain register (only if device doesn't handle pregain itself)
      const pregain = pregainToSend(d.handler, mc, preamp, sendPre)
      if (pregain !== null) {
        await sendReport(device, WP.REPORT_ID, walkplayGainPacket(pregain, mc.globalGainBuffer ?? null))
        await sleep(50)
      }

      // commit sequence (WalkPlay app order) — jeda 20/20/50 ms antara paket
      const COMMIT_DELAYS = [20, 20, 50, 0]
      for (let k = 0; k < WALKPLAY_COMMIT.length; k++) {
        await sendReport(device, WP.REPORT_ID, WALKPLAY_COMMIT[k])
        if (COMMIT_DELAYS[k]) await sleep(COMMIT_DELAYS[k])
      }

      setStatus(`Pushed ${n} filters to ${d.model} (SchemeNo${mc.schemeNo ?? '?'})`)
    } catch (e) {
      pushFailedRef.current = true
      setStatus(`Push failed: ${e.message}`)
    }
    setBusy(false)
  }

  // WalkPlay pull
  const pullWalkplay = async () => {
    const d = devRef.current
    setBusy(true)
    try {
      const device = d.rawDevice
      const mc = d.modelConfig
      const maxFilters = d.constraints?.maxFilters ?? mc.maxFilters ?? 8
      const filtersOut = []

      device.oninputreport = (event) => {
        const data = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
        if (data[1] !== WP.CMD.PEQ_VALUES || data.length < 32) return
        const idx = data[4]
        const freq = data[27] | (data[28] << 8)
        const qRaw = data[29] | (data[30] << 8)
        const q = Math.round((qRaw / 256) * 100) / 100
        let gainRaw = data[31] | (data[32] << 8)
        if (gainRaw > 32767) gainRaw -= 65536
        const gain = Math.round((gainRaw / 256) * 100) / 100
        const type = WP_NUM_TYPE[data[33]] || 'PK'
        filtersOut[idx] = { type, freq, q, gain, enabled: !!(freq || q || gain) }
      }

      const askSlot = (i) => sendReport(device, WP.REPORT_ID, [WP.READ, WP.CMD.PEQ_VALUES, 0x00, 0x00, i, WP.END])
      const missingSlots = () => Array.from({ length: maxFilters }, (_, i) => i).filter((i) => !filtersOut[i])
      // Satu balasan yang hilang dulu dibuang senyap (`filter(Boolean)`), lalu filter selepasnya beralih satu slot dan Push
      // seterusnya menulis susunan yang salah. Kini: tunggu semua slot, minta semula yang hilang, dan JANGAN pulangkan hasil separuh.
      const waitAll = async (ms) => { for (let t = 0; t < ms && missingSlots().length; t += 100) await sleep(100) }
      for (let i = 0; i < maxFilters; i++) {
        await askSlot(i)
        await sleep(50)
      }
      await waitAll(1500)
      for (let round = 0; round < 3 && missingSlots().length; round++) {
        for (const i of missingSlots()) { await askSlot(i); await sleep(60) }
        await waitAll(800)
      }
      const missing = missingSlots()
      if (missing.length === maxFilters) {
        setStatus('No filters received (timeout)')
      } else if (missing.length) {
        warn('walkplay pull incomplete', new Error(`no answer for slot(s) ${missing.map((i) => i + 1).join(', ')}`))
        setStatus(`Pull incomplete — the dongle did not answer for slot ${missing.map((i) => i + 1).join(', ')}. Nothing was changed; try again`)
      } else {
        const got = filtersOut.slice(0, maxFilters)
        emitPulled(got)
        setStatus(`Pulled ${got.length} filters from ${d.model}`)
      }
    } catch (e) {
      setStatus(`Pull failed: ${e.message}`)
    } finally {
      if (devRef.current?.rawDevice) devRef.current.rawDevice.oninputreport = wireListener
      setBusy(false)
    }
  }

  // JDS Labs Element IV serial protocol
  const pushJds = async () => {
    const d = devRef.current
    setBusy(true)
    try {
      const { writer } = d
      const active = filters.filter((f) => f.enabled !== false).slice(0, d.constraints?.maxFilters ?? 10)
      const n = active.length
      // Element IV: text protocol "SET PEQ i type freq gain q\n"
      await writer.write(new TextEncoder().encode(jdsCommand(active, preamp, d.constraints?.maxFilters ?? 10)))
      setStatus(`Pushed ${n} filters to ${d.model}`)
    } catch (e) {
      pushFailedRef.current = true
      setStatus(`Push failed: ${e.message}`)
    }
    setBusy(false)
  }

  const writableSlots = connected ? (devRef.current?.modelConfig?.availableSlots || []).filter((s) => s.id >= 0) : []

  return (
    <Card title="Device PEQ" className="devicepanel">
      {!connected && (
        <>
          <div className="row">
            <button className="primary" onClick={connectHid}>🔌 Connect USB (HID)</button>
            <button onClick={connectSerial}>Connect Serial</button>
          </div>
          <p className="hint">
            Supported: FiiO dongles (JA11, KA15/17, K17, BTR13), WalkPlay DSP cables (Moondrop/Tanchjim/KiwiEars), KT Micro, Fosi DS3, JDS Labs Element IV.
          </p>
        </>
      )}
      {connected && (
        <>
          <div className="device-pill">
            <span className="dot" />
            <span>{connected.name}</span>
            <span className="hint">· {connected.constraints?.maxFilters} bands · ±{connected.constraints?.maxGain}dB{connected.constraints?.supportsLS ? ' · LS/HS' : ''}</span>
            <button className="rm" onClick={disconnect} title="Disconnect">×</button>
          </div>
          {writableSlots.length > 0 && (
            <div className="row">
              <label>Slot:</label>
              <select value={slot} onChange={(e) => setSlot(+e.target.value)}>
                {writableSlots.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="row">
            <button className="primary" disabled={busy} onClick={push}>{busy ? '…' : '⬆ Push to device'}</button>
            <button disabled={busy} onClick={pullLocked}>⬇ Pull from device</button>
          </div>
          <p className="hint">Push writes {Math.min(filters.filter((f) => f.enabled !== false).length, connected.constraints?.maxFilters ?? 10)} filters{sendsPreamp(devRef.current?.handler, devRef.current?.modelConfig, sendPre)
              ? ` + pre-amp ${(preamp || 0).toFixed(1)} dB to the device DSP.`
              : ` to the device DSP. The pre-amp (${(preamp || 0).toFixed(1)} dB) is not sent to this dongle — if it distorts, lower the volume.`}</p>

          {canOfferPreamp(devRef.current?.handler, devRef.current?.modelConfig) && (
            <>
              <label className="chk">
                <input type="checkbox" checked={sendPre} onChange={(e) => setSendPre(e.target.checked)} /> Also send the pre-amp (experimental)
              </label>
              <p className="hint">Not tested on real hardware. It replaces the dongle’s global gain, which is not part of the backup — 0 dB resets it. Start at low volume.</p>
            </>
          )}

          <div className="row">
            <button onClick={copyReport} title="Copies device details and recent messages, so a problem or a success can be reported">📋 Copy dongle report</button>
          </div>
          {reportMsg && <p className="hint" role="status">{reportMsg}</p>}
          <p className="hint">Tried it on your dongle? Report how it went at <code data-no-translate>{ISSUES_URL}</code></p>

          {/* WalkPlay device extras: DAC filter, gain mode, work mode, mic gain, balance */}
          {devRef.current?.handler === 'walkplay' && (
            <>
              <DeviceInfoPanel device={devRef.current.rawDevice} handler={devRef.current.handler} model={devRef.current.model} />
              <WalkplayExtras device={devRef.current.rawDevice} onLog={setStatus} />
            </>
          )}
        </>
      )}
      {status && <p className="status">{status}</p>}
      {!connected && (
        <details>
          <summary style={{ cursor: 'pointer', color: '#8a8f98', fontSize: 11, marginTop: 8 }}>Diagnostics</summary>
          <p className="hint">
            WebHID: {typeof navigator.hid !== 'undefined' ? 'available ✓' : 'NOT AVAILABLE ✗'}
            <br />
            Web Serial: {typeof navigator.serial !== 'undefined' ? 'available ✓' : 'NOT AVAILABLE ✗'}
          </p>
          <button onClick={async () => {
            const devices = await navigator.hid.getDevices()
            setStatus(devices.length
              ? `Granted devices: ${devices.map((d) => `${d.productName || 'unnamed'} (VID 0x${d.vendorId.toString(16)} PID 0x${d.productId.toString(16)})`).join(' | ')}`
              : 'No previously granted devices. Click Connect and pick a device in the picker.')
          }}>List granted devices</button>
          <p className="hint">Tips: close other WalkPlay/VC apps using the dongle, try a different USB port.</p>
        </details>
      )}
    </Card>
  )
}
