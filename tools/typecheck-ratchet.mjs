#!/usr/bin/env node
// TypeScript type-check ratchet: enforces that TS debt does not REGRESS.
//
// The backend type-check (services/web/tsconfig.backend.json, noImplicitAny:true)
// carries a known baseline of errors (see .typecheck-baseline.json). This script
// runs tsc, counts errors per TS code, and fails if any code's count exceeds the
// baseline. Reducing is allowed (refresh with --update).
//
// Usage:
//   node tools/typecheck-ratchet.mjs            # check against baseline
//   node tools/typecheck-ratchet.mjs --update   # rewrite baseline

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baselinePath = path.join(root, '.typecheck-baseline.json')
const update = process.argv.includes('--update')

// Run the backend type-check. tsc exits non-zero on errors but still prints them.
let out = ''
try {
  out = execFileSync('yarn', ['type-check:backend'], {
    cwd: path.join(root, 'services/web'),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
} catch (e) {
  out = (e.stdout || '') + (e.stderr || '')
}

// Count "error TSxxxx" occurrences per code.
const counts = {}
const re = /error TS(\d+)/g
let m
while ((m = re.exec(out)) !== null) {
  const code = 'TS' + m[1]
  counts[code] = (counts[code] || 0) + 1
}
const total = Object.values(counts).reduce((a, b) => a + b, 0)

if (update) {
  const baseline = { _comment: 'tsc ratchet baseline; regenerate: node tools/typecheck-ratchet.mjs --update', total, codes: counts }
  writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + '\n')
  console.log(`typecheck ratchet: baseline updated — ${total} errors across ${Object.keys(counts).length} codes`)
  process.exit(0)
}

if (!existsSync(baselinePath)) {
  console.error('typecheck ratchet: no baseline. Run `node tools/typecheck-ratchet.mjs --update`.')
  process.exit(2)
}

const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
const baseCodes = baseline.codes || {}
const regressions = []
for (const [code, n] of Object.entries(counts)) {
  const allowed = baseCodes[code] ?? 0
  if (n > allowed) regressions.push(`  ${code}: ${n} (baseline ${allowed}, +${n - allowed})`)
}
// New codes not in baseline are regressions too.
for (const code of Object.keys(counts)) {
  if (!(code in baseCodes)) regressions.push(`  ${code}: NEW (${counts[code]} errors, not in baseline)`)
}

if (regressions.length) {
  console.error(`❌ typecheck ratchet: TS errors REGRESSED on ${regressions.length} code(s):`)
  console.error([...new Set(regressions)].slice(0, 40).join('\n'))
  console.error('\nFix the new errors, or refresh baseline: node tools/typecheck-ratchet.mjs --update')
  process.exit(1)
}
console.log(`✅ typecheck ratchet: no regression (current ${total} errors; baseline ${baseline.total}).`)
