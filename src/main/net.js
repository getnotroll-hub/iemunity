// Pemeriksaan alamat rangkaian untuk laman squig.link tambahan. Pure (tiada I/O), guna net.BlockList bawaan Node.
// Hanya unicast global dibenarkan: IPv4 di luar julat khas, dan IPv6 di dalam 2000::/3 selain julat khas
// (6to4, Teredo, dokumentasi, ORCHID). IPv4 terbenam dalam IPv6 (::ffff:, ::, 64:ff9b::) diperiksa semula sebagai IPv4.
import net from 'node:net'

const v4 = new net.BlockList()
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) v4.addSubnet(addr, bits, 'ipv4')

const v6 = new net.BlockList()
// di luar 2000::/3 = ditolak (0000::/3, 4000::/2, 8000::/1)
v6.addSubnet('::', 3, 'ipv6')
v6.addSubnet('4000::', 2, 'ipv6')
v6.addSubnet('8000::', 1, 'ipv6')
// julat khas di dalam 2000::/3
v6.addSubnet('2001::', 32, 'ipv6') // Teredo
v6.addSubnet('2001:10::', 28, 'ipv6') // ORCHID
v6.addSubnet('2001:20::', 28, 'ipv6') // ORCHIDv2
v6.addSubnet('2001:db8::', 32, 'ipv6') // dokumentasi
v6.addSubnet('3fff::', 20, 'ipv6') // dokumentasi (RFC 9637)
v6.addSubnet('2002::', 16, 'ipv6') // 6to4
v6.addSubnet('64:ff9b::', 96, 'ipv6') // NAT64 (RFC 6052)
v6.addSubnet('64:ff9b:1::', 48, 'ipv6') // NAT64 lokal (RFC 8215)

export function isPrivateAddress(ip) {
  const s = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  const family = net.isIP(s)
  if (family === 4) return v4.check(s, 'ipv4')
  if (family !== 6) return true // bukan IP: anggap tidak selamat
  // IPv4 yang dipetakan (::ffff:a.b.c.d) — sambungan sebenarnya ke IPv4, jadi periksa IPv4-nya
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return isPrivateAddress(mapped[1])
  return v6.check(s, 'ipv6') // true = disekat (di luar unicast global atau julat khas)
}

// Kebenaran Chromium yang app gunakan. 'media' hanya untuk SEMAKAN (nama peranti audio), tak pernah membuka mikrofon.
const GRANTED = new Set(['hid', 'serial', 'clipboard-sanitized-write'])
export const allowPermission = (permission, kind) => GRANTED.has(permission) || (kind === 'check' && permission === 'media')

// Baca badan respons dengan had saiz (fail ukuran / EQ kecil sahaja)
export async function readLimited(res, max = 8 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.byteLength
    if (size > max) throw new Error('The file is too large to import')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf-8')
}
