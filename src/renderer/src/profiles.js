// ── Profil EQ per peranti (auto-switch) ──
// Satu profil = nama + corak padanan + filter + pre-amp. Dipadan dengan (a) nama peranti output audio lalai Windows
// dan (b) nama peranti USB (dongle) yang disambungkan. Logik tulen di sini supaya boleh diuji tanpa DOM.

let seq = 0
export const newProfileId = () => `p${Date.now().toString(36)}${(seq++).toString(36)}`

export function normalizeProfile(p) {
  if (!p || typeof p !== 'object') return null
  const name = String(p.name || '').trim().slice(0, 60)
  if (!name) return null
  const filters = Array.isArray(p.filters)
    ? p.filters
        .filter((f) => f && Number.isFinite(+f.freq) && +f.freq > 0)
        .map((f) => ({ type: f.type || 'PK', freq: +f.freq, gain: +f.gain || 0, q: +f.q > 0 ? +f.q : 1.41, enabled: f.enabled !== false, ...(f.ch === 'L' || f.ch === 'R' ? { ch: f.ch } : {}), ...(f.by === 'match' || f.by === 'hearing' ? { by: f.by } : {}) }))
    : []
  return {
    id: typeof p.id === 'string' && p.id ? p.id : newProfileId(),
    name,
    match: String(p.match || '').trim().slice(0, 80),
    filters,
    preamp: Number.isFinite(+p.preamp) ? +p.preamp : 0,
    curveName: typeof p.curveName === 'string' ? p.curveName : '',
    applyApo: p.applyApo === true,
    pushToDevice: p.pushToDevice === true, // tulis juga ke dongle yang disambungkan bila profil dimuatkan
    savedAt: typeof p.savedAt === 'string' ? p.savedAt : new Date().toISOString()
  }
}

export function normalizeProfiles(list) {
  const out = []
  const seen = new Set()
  for (const p of Array.isArray(list) ? list : []) {
    const n = normalizeProfile(p)
    if (!n || seen.has(n.id)) continue
    seen.add(n.id)
    out.push(n)
  }
  return out
}

// Chromium memaparkan peranti lalai sebagai "Default - Speakers (Realtek …)" dan "Communications - …" — buang awalan itu.
export function cleanOutputLabel(label) {
  return String(label || '').replace(/^(default|communications)\s*-\s*/i, '').trim()
}

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()

// ctx = { output: 'Default - Speakers (X)' | '', devices: ['Moondrop Dawn Pro', ...] }
// Padanan terpanjang menang (corak "Dawn Pro" mengalahkan "Dawn"). Corak kosong tak pernah padan.
export function matchProfile(profiles, ctx) {
  const hay = [cleanOutputLabel(ctx && ctx.output), ...((ctx && ctx.devices) || [])].map(norm).filter(Boolean)
  let best = null
  let bestLen = 0
  for (const p of profiles || []) {
    const m = norm(p.match)
    if (!m) continue
    if (hay.some((h) => h.includes(m)) && m.length > bestLen) {
      best = p
      bestLen = m.length
    }
  }
  return best
}

// Teks peranti sebenar yang dipadan oleh corak profil (untuk mesej "dimuat kerana …")
export function matchedBy(profile, ctx) {
  const m = norm(profile && profile.match)
  if (!m) return ''
  const hay = [cleanOutputLabel(ctx && ctx.output), ...((ctx && ctx.devices) || [])]
  return hay.find((h) => norm(h).includes(m)) || ''
}

export function cycleProfile(profiles, activeId, dir = 1) {
  if (!profiles || !profiles.length) return null
  const i = profiles.findIndex((p) => p.id === activeId)
  const next = i < 0 ? (dir > 0 ? 0 : profiles.length - 1) : (i + dir + profiles.length) % profiles.length
  return profiles[next]
}
