import { describe, expect, it, afterEach } from 'vitest'
import {
  isBlockedIPv4,
  isBlockedIPv6,
  isBlockedIp,
  assertSafeServerUrl,
  allowPrivateServers,
} from '../../../../app/src/Features/Helpers/NetworkGuard.mjs'

afterEach(() => {
  delete process.env.GIT_SYNC_ALLOW_PRIVATE_SERVERS
})

// The repo's vitest bootstrap (chai-as-promised/sinon-chai interop) breaks
// vitest's expect(...).rejects matcher, so assert rejections manually.
async function expectRejection(promise, pattern) {
  let err = null
  try {
    await promise
  } catch (e) {
    err = e
  }
  expect(err, 'expected the promise to reject').toBeInstanceOf(Error)
  expect(err.message).toMatch(pattern)
}

describe('NetworkGuard.isBlockedIPv4', () => {
  it.each([
    ['0.0.0.1'],
    ['10.1.2.3'],
    ['127.0.0.1'],
    ['169.254.169.254'],
    ['172.16.0.1'],
    ['172.31.255.255'],
    ['192.168.1.1'],
    ['192.0.2.1'],
    ['198.18.0.1'],
    ['198.51.100.1'],
    ['203.0.113.1'],
    ['100.64.1.1'],
    ['100.127.255.255'],
    ['224.0.0.1'],
    ['240.0.0.1'],
    ['255.255.255.255'],
  ])('blocks %s', ip => {
    expect(isBlockedIPv4(ip)).toBe(true)
  })

  it.each([
    ['8.8.8.8'],
    ['1.1.1.1'],
    ['104.16.0.1'],
    ['172.15.255.255'],
    ['172.32.0.1'],
    ['100.128.0.1'],
    ['100.63.255.255'],
  ])('allows %s', ip => {
    expect(isBlockedIPv4(ip)).toBe(false)
  })
})

describe('NetworkGuard.isBlockedIPv6', () => {
  it.each([
    ['::'],
    ['::1'],
    ['::2'],
    ['fd12::1'],
    ['fc00::1'],
    ['fe80::1'],
    ['ff02::1'],
    ['::ffff:a00:1'],
    ['::ffff:10.0.0.1'],
    ['::ffff:c0a8:1'],
    ['2002:0a00:0001::'],
  ])('blocks %s', ip => {
    expect(isBlockedIPv6(ip)).toBe(true)
  })

  it.each([
    ['2001:4860:4860::8888'],
    ['2606:4700::1'],
  ])('allows %s', ip => {
    expect(isBlockedIPv6(ip)).toBe(false)
  })

  it('handles bracketed input via isBlockedIp', () => {
    expect(isBlockedIp('[::1]')).toBe(true)
    expect(isBlockedIp('[2001:4860:4860::8888]')).toBe(false)
    expect(isBlockedIp('127.0.0.1')).toBe(true)
    expect(isBlockedIp('8.8.8.8')).toBe(false)
  })
})

describe('NetworkGuard.assertSafeServerUrl', () => {
  it('blocks private, loopback and link-local literals', async () => {
    await expectRejection(assertSafeServerUrl('http://127.0.0.1:8080/x'), /reserved/)
    await expectRejection(assertSafeServerUrl('http://169.254.169.254/latest'), /reserved/)
    await expectRejection(assertSafeServerUrl('http://[::1]/'), /reserved/)
  })

  it('blocks hostnames that resolve to private addresses (localhost)', async () => {
    await expectRejection(assertSafeServerUrl('http://localhost:3000/'), /private|reserved/)
  })

  it('fails closed on unresolvable hostnames', async () => {
    await expectRejection(assertSafeServerUrl('http://no-such-host.invalid/'), /could not be resolved/)
  })

  it('allows public addresses', async () => {
    await expect(await assertSafeServerUrl('http://8.8.8.8')).toBeUndefined()
    await expect(await assertSafeServerUrl('http://1.1.1.1')).toBeUndefined()
  })

  it('honours the GIT_SYNC_ALLOW_PRIVATE_SERVERS escape hatch', async () => {
    expect(allowPrivateServers()).toBe(false)
    await expectRejection(assertSafeServerUrl('http://127.0.0.1'), /reserved/)
    process.env.GIT_SYNC_ALLOW_PRIVATE_SERVERS = 'true'
    expect(allowPrivateServers()).toBe(true)
    await expect(await assertSafeServerUrl('http://127.0.0.1')).toBeUndefined()
    await expect(await assertSafeServerUrl('http://169.254.169.254')).toBeUndefined()
  })
})
