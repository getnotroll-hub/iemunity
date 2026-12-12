import { describe, it, expect } from 'vitest'
import { isPrivateAddress } from '../src/main/net'

describe('isPrivateAddress', () => {
  it('rejects private, loopback, link-local, CGNAT and multicast IPv4', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.10', '169.254.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '192.0.0.8'])
      expect(isPrivateAddress(ip), ip).toBe(true)
  })
  it('accepts public IPv4', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.63.0.1', '104.21.0.9'])
      expect(isPrivateAddress(ip), ip).toBe(false)
  })
  it('rejects loopback, unique-local, link-local, multicast and mapped private IPv6', () => {
    for (const ip of ['::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:192.168.0.5', '::ffff:127.0.0.1'])
      expect(isPrivateAddress(ip), ip).toBe(true)
  })
  it('accepts public IPv6 and mapped public IPv4', () => {
    expect(isPrivateAddress('2606:4700:4700::1111')).toBe(false)
    expect(isPrivateAddress('::ffff:8.8.8.8')).toBe(false)
  })
  it('treats anything unrecognised as unsafe', () => {
    expect(isPrivateAddress('')).toBe(true)
    expect(isPrivateAddress('not-an-ip')).toBe(true)
  })
})

describe('isPrivateAddress: IPv6 and embedded IPv4 (review findings)', () => {
  it('blocks NAT64, 6to4, Teredo, documentation and IPv4-compatible forms', () => {
    for (const ip of ['64:ff9b::1.2.3.4', '64:ff9b::808:808', '64:ff9b:1::1', '2002::1', '2002:c0a8:101::1', '2001::1', '2001:db8::1', '::1.2.3.4', '100::1', '3fff::1', '4000::1', '8000::1'])
      expect(isPrivateAddress(ip), ip).toBe(true)
  })
  it('blocks mapped private IPv4 and allows mapped public IPv4', () => {
    expect(isPrivateAddress('::ffff:10.0.0.5')).toBe(true)
    expect(isPrivateAddress('::ffff:169.254.169.254')).toBe(true)
    expect(isPrivateAddress('::ffff:8.8.4.4')).toBe(false)
  })
  it('allows ordinary global unicast IPv6', () => {
    expect(isPrivateAddress('2606:4700::1111')).toBe(false)
    expect(isPrivateAddress('2001:4860:4860::8888')).toBe(false)
    expect(isPrivateAddress('2a00:1450:4001::200e')).toBe(false)
  })
})
