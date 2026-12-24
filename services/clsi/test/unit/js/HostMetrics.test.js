import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Metrics from '@overleaf/metrics'
import Settings from '@overleaf/settings'
import HostMetrics, {
  parseDiskOperations,
  parseMemAvailableBytes,
  parsePressureAvg10,
} from '../../../app/js/HostMetrics.js'

const MEMINFO = `MemTotal:       65844712 kB
MemFree:         1234567 kB
MemAvailable:   58277856 kB
Buffers:          123456 kB
`
const PRESSURE = `some avg10=12.50 avg60=3.00 avg300=1.00 total=615405
full avg10=2.25 avg60=0.50 avg300=0.10 total=598294
`

// major minor name reads merged sectors ms writes ...
function diskstats(reads, writes) {
  return [
    `   7       0 loop0 52 0 1630 7 0 0 0 0 0 12 7 0 0 0 0 0 0`,
    ` 259       0 nvme0n1 ${reads} 120 913766 4398 ${writes} 1771 8421592 11120 0 4692 15519 0 0 0 0 0 0`,
    ` 259       1 nvme0n1p1 900 120 900000 4300 2000 1771 8421592 11100 0 4600 15400 0 0 0 0 0 0`,
    '',
  ].join('\n')
}

async function scrape(name) {
  return await Metrics.register.getSingleMetricAsString(name)
}

describe('HostMetrics', function () {
  describe('parsePressureAvg10', function () {
    it('returns some/full avg10 as ratio', function () {
      expect([...parsePressureAvg10(PRESSURE)]).to.deep.equal([
        { kind: 'some', value: 0.125 },
        { kind: 'full', value: 0.0225 },
      ])
    })
  })

  describe('parseDiskOperations', function () {
    it('returns reads and writes completed per whole disk', function () {
      expect([...parseDiskOperations(diskstats(1000, 2500))]).to.deep.equal([
        { device: 'nvme0n1', reads: 1000, writes: 2500 },
      ])
    })
  })

  describe('parseMemAvailableBytes', function () {
    it('returns MemAvailable in bytes', function () {
      expect(parseMemAvailableBytes(MEMINFO)).to.equal(58277856 * 1024)
    })
    it('returns null when missing', function () {
      expect(parseMemAvailableBytes('MemTotal: 1 kB\n')).to.equal(null)
    })
  })

  describe('collect on scrape', function () {
    let files
    beforeEach(function () {
      files = {
        '/proc/meminfo': MEMINFO,
        '/proc/pressure/memory': PRESSURE,
        '/proc/diskstats': diskstats(1000, 2500),
        '/proc/pressure/io': PRESSURE,
      }
      vi.spyOn(fs.promises, 'readFile').mockImplementation(async path => {
        if (path in files) return files[path]
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      })
      // The first monitor() registers the gauges, with the setting then.
      Settings.diskIopsLimit = 6000
      HostMetrics.monitor()
    })
    afterEach(function () {
      vi.restoreAllMocks()
    })

    it('exposes MemAvailable', async function () {
      expect(await scrape('clsi_host_memory_available_bytes')).to.include(
        `clsi_host_memory_available_bytes ${58277856 * 1024}`
      )
    })

    it('exposes memory pressure', async function () {
      const out = await scrape('clsi_host_memory_pressure_avg10_ratio')
      expect(out).to.include(
        'clsi_host_memory_pressure_avg10_ratio{kind="some"} 0.125'
      )
      expect(out).to.include(
        'clsi_host_memory_pressure_avg10_ratio{kind="full"} 0.0225'
      )
    })

    it('exposes the kernel totals of disk operations', async function () {
      const metric = 'clsi_host_disk_operations_total'
      let out = await scrape(metric)
      expect(out).to.include(`${metric}{device="nvme0n1",op="read"} 1000`)
      expect(out).to.include(`${metric}{device="nvme0n1",op="write"} 2500`)
      expect(out).not.to.include('nvme0n1p1')
      files['/proc/diskstats'] = diskstats(1300, 2600)
      out = await scrape(metric)
      expect(out).to.include(`${metric}{device="nvme0n1",op="read"} 1300`)
      expect(out).to.include(`${metric}{device="nvme0n1",op="write"} 2600`)
    })

    it('exposes I/O pressure', async function () {
      const out = await scrape('clsi_host_io_pressure_avg10_ratio')
      expect(out).to.include(
        'clsi_host_io_pressure_avg10_ratio{kind="some"} 0.125'
      )
      expect(out).to.include(
        'clsi_host_io_pressure_avg10_ratio{kind="full"} 0.0225'
      )
    })

    it('exposes the IOPS limit of the boot disk', async function () {
      expect(await scrape('clsi_host_disk_iops_limit')).to.include(
        'clsi_host_disk_iops_limit 6000'
      )
    })

    it('keeps the last value when a read fails', async function () {
      await scrape('clsi_host_memory_pressure_avg10_ratio')
      fs.promises.readFile.mockRejectedValueOnce(
        Object.assign(new Error('EMFILE'), { code: 'EMFILE' })
      )
      expect(await scrape('clsi_host_memory_pressure_avg10_ratio')).to.include(
        'clsi_host_memory_pressure_avg10_ratio{kind="some"} 0.125'
      )
    })
  })
})
