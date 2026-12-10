/**
 * Network guard for user-supplied server URLs (git*-sync PAT registration).
 *
 * Users can register their own git servers; without a guard that is an SSRF
 * primitive: our server would issue requests to — and send the registrant's
 * PAT to — any host they name, including loopback, RFC 1918, link-local
 * (cloud metadata 169.254.169.254), CGNAT, and internal-only hostnames.
 * This guard blocks private/reserved addresses at registration time:
 * IP literals are range-checked, hostnames are DNS-resolved and EVERY resolved
 * address is checked.
 *
 * Residual risk (accepted by design): DNS rebinding — a hostname that passes
 * the check can later re-resolve to a blocked address; the guard validates at
 * registration only. Admin escape hatch: GIT_SYNC_ALLOW_PRIVATE_SERVERS=true
 * disables the check entirely (e2e mock servers, deliberate private setups).
 */
import { promises as dns } from 'node:dns'
import net from 'node:net'

const ENV_ALLOW = 'GIT_SYNC_ALLOW_PRIVATE_SERVERS'

export function allowPrivateServers() {
  return process.env[ENV_ALLOW]?.toLowerCase() === 'true'
}

/** RFC 1918 + loopback + link-local + CGNAT + multicast/reserved + documentation ranges. */
export function isBlockedIPv4(ip) {
  const parts = ip.split('.')
  if (parts.length !== 4) return false
  const nums = parts.map(p => (/^\d+$/.test(p) ? Number(p) : NaN))
  if (nums.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b, c] = nums
  if (a === 0) return true // 0.0.0.0/8 — "this network" + unspecified
  if (a === 10) return true // 10/8
  if (a === 127) return true // loopback
  if (a === 169 && b === 254) return true // link-local /16 (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16/12
  if (a === 192 && b === 168) return true // 192.168/16
  if (a === 192 && b === 0) return true // 192.0.0.0/24 + 192.0.2.0/24 (TEST-NET-1)
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18/15 benchmarking
  if (a === 198 && b === 51) return true // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true // 203.0.113.0/24 (TEST-NET-3)
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT 100.64/10
  if (a >= 224 && a <= 239) return true // multicast
  if (a >= 240) return true // reserved + broadcast
  return false
}

/**
 * IPv6: unspecified (::), loopback (::1), ULA (fc00::/7), link-local
 * (fe80::/10), multicast (ff00::/8), IPv4-mapped (::ffff:a.b.c.d), the
 * NAT64 well-known prefix (64:ff9b::/32) and deprecated 6to4 (2002::/16).
 */
export function isBlockedIPv6(ip) {
  const addr = ip.toLowerCase().replace(/^\[|\]$/g, '')
  const mapped = addr.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (mapped) return isBlockedIPv4(mapped[1])
  const [head, tail] = addr.split('::')
  const headGroups = head ? head.split(':').filter(Boolean) : []
  const tailGroups = tail ? tail.split(':').filter(Boolean) : []
  if (headGroups.length + tailGroups.length > 8) return false // malformed
  if (!addr.includes('::') && headGroups.length !== 8) return false // malformed full form
  const groups = [
    ...headGroups,
    ...Array(8 - headGroups.length - tailGroups.length).fill('0'),
    ...tailGroups,
  ]
  const g0 = parseInt(groups[0] || '0', 16)
  if (groups.every(g => g === '0')) return true // ::
  if (groups.slice(0, 7).every(g => g === '0') && groups[7] === '1') return true // ::1
  // IPv4-embedded forms: the URL parser normalizes ::ffff:10.0.0.1 to its
  // hex-group form ::ffff:a00:1, so catch the embedded v4 in the LAST TWO
  // groups whenever the preceding groups are zero (::ffff:x:y mapped, or
  // ::x:y deprecated v4-compatible).
  const prefixZero = groups.slice(0, 6).every(g => g === '0')
  const mappedPrefix =
    groups.slice(0, 5).every(g => g === '0') && groups[5] === 'ffff'
  if (prefixZero || mappedPrefix) {
    const hi = parseInt(groups[6] || '0', 16)
    const lo = parseInt(groups[7] || '0', 16)
    if ([hi, lo].every(n => Number.isInteger(n) && n >= 0 && n <= 0xffff)) {
      const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
      if (isBlockedIPv4(v4)) return true
    }
  }
  if ((g0 & 0xfe00) === 0xfc00) return true // fc00::/7 ULA
  if ((g0 & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((g0 & 0xff00) === 0xff00) return true // ff00::/8 multicast
  if (groups[0] === '64' && groups[1] === 'ff9b') return true // 64:ff9b::/32 NAT64
  if (groups[0] === '2002') return true // deprecated 6to4 (embeds an IPv4 address)
  return false
}

/** True when `ip` (bare or bracketed, v4 or v6) is private/reserved. */
export function isBlockedIp(ip) {
  const bare = String(ip || '').replace(/^\[|\]$/g, '')
  if (net.isIP(bare) === 4) return isBlockedIPv4(bare)
  if (net.isIP(bare) === 6) return isBlockedIPv6(bare)
  return false
}

/**
 * Validate a user-supplied server URL against private/reserved targets.
 * Throws a plain Error with a user-presentable message; callers wrap it in
 * their module error type. No-op when GIT_SYNC_ALLOW_PRIVATE_SERVERS=true.
 */
export async function assertSafeServerUrl(urlString) {
  if (allowPrivateServers()) return
  const parsed = new URL(urlString) // caller already enforces http(s)
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (!host) throw new Error('server URL has no host')
  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('server address is private, loopback, link-local or otherwise reserved')
    }
    return
  }
  let addrs
  try {
    addrs = await dns.lookup(host, { all: true })
  } catch (err) {
    throw new Error(`server hostname "${host}" could not be resolved: ${err.code || err.message}`, { cause: err })
  }
  if (!addrs || addrs.length === 0) {
    throw new Error(`server hostname "${host}" could not be resolved`)
  }
  for (const addr of addrs) {
    if (isBlockedIp(addr.address)) {
      throw new Error(
        `server hostname "${host}" resolves to a private or reserved address (${addr.address})`
      )
    }
  }
}
