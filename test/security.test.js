import { describe, it, expect } from 'vitest'
import { allowPermission, readLimited } from '../src/main/net'

describe('permission policy', () => {
  it('grants only what the app uses', () => {
    for (const p of ['hid', 'serial', 'clipboard-sanitized-write']) expect(allowPermission(p, 'request')).toBe(true)
    expect(allowPermission('media', 'check')).toBe(true) // nama peranti audio
    for (const p of ['media', 'geolocation', 'notifications', 'midi', 'openExternal', 'clipboard-read']) expect(allowPermission(p, 'request')).toBe(false)
  })
})

describe('size limit on imported URLs', () => {
  const res = (chunks) => new Response(new ReadableStream({ start (c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close() } }))
  it('returns small files whole and refuses big ones', async () => {
    expect(await readLimited(res(['a,', 'b']), 10)).toBe('a,b')
    await expect(readLimited(res(['123456', '789012']), 10)).rejects.toThrow(/too large/)
  })
})
