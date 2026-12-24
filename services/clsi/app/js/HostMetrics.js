// /proc/meminfo, /proc/diskstats and /proc/pressure are not namespaced, so
// reading them from inside the container reports the state of the whole
// host, including the sibling compile containers.
import fs from 'node:fs'
import logger from '@overleaf/logger'
import { prom } from '@overleaf/metrics'
import Settings from '@overleaf/settings'

const MEMINFO_PATH = '/proc/meminfo'
const PRESSURE_PATH = '/proc/pressure/memory'
const DISKSTATS_PATH = '/proc/diskstats'
const IO_PRESSURE_PATH = '/proc/pressure/io'

// Whole disks, not their partitions: nvme0n1, sda, vda.
const WHOLE_DISK = /^(nvme\d+n\d+|[sv]d[a-z]+)$/

/**
 * @param {string} content of /proc/pressure/memory
 * @return {Generator<{kind: string, value: number}>} avg10 per kind
 *   (some/full) as ratio 0..1
 */
export function* parsePressureAvg10(content) {
  for (const line of content.split('\n')) {
    const match = line.match(/^(some|full) .*\bavg10=(\d+(?:\.\d+)?)\b/)
    if (match) yield { kind: match[1], value: parseFloat(match[2]) / 100 }
  }
}

/**
 * @param {string} content of /proc/meminfo
 * @return {number|null} MemAvailable in bytes
 */
export function parseMemAvailableBytes(content) {
  const match = content.match(/^MemAvailable:\s+(\d+) kB$/m)
  if (!match) return null
  return parseInt(match[1], 10) * 1024
}

/**
 * @param {string} content of /proc/diskstats
 * @return {Generator<{device: string, reads: number, writes: number}>}
 *   reads and writes completed since boot, per whole disk
 */
export function* parseDiskOperations(content) {
  for (const line of content.split('\n')) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 8 || !WHOLE_DISK.test(fields[2])) continue
    yield {
      device: fields[2],
      reads: parseInt(fields[3], 10),
      writes: parseInt(fields[7], 10),
    }
  }
}

const warnedPaths = new Set()

// A failed read, e.g. on EMFILE, leaves the gauges at their last value.
async function readProcFile(path) {
  try {
    return await fs.promises.readFile(path, 'utf8')
  } catch (err) {
    if (!warnedPaths.has(path)) {
      warnedPaths.add(path)
      logger.warn({ err, path }, 'cannot read host metrics source')
    }
    return null
  }
}

let initialized = false

function monitor() {
  if (initialized) return
  initialized = true

  new prom.Gauge({
    name: 'clsi_host_memory_available_bytes',
    help: 'MemAvailable of the host from /proc/meminfo',
    async collect() {
      const content = await readProcFile(MEMINFO_PATH)
      const bytes = content == null ? null : parseMemAvailableBytes(content)
      if (bytes != null) this.set(bytes)
    },
  })

  new prom.Gauge({
    name: 'clsi_host_memory_pressure_avg10_ratio',
    help: 'Memory pressure (PSI) of the host over 10s from /proc/pressure/memory',
    labelNames: ['kind'],
    async collect() {
      const content = await readProcFile(PRESSURE_PATH)
      if (content == null) return
      for (const { kind, value } of parsePressureAvg10(content)) {
        this.set({ kind }, value)
      }
    },
  })

  // The kernel's own counts since boot, as is; rate() works on them.
  new prom.Gauge({
    name: 'clsi_host_disk_operations_total',
    help: 'Reads and writes completed per disk of the host from /proc/diskstats',
    labelNames: ['device', 'op'],
    async collect() {
      const content = await readProcFile(DISKSTATS_PATH)
      if (content == null) return
      for (const { device, reads, writes } of parseDiskOperations(content)) {
        this.set({ device, op: 'read' }, reads)
        this.set({ device, op: 'write' }, writes)
      }
    },
  })

  new prom.Gauge({
    name: 'clsi_host_io_pressure_avg10_ratio',
    help: 'I/O pressure (PSI) of the host over 10s from /proc/pressure/io',
    labelNames: ['kind'],
    async collect() {
      const content = await readProcFile(IO_PRESSURE_PATH)
      if (content == null) return
      for (const { kind, value } of parsePressureAvg10(content)) {
        this.set({ kind }, value)
      }
    },
  })

  if (Settings.diskIopsLimit != null) {
    new prom.Gauge({
      name: 'clsi_host_disk_iops_limit',
      help: 'Provisioned IOPS of the boot disk, from DISK_IOPS_LIMIT',
    }).set(Settings.diskIopsLimit)
  }
}

export default { monitor }
