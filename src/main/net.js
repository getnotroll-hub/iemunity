// Pemeriksaan alamat rangkaian (fungsi tulen, boleh diuji). Dipakai untuk laman squig.link tambahan.
// Menolak: loopback, rangkaian peribadi (RFC1918), link-local, CGNAT, multicast, dan alamat tak tentu — IPv4 dan IPv6.
export function isPrivateAddress(ip) {
  const s = String(ip || '').trim().toLowerCase()
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) {
    const [a, b] = s.split('.').map(Number)
    return a === 0 || a === 10 || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)
      || (a === 100 && b >= 64 && b <= 127)
      || a >= 224
  }
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return isPrivateAddress(mapped[1])
  if (!s.includes(':')) return true // bukan IP yang dikenali: anggap tak selamat
  return s === '::' || s === '::1'
    || /^fe[89ab]/.test(s) // link-local fe80::/10
    || /^f[cd]/.test(s) // unique-local fc00::/7
    || /^ff/.test(s) // multicast
}
