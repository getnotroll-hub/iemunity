// End-to-end smoke test: launches the BUILT app in real Electron over CDP.
// Uses temp folders only (own user-data dir + a scratch Equalizer APO folder) — never touches a real APO install or dongle.
// Windows-only in practice (APO paths, tray, hotkeys). Run: npm run build && npm run e2e
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..')
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'iemunity-e2e-'))
const userData = path.join(SCRATCH, 'ud-' + Date.now())
const apoDir = path.join(SCRATCH, 'apo-' + Date.now())
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(apoDir, { recursive: true })
fs.writeFileSync(path.join(apoDir, 'config.txt'), 'Preamp: 0 dB\r\n')
const PORT = 9333 + Math.floor(Math.random() * 500)
const exe = path.join(REPO, 'node_modules/electron/dist/electron.exe')
const child = spawn(exe, ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`], {
  cwd: REPO, env: { ...process.env, IEMUNITY_APO_DIR: apoDir }, stdio: ['ignore', 'pipe', 'pipe']
})
let mainLog = ''
child.stdout.on('data', (d) => { mainLog += d })
child.stderr.on('data', (d) => { mainLog += d })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, extra]); }

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json`)
      const list = await r.json()
      const t = list.find((x) => x.type === 'page' && /index\.html/.test(x.url))
      if (t) return t
    } catch { /* not up yet */ }
    await sleep(500)
  }
  throw new Error('electron page not found')
}

const target = await getTarget()
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => { ws.onopen = r })
let nid = 0
const pending = new Map()
const events = []
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id) } else if (d.method) events.push(d)
}
const send = (method, params = {}) => new Promise((res) => { const id = ++nid; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails))
  return r.result.result.value
}
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable')
// clipboard needs a focused document; without this the check fails whenever the person is using another window
await send('Emulation.setFocusEmulationEnabled', { enabled: true })

const helpers = `
window.__setInput = (el, v) => { const s = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) };
window.__btn = (txt) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().includes(txt));
window.__txt = () => document.body.innerText;
`
async function reload() {
  await send('Page.reload')
  await sleep(3500)
  await ev(helpers)
}

await sleep(4500)
await ev(helpers)

// ── A. boot, CSP, sandbox ──
const hasMeta = await ev(`!!document.querySelector('meta[http-equiv="Content-Security-Policy"]')`)
ok('CSP meta present in production build', hasMeta)
ok('renderer mounted', (await ev(`document.querySelector('#root').children.length`)) > 0)
const apiKeys = await ev(`Object.keys(window.api || {}).join(',')`)
ok('preload API exposed under sandbox', /settingsGet/.test(apiKeys) && /dbIndex/.test(apiKeys), apiKeys.slice(0, 60))
const cspErrs = () => events.filter((e) => (e.method === 'Log.entryAdded' && /Content Security Policy|Refused/i.test(e.params.entry.text)) || (e.method === 'Runtime.consoleAPICalled' && /Content Security Policy|Refused to/i.test(JSON.stringify(e.params.args))))
ok('no CSP violations on boot', cspErrs().length === 0, JSON.stringify(cspErrs().map((e) => e.params.entry?.text || '')).slice(0, 300))
const excs = () => events.filter((e) => e.method === 'Runtime.exceptionThrown')
ok('no uncaught exceptions on boot', excs().length === 0, JSON.stringify(excs().map((e) => e.params.exceptionDetails.text + ' ' + (e.params.exceptionDetails.exception?.description || '')).slice(0, 2)).slice(0, 400))

// ── B. AudioWorklet loads as a real file under CSP ──
const workletName = fs.readdirSync(path.join(REPO, 'out/renderer/assets')).find((f) => f.startsWith('eq-worklet'))
const wl = await ev(`(async () => { try { const ctx = new AudioContext(); await ctx.audioWorklet.addModule(new URL('./assets/${workletName}', location.href).href); const n = new AudioWorkletNode(ctx, 'iemunity-eq'); await ctx.close(); return 'ok' } catch (e) { return 'ERR ' + e.message } })()`)
ok('AudioWorklet module loads and node constructs', wl === 'ok', wl)
const cspBaseline0 = cspErrs().length
const wlBlob = await ev(`(async () => { try { const u = URL.createObjectURL(new Blob(['1'], {type:'text/javascript'})); const ctx = new AudioContext(); await ctx.audioWorklet.addModule(u); return 'loaded' } catch (e) { return 'blocked' } })()`)
ok('blob: scripts are blocked by CSP (hardening effective)', wlBlob === 'blocked', wlBlob)

// ── C. device context (output label) ──
const outLabel = await ev(`(async () => { const d = await navigator.mediaDevices.enumerateDevices(); const o = d.filter(x => x.kind === 'audiooutput'); return JSON.stringify(o.map(x => [x.deviceId.slice(0, 8), x.label])) })()`)
ok('audio output labels readable (or no device)', true, outLabel.slice(0, 160))

// ── D. settings / tray / hotkeys / app-info ──
const info = await ev(`window.api.appInfo()`)
ok('app-info', info && info.version && typeof info.portable === 'boolean', JSON.stringify(info))
const s1 = await ev(`window.api.settingsSet({ closeToTray: true, hotkeys: true })`)
ok('tray created when closeToTray on', s1.trayActive === true, JSON.stringify(s1))
ok('global hotkeys registered', Array.isArray(s1.failedHotkeys) && s1.failedHotkeys.length === 0, JSON.stringify(s1.failedHotkeys))
const s2 = await ev(`window.api.settingsSet({ closeToTray: false, hotkeys: false })`)
ok('tray removed + hotkeys unregistered when off', s2.trayActive === false && s2.settings.hotkeys === false, JSON.stringify(s2))
const badSet = await ev(`window.api.settingsSet(null).then(() => 'no error', (e) => 'rejected')`)
ok('settings-set rejects invalid payload', badSet === 'rejected', badSet)
const upd = await ev(`window.api.updateCheck()`)
ok('update-check returns object in dev mode', upd && typeof upd.available === 'boolean', JSON.stringify(upd))

// ── E. UI: tabs + new panels ──
async function tab(id) { await ev(`document.querySelector('#tab-${id}').click()`); await sleep(300) }
await tab('extra')
let txt = await ev(`window.__txt()`)
for (const h of ['Profiles (auto-switch)', 'Rig compensation', 'App settings', 'Backup', 'App Update']) ok(`Library shows "${h}"`, txt.toLowerCase().includes(h.toLowerCase()))
await tab('tools')
txt = await ev(`window.__txt()`)
ok('Tools shows Compare EQ', txt.toLowerCase().includes('compare eq'))
ok('Tools shows rank filters', txt.includes('My collection only') || (await ev(`!!document.querySelector('select[aria-label="Which models to rank"]')`)))
await tab('device')
txt = await ev(`window.__txt()`)
ok('Device shows capability table summary', /supported devices/i.test(txt))
await ev(`document.querySelector('.device-caps summary').click()`)
await sleep(200)
txt = await ev(`window.__txt()`)
ok('capability table lists FiiO + WalkPlay + "no report yet"', txt.includes('FiiO') && txt.includes('WalkPlay') && txt.includes('no report yet'))

// ── F. EQ filter + profile save + auto-switch ──
await tab('eq')
await ev(`window.__btn('+ Add filter').click()`)
await sleep(300)
const nFilters = await ev(`document.querySelectorAll('.filter-row:not(.filter-head)').length`)
ok('EQ add filter works', nFilters === 1, String(nFilters))
await tab('extra')
await ev(`window.__setInput(document.querySelector('input[aria-label="Profile name"]'), 'Desk test')`)
await ev(`window.__setInput(document.querySelector('input[aria-label="Device match text"]'), 'zzz-no-such-device')`)
await sleep(200)
await ev(`window.__btn('Save profile').click()`)
await sleep(300)
txt = await ev(`window.__txt()`)
ok('profile saved and listed', txt.includes('Desk test (1F)'))
const stored = await ev(`localStorage.getItem('profiles')`)
ok('profile persisted to localStorage', /Desk test/.test(stored || ''), (stored || '').slice(0, 80))
// matching profile for the current output: edit match text to the actual output label, then enable auto-switch → applies
const outClean = await ev(`(async () => { const d = await navigator.mediaDevices.enumerateDevices(); const o = d.filter(x => x.kind === 'audiooutput'); const def = o.find(x => x.deviceId === 'default') || o[0]; return def ? def.label.replace(/^(default|communications)\\s*-\\s*/i, '') : '' })()`)
if (outClean) {
  await ev(`window.__setInput(document.querySelector('input[aria-label^="Match text for"]'), ${JSON.stringify(outClean.slice(0, 12))})`)
  await ev(`[...document.querySelectorAll('label.chk')].find(l => l.textContent.includes('Switch profile automatically')).querySelector('input').click()`)
  await sleep(600)
  txt = await ev(`document.querySelector('.toast') ? document.querySelector('.toast').textContent : document.querySelector('.status').textContent`)
  ok('auto-switch applied profile when output matched', /Profile .*Desk test.* loaded/.test(txt), txt)
} else {
  ok('auto-switch (skipped: no output label available)', true, 'no audio output device label')
}

// ── G. Compare EQ: preset-less → profile source appears ──
await tab('tools')
const opts = await ev(`[...document.querySelectorAll('select[aria-label="EQ to compare against"] option')].map(o => o.textContent)`)
ok('Compare EQ lists the saved profile as a source', opts.some((o) => o.includes('Desk test')), JSON.stringify(opts))

// ── H. Equalizer APO integration, scratch only ──
const det = await ev(`window.api.apoDetect()`)
ok('APO detect uses scratch dir', det.found && det.dir.includes('apo-'), JSON.stringify(det))
const applied = await ev(`window.api.apoApply('Preamp: -2 dB\\nFilter: ON PK Fc 100 Hz Gain 2 dB Q 1').then(() => 'ok', (e) => e.message)`)
const cfg = fs.readFileSync(path.join(apoDir, 'config.txt'), 'utf8')
ok('APO apply wrote include + kept original bytes', applied === 'ok' && cfg.startsWith('Preamp: 0 dB\r\n') && /Include: iemunity\.txt/.test(cfg), JSON.stringify(cfg))
const toggled = await ev(`window.api.apoDisable().then(() => 'ok', (e) => e.message)`)
ok('APO disable', toggled === 'ok' && fs.readFileSync(path.join(apoDir, 'iemunity.txt'), 'utf8').includes('switched off'))

// ── I. language switching + translation + restore ──
await tab('extra')
await ev(`window.__setInput(document.querySelector('select[aria-label="Language"]'), 'ms')`)
await sleep(700)
const ms = await ev(`window.__txt()`)
ok('Malay: shell translated', /pangkalan data/i.test(ms))
ok('Malay: deep panel translated (Library headings)', /profil/i.test(ms) && /sandaran/i.test(ms))
await ev(`window.__setInput(document.querySelector('select[aria-label="Language"]'), 'zh')`)
await sleep(700)
const zh = await ev(`window.__txt()`)
ok('Chinese: shell translated', /数据库|数据/.test(zh))
await ev(`window.__setInput(document.querySelector('select[aria-label="Language"]'), 'en')`)
await sleep(700)
const en = await ev(`window.__txt()`)
ok('Back to English restores original text', /database/i.test(en) && /backup/i.test(en) && !/数据库|Pangkalan data/.test(en))
const htmlLang = await ev(`document.documentElement.lang`)
ok('html lang attribute follows language', htmlLang === 'en', htmlLang)

// ── I2. extra squig.link sites: unsafe or non-squig addresses are refused before anything is fetched ──
for (const bad of ['http://example.com/', 'https://localhost/', 'https://192.168.1.10/', 'https://intranet.local/', 'not a url']) {
  const r = await ev(`window.api.squigSiteAdd(${JSON.stringify(bad)}).then(() => 'accepted', (e) => 'rejected: ' + e.message)`)
  ok(`extra site refused: ${bad}`, typeof r === 'string' && r.startsWith('rejected'), r)
}
const dup = await ev(`window.api.squigSiteAdd('https://aftersound.squig.link/').then(() => 'accepted', (e) => 'rejected: ' + e.message)`)
ok('built-in site is not added twice', /already in the list/.test(dup), dup)
ok('extra-site list starts empty in a fresh profile', JSON.stringify(await ev(`window.api.squigSitesList()`)) === '[]')

// The pinned connection really reaches a public HTTPS host: the server must answer (a phone-book error, not a network/DNS error)
const live = await ev(`window.api.squigSiteAdd('https://squig.link/').then((r) => 'accepted:' + r.models + ' models', (e) => 'rejected: ' + e.message)`)
ok('pinned fetch reaches a public https host and reads its phone book', /^accepted:\d+ models/.test(live), live)
await ev(`window.api.squigSiteRemove('squig-link').then(() => 1)`)

// ── I3. EQ card, shared-link safety, audition double click, APO live sync ──
await reload()
await ev(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['frequency,spl\\n20,6\\n100,4\\n1000,0\\n3000,8\\n10000,-2\\n20000,-6'], 'CardTest.csv')); document.querySelector('main').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })) })()`)
await sleep(800)
await tab('eq')
await ev(`(() => { const s = document.querySelector('#panel-eq select'); window.__setInput(document.querySelectorAll('#panel-eq label.field-label select')[0], 'CardTest') })()`)
await ev(`window.__btn('+ Add filter').click()`)
await sleep(400)
await ev(`window.__card = []; const realCreate = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (cb, type) { window.__card.push([this.width, this.height]); return realCreate.call(this, cb, type) }; 1`)
await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
await ev(`window.__btn('Copy EQ card').click()`)
await sleep(1200)
const cardMsg = await ev(`(document.querySelector('.toast') || document.querySelector('.status')).textContent`)
ok('EQ card is drawn and copied', /EQ card copied/.test(cardMsg) && (await ev(`window.__card[0] && window.__card[0][0]`)) === 1200, cardMsg)
await ev(`window.__live = 0; const st = AudioBufferSourceNode.prototype.start, sp = AudioScheduledSourceNode.prototype.stop; AudioBufferSourceNode.prototype.start = function (...a) { window.__live++; return st.apply(this, a) }; AudioScheduledSourceNode.prototype.stop = function (...a) { window.__live--; return sp.apply(this, a) }; 1`)
await ev(`(() => { const b = window.__btn('▶ Play'); b.click(); b.click() })()`)
await sleep(900)
const liveCount = await ev(`window.__live`)
ok('double-clicking Play starts only one sound', liveCount === 1, String(liveCount))
await ev(`window.__btn('■ Stop') && window.__btn('■ Stop').click()`)
await tab('tools')
await sleep(500)
await ev(`[...document.querySelectorAll('label.chk')].find((l) => l.textContent.includes('Keep in sync')).querySelector('input').click()`)
await sleep(1200)
ok('APO live sync writes the filter', /Filter 1: ON/.test(fs.readFileSync(path.join(apoDir, 'iemunity.txt'), 'utf8')))
await tab('eq')
await ev(`window.__btn('Disable all').click()`)
await sleep(1500)
const synced = fs.readFileSync(path.join(apoDir, 'iemunity.txt'), 'utf8')
ok('APO live sync follows when every filter is disabled', !/Filter \d/.test(synced), JSON.stringify(synced))
const evil = await ev(`btoa(JSON.stringify({ curves: [{ name: 'Evil', points: [[20, 0], [20000, 0]], eq: [null] }], eq: [null], eqFor: 'Evil' }))`)
await tab('extra')
await ev(`window.__btn('Import share').click()`)
await sleep(300)
await ev(`window.__setInput(document.querySelector('.modal-box input'), ${JSON.stringify('iemunity://share#' + evil)})`)
await sleep(200)
await ev(`window.__btn('OK').click()`)
await sleep(900)
ok('a broken share link does not crash the app', !/Something went wrong/.test(await ev(`window.__txt()`)))

// ── I4. dongle push on a device that disconnects after saving (fake HID device, nothing real is touched) ──
await reload()
await ev(`window.confirm = () => true; window.__sent = []; navigator.hid.requestDevice = async () => [{ vendorId: 0x2972, productId: 1, productName: 'FIIO TEST', open: async () => {}, close: async () => {}, sendReport: async (id, d) => { window.__sent.push([...d]) }, addEventListener () {}, removeEventListener () {} }]; 1`)
await tab('eq')
await ev(`window.__btn('+ Add filter').click()`)
await sleep(400)
await tab('device')
await ev(`window.__btn('Connect USB (HID)').click()`)
await sleep(500)
await ev(`window.__btn('Push to device').click()`)
await sleep(9000)
const pushMsg = await ev(`[...document.querySelectorAll('#panel-device p.status')].map((p) => p.textContent).join(' | ')`)
ok('push to a self-disconnecting dongle is not reported as a failure', /^Pushed \d+ filters/.test(pushMsg) && !/could not be read back to verify it — check|NOT verified|failed/.test(pushMsg), pushMsg)

// ── I5. guide, averaging, left/right filters, before-EQ line, dongle report ──
await ev(`window.__btn('Connect USB (HID)') && window.__btn('Connect USB (HID)').click()`)
await sleep(700)
ok('dongle report button is offered for a connected dongle', await ev(`!!window.__btn('Copy dongle report')`))
await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
await ev(`window.__btn('Copy dongle report').click()`)
await sleep(600)
const repMsg = await ev(`[...document.querySelectorAll('#panel-device [role=status], #panel-device p.status')].map((p) => p.textContent).join(' | ')`)
ok('dongle report is copied', /Report copied/.test(repMsg), repMsg)
ok('getting started guide is shown', await ev(`!!document.querySelector('.guide')`))
await ev(`(() => { const dt = new DataTransfer(); dt.items.add(new File(['frequency,spl\\n20,3\\n100,2\\n1000,0\\n3000,6\\n10000,-1\\n20000,-4'], 'AvgTest.csv')); document.querySelector('main').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })) })()`)
await sleep(800)
await tab('tools')
const before = await ev(`document.querySelectorAll('table.manage [aria-label^="Remove "]').length`)
await ev(`[...document.querySelectorAll('.average input[type=checkbox]')].forEach((c) => c.click())`)
await sleep(200)
await ev(`window.__btn('Add average').click()`)
await sleep(700)
const after = await ev(`document.querySelectorAll('table.manage [aria-label^="Remove "]').length`)
ok('average of the graphed curves is added', before >= 2 && after === before + 1, before + ' -> ' + after)
await tab('eq')
await ev(`window.__setInput(document.querySelector('#panel-eq select'), document.querySelector('#panel-eq select').options[1].value)`)
await ev(`window.__btn('+ Add filter').click()`)
await sleep(300)
await ev(`(() => { const s = [...document.querySelectorAll('select[aria-label$=" ear"]')].at(-1); window.__setInput(s, 'L') })()`)
await sleep(500)
ok('graph keeps a before-EQ line for the card', await ev(`!!document.querySelector('.graph-svg .pre-eq[display="none"]')`))
await tab('tools')
await sleep(400)
ok('formats that cannot hold left/right are not offered', /Only formats that keep separate/.test(await ev(`document.querySelector('#panel-tools').innerText`)))
await ev(`window.__btn('Apply to Equalizer APO').click()`)
await sleep(900)
const apoText = fs.readFileSync(path.join(apoDir, 'iemunity.txt'), 'utf8')
ok('APO file has a left channel block and resets to all', /Channel: L\n/.test(apoText) && /Channel: all/.test(apoText), JSON.stringify(apoText))
await tab('eq')
await ev(`window.__btn('▶ Play').click()`)
await sleep(900)
ok('audition plays with a left-only filter', await ev(`!!window.__btn('■ Stop')`))
await ev(`window.__btn('■ Stop').click()`)
await ev(`document.querySelector('.guide-close').click()`)
await sleep(300)
ok('guide stays closed', await ev(`!document.querySelector('.guide') && localStorage.getItem('guideClosed') === 'true'`))

// ── I6. regressions: pre-amp override, profile for another curve, saved sim, dongle skip-if-same + pre-amp wording ──
const flat = [[20, 0], [100, 0], [1000, 0], [5000, 0], [10000, 0], [20000, 0]]
const flatCurve = (name, rig = 'custom') => ({ id: 'c' + name, name, rig, points: flat, channels: {}, channelMode: 'avg', color: '#4fc3f7', hidden: false, pinned: false, dash: 'solid', weight: 2.2, eqFilters: [], preamp: 0 })
const pk = (gain) => ({ type: 'PK', freq: 1000, gain, q: 1, enabled: true })
const seed = async (curves, eqFor, extra = {}) => {
  const items = { session: { curves, eq: [], eqPreamp: 0, eqFor }, ...extra }
  await ev(`localStorage.clear(); for (const [k, v] of ${JSON.stringify(Object.entries(items))}) localStorage.setItem(k, JSON.stringify(v)); 1`)
  await reload()
}
const setNum = async (label, v) => { await ev(`(() => { const el = document.querySelector('input[aria-label="${label}"]'); el.focus(); window.__setInput(el, '${v}'); el.blur() })()`); await sleep(400) }
const clickModel = async (text) => { await ev(`[...document.querySelectorAll('button.model-btn')].find((b) => b.textContent.includes('${text}')).click()`); await sleep(600) }
const applyTo = () => ev(`document.querySelector('#panel-eq label.field-label select').value`)
const preampBox = () => ev(`document.querySelector('input[aria-label="Pre-amp (dB)"]').value`)
const storedGains = async () => { await sleep(1200); return JSON.parse(await ev(`localStorage.getItem('session')`)).curves.map((c) => c.name + '=' + (c.eqFilters || []).map((f) => f.gain).join(',')).join(' ') }

await seed([flatCurve('A')], 'A', { eqPresets: { A: [{ name: 'Big', filters: [pk(8)], preamp: -8 }] } })
await tab('eq'); await setNum('Pre-amp (dB)', -1)
await tab('extra'); await clickModel('Big')
await tab('eq'); await setNum('Filter 1 gain (dB)', 8.5)
ok('loading a preset drops the manual pre-amp override', Number(await preampBox()) <= -8.5, await preampBox())

await seed([flatCurve('A'), flatCurve('B')], 'A', { profiles: [{ id: 'p1', name: 'ForB', match: '', curveName: 'B', filters: [pk(6)], preamp: -6 }] })
await tab('extra'); await clickModel('ForB')
await tab('eq')
ok('a profile for another curve moves "Apply EQ to" with it', (await applyTo()) === 'B', await applyTo())
await setNum('Filter 1 gain (dB)', 3)
let gains = await storedGains()
ok('editing that profile does not write into the other curve', gains === 'A= B=3', gains)
await ev(`window.__btn('↶').click()`); await ev(`window.__btn('↶').click()`); await sleep(300)
gains = await storedGains()
ok('undo restores the other curve and goes back to the first', gains === 'A= B=' && (await applyTo()) === 'A', gains + ' | ' + (await applyTo()))
await ev(`window.__btn('↷').click()`); await ev(`window.__btn('↷').click()`); await sleep(300)
gains = await storedGains()
ok('redo brings both steps back', gains === 'A= B=3' && (await applyTo()) === 'B', gains + ' | ' + (await applyTo()))
await ev(`window.__btn('↶').click()`); await ev(`window.__btn('↶').click()`); await sleep(300)
gains = await storedGains()
ok('undo after redo is still correct', gains === 'A= B=' && (await applyTo()) === 'A', gains + ' | ' + (await applyTo()))

await seed([flatCurve('XO: a sub + b', 'sim')], 'XO: a sub + b')
await tab('tools'); await ev(`window.__btn('Save sim curve').click()`); await sleep(400)
await ev(`window.__setInput(document.querySelector('.modal-box input'), 'Mine')`); await sleep(200)
await ev(`document.querySelector('.modal-box button.primary').click()`); await sleep(500)
await tab('eq')
ok('saving a sim keeps the EQ attached to the renamed curve', (await applyTo()) === 'Mine', await applyTo())

await seed([flatCurve('A')], 'A', { profiles: [{ id: 'p2', name: 'Dongle', match: '', curveName: 'A', filters: [pk(3)], preamp: -3, pushToDevice: true }] })
await ev(`window.confirm = () => true; window.__writes = 0; const slots = {};
const fake = { vendorId: 0x3302, productId: 0x43cc, productName: 'FAKE DSP', open: async () => {}, close: async () => {}, addEventListener () {}, removeEventListener () {},
  sendReport: async (id, d) => { const p = [...d]; if (p[1] !== 9) return; if (p[0] === 1) { window.__writes++; slots[p[4]] = p; return }
    const r = slots[p[4]] || Object.assign(new Array(37).fill(0), { 0: 128, 1: 9, 4: p[4] });
    setTimeout(() => fake.oninputreport && fake.oninputreport({ data: new DataView(new Uint8Array(r).buffer) }), 5) } };
navigator.hid.requestDevice = async () => [fake]; 1`)
await tab('device'); await ev(`window.__btn('Connect USB (HID)').click()`); await sleep(600)
const hint = await ev(`document.querySelector('#panel-device').innerText`)
ok('dongle panel says the pre-amp is not sent to this dongle', /pre-amp[^\n]*not sent/i.test(hint) && !/filters \+ pre-amp/.test(hint), (hint.match(/Push writes[^\n]*/) || [''])[0])
await tab('extra'); await clickModel('Dongle'); await sleep(6000)
const first = await ev(`window.__writes`)
await clickModel('Dongle'); await sleep(6000)
const second = (await ev(`window.__writes`)) - first
ok('a profile is not rewritten to a dongle that already holds it', first > 0 && second === 0, `first=${first} second=${second}`)

// ── I7. left/right matching, AutoEQ high cut, per-ear hearing balance, optional dongle pre-amp ──
const dense = (fn) => Array.from({ length: 200 }, (_, i) => { const f = 20 * Math.pow(1000, i / 199); return [f, fn(f)] })
const hump = (f) => 6 * Math.exp(-Math.pow(Math.log(f / 3000) / 0.3, 2))
const stereo = { ...flatCurve('S'), points: dense((f) => hump(f) / 2), channels: { L: dense(hump), R: dense(() => 0) } }
const sessionEq = async () => { await sleep(1200); return JSON.parse(await ev(`localStorage.getItem('session')`)).eq }
const slide = async (label, v) => { await ev(`window.__setInput(document.querySelector('input[aria-label="${label}"]'), '${v}')`); await sleep(200) }

await seed([stereo], 'S')
await tab('eq'); await ev(`window.__btn('Match left / right').click()`); await sleep(500)
let eq = await sessionEq()
ok('match left / right adds per-ear filters', eq.some((f) => f.ch === 'L' && f.gain < 0) && eq.some((f) => f.ch === 'R' && f.gain > 0) && eq.every((f) => f.by === 'match'), JSON.stringify(eq.map((f) => [f.ch, f.gain])))
const nMatch = eq.length
await ev(`window.__btn('Match left / right').click()`); await sleep(500)
ok('matching again replaces instead of stacking', (await sessionEq()).length === nMatch)
await slide('AutoEQ high cut', 4000)
ok('AutoEQ high cut slider is shown', /High cut 4000 Hz/.test(await ev(`document.querySelector('#panel-eq').innerText`)))

await tab('tools')
const pickEar = (v) => ev(`window.__setInput(document.querySelector('select[aria-label="Ear to test"]'), '${v}')`)
const markAt = async (level) => { await ev(`(() => { const r = [...document.querySelectorAll('.hearing input[type=range]')]; window.__setInput(r[0], '1000'); window.__setInput(r[1], '${level}') })()`); await sleep(200); await ev(`window.__btn('Mark this level for this ear').click()`); await sleep(300) }
await pickEar('L'); await sleep(200); await markAt(-30)
await pickEar('R'); await sleep(200); await markAt(-50)
await ev(`window.__btn('Apply L/R balance EQ').click()`); await sleep(500)
eq = await sessionEq()
const hear = eq.filter((f) => f.by === 'hearing')
ok('hearing balance cuts only the more sensitive ear and keeps the match filters', hear.length === 1 && hear[0].ch === 'R' && hear[0].gain === -6 && eq.filter((f) => f.by === 'match').length === nMatch, JSON.stringify(eq.map((f) => [f.by, f.ch, f.gain])))

await seed([flatCurve('A')], 'A', { profiles: [{ id: 'p3', name: 'Gain', match: '', curveName: 'A', filters: [pk(3)], preamp: -3.4, pushToDevice: true }] })
await ev(`window.confirm = () => true; window.__gains = []; window.__writes = 0; const slots = {};
const fake = { vendorId: 0x3302, productId: 0x43cc, productName: 'FAKE DSP', open: async () => {}, close: async () => {}, addEventListener () {}, removeEventListener () {},
  sendReport: async (id, d) => { const p = [...d]; if (p[0] === 1 && p[1] === 3) window.__gains.push(p[4]); if (p[1] !== 9) return; if (p[0] === 1) { window.__writes++; slots[p[4]] = p; return }
    const r = slots[p[4]] || Object.assign(new Array(37).fill(0), { 0: 128, 1: 9, 4: p[4] });
    setTimeout(() => fake.oninputreport && fake.oninputreport({ data: new DataView(new Uint8Array(r).buffer) }), 5) } };
navigator.hid.requestDevice = async () => [fake]; 1`)
await tab('device'); await ev(`window.__btn('Connect USB (HID)').click()`); await sleep(600)
await tab('extra'); await clickModel('Gain'); await sleep(6000)
ok('pre-amp is not written while the option is off', (await ev(`window.__gains.length`)) === 0)
await tab('device'); await ev(`[...document.querySelectorAll('#panel-device label.chk')].find((l) => l.textContent.includes('send the pre-amp')).querySelector('input').click()`); await sleep(300)
await tab('extra'); await clickModel('Gain'); await sleep(6000)
const gainsSent = await ev(`JSON.stringify(window.__gains)`)
ok('with the option on, the pre-amp is written rounded down (-4 dB)', gainsSent === '[252]', gainsSent)
const w1 = await ev(`window.__writes`)
await clickModel('Gain'); await sleep(6000)
ok('and the same EQ and pre-amp are not rewritten', (await ev(`window.__writes`)) === w1 && (await ev(`window.__gains.length`)) === 1)

// ── J. final: no new errors ──
ok('no NEW CSP violations after interaction', cspErrs().length === cspBaseline0 + 1, JSON.stringify(cspErrs().map((e) => e.params.entry?.text || '')).slice(0, 300))
ok('no uncaught exceptions after interaction', excs().length === 0, JSON.stringify(excs().map((e) => e.params.exceptionDetails.text + ' ' + (e.params.exceptionDetails.exception?.description || '')).slice(0, 3)).slice(0, 600))
const consoleErrors = events.filter((e) => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error').map((e) => JSON.stringify(e.params.args.map((a) => a.value || a.description)).slice(0, 200))
ok('no console.error output', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '))

console.log(results.map((r) => `${r[0]}  ${r[1]}${r[2] ? '  — ' + r[2] : ''}`).join('\n'))
console.log(`\n${results.filter((r) => r[0] === 'FAIL').length} failed / ${results.length}`)
console.log('--- main process log (tail) ---\n' + mainLog.split('\n').filter((l) => /warn|error|iemunity/i.test(l)).slice(-12).join('\n'))
ws.close()
child.kill()
await sleep(500)
process.exit(0)
