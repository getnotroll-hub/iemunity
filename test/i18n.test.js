import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { translateString, makeT, LANGS } from '../src/renderer/src/i18n'
import { ROWS, PATTERN_ROWS } from '../src/renderer/src/lang/table'

describe('i18n tables', () => {
  it('every row has all four columns and no duplicate English keys', () => {
    const seen = new Set()
    for (const r of ROWS) {
      expect(r.length, r[0]).toBe(4)
      for (const c of r) expect(typeof c).toBe('string')
      expect(seen.has(r[0]), `duplicate key: ${r[0]}`).toBe(false)
      seen.add(r[0])
    }
  })
  it('patterns compile and keep their $n placeholders consistent across languages', () => {
    for (const r of PATTERN_ROWS) {
      expect(() => new RegExp(r[0])).not.toThrow()
      const need = (r[1].match(/\$\d/g) || []).sort().join()
      expect((r[2].match(/\$\d/g) || []).sort().join(), r[0]).toBe(need)
      expect((r[3].match(/\$\d/g) || []).sort().join(), r[0]).toBe(need)
    }
  })
  it('does not translate to an empty string and keeps technical terms', () => {
    for (const r of ROWS) for (const c of r.slice(1)) expect(c.trim().length, r[0]).toBeGreaterThan(0)
    expect(translateString('ms', 'AutoEQ')).toBe('AutoEQ')
  })
  it('every language listed in the picker has a pack (or is English)', () => {
    for (const [id] of LANGS) {
      if (id !== 'en') expect(translateString(id, 'Database')).not.toBe('Database')
    }
  })
})

describe('translateString', () => {
  it('translates exact strings and keeps surrounding whitespace', () => {
    expect(translateString('ms', 'Database')).toBe('Pangkalan data')
    expect(translateString('id', ' Database ')).toBe(' Basis data ')
    expect(translateString('zh', 'Database')).toBe('数据库')
    expect(translateString('en', 'Database')).toBe('Database')
  })
  it('ignores leading icons and trailing punctuation', () => {
    expect(translateString('ms', '🔌 Connect USB (HID)')).toBe('🔌 Sambung USB (HID)')
    expect(translateString('id', '⬇ Export CSV')).toBe('⬇ Ekspor CSV')
  })
  it('translates dynamic status messages and prefers the most specific pattern', () => {
    expect(translateString('ms', 'Added: Tangzu Wan\'er')).toBe('Ditambah: Tangzu Wan\'er')
    expect(translateString('zh', 'Pushed 8 filters to Moondrop Dawn Pro')).toBe('已向 Moondrop Dawn Pro 推送 8 个滤波器')
    expect(translateString('ms', 'Imported "Test" from file.csv')).toBe('"Test" diimport daripada file.csv')
    expect(translateString('ms', 'Imported 3 curves from share link')).toBe('3 lengkung diimport daripada pautan kongsi')
    expect(translateString('id', 'Hide Test IEM')).toBe('Sembunyikan Test IEM')
    expect(translateString('ms', 'Filter 3 gain (dB)')).toBe('Gandaan penapis 3 (dB)')
  })
  it('translates the dongle backup / push-to-dongle messages with the most specific pattern', () => {
    expect(translateString('ms', 'Pushed 10 filters to Moondrop X (slot 1) — previous dongle EQ backed up')).toBe('10 penapis ditolak ke Moondrop X (slot 1) — EQ dongle sebelumnya telah disandarkan')
    expect(translateString('zh', 'Dongle updated: 10 filters pushed to Protocol Max (previous EQ backed up)')).toBe('设备已更新：向 Protocol Max 推送了 10 个滤波器（此前的 EQ 已备份）')
    expect(translateString('id', 'Profile “A” loaded — device “Protocol Max” — checking the dongle…')).toBe('Profil “A” dimuat — device “Protocol Max” — memeriksa dongle…')
    expect(translateString('ms', 'Dongle backup')).toBe('Sandaran dongle')
    expect(translateString('ms', 'The dongle already holds this EQ — nothing to push')).toMatch(/sudah mempunyai EQ ini/)
  })
  it('exact entries win over generic patterns', () => {
    expect(translateString('ms', 'Remove filter')).toBe('Buang penapis')
    expect(translateString('ms', 'Hide sidebar')).toBe('Sembunyi bar sisi')
  })
  it('leaves unknown text and non-strings alone', () => {
    expect(translateString('ms', 'Some model name 123')).toBe('Some model name 123')
    expect(translateString('ms', '')).toBe('')
    expect(translateString('ms', null)).toBe(null)
    expect(translateString('xx', 'Database')).toBe('Database')
  })
  it('makeT uses the same dictionary', () => {
    expect(makeT('ms')('Tools')).toBe('Alat')
    expect(makeT('zh')('Missing key')).toBe('Missing key')
  })
})

describe('UI strings used through t() all have translations', () => {
  const src = ['App.jsx', 'components/LibraryTab.jsx', 'components/ToolsTab.jsx', 'components/CurveTable.jsx']
    .map((f) => fs.readFileSync(new URL(`../src/renderer/src/${f}`, import.meta.url), 'utf8')).join('\n')
  const keys = [...src.matchAll(/\bt\('([^']+)'\)/g)].map((m) => m[1])
  const rows = new Set(ROWS.map((r) => r[0]))
  it('found keys to check', () => { expect(keys.length).toBeGreaterThan(30) })
  it('each t(key) literal exists in the table', () => {
    const missing = [...new Set(keys)].filter((k) => !rows.has(k))
    expect(missing).toEqual([])
  })
})

describe('push verification messages', () => {
  it('are translated', () => {
    expect(translateString('ms', 'Pushed 10 filters to X — verified by reading it back — previous dongle EQ backed up')).toBe('10 penapis ditolak ke X — disahkan dengan baca semula — EQ dongle sebelumnya disandarkan')
    expect(translateString('zh', 'Pushed 8 filters to X — verified by reading it back')).toBe('已向 X 推送 8 个滤波器——已回读验证')
    expect(translateString('id', 'Verifying again (attempt 2)…')).toBe('Memverifikasi lagi (percobaan 2)…')
    expect(translateString('ms', 'Push NOT verified — slot 3 still differs after 3 attempts. Pull to see what the dongle holds, or try again')).toMatch(/^Push TIDAK disahkan — slot 3/)
    expect(translateString('ms', 'Pull incomplete — the dongle did not answer for slot 4. Nothing was changed; try again')).toMatch(/slot 4/)
  })
})
