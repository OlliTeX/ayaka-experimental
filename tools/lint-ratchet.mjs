#!/usr/bin/env node
// ESLint ratchet: enforces that lint debt does not REGRESS.
//
// The legacy codebase carries a known baseline of eslint findings (see
// .eslint-baseline.json). This script runs eslint, counts findings per rule,
// and fails if any rule's count exceeds the committed baseline. Reducing a
// count is allowed (and you should then refresh the baseline with --update).
//
// Usage:
//   node tools/lint-ratchet.mjs            # check against baseline
//   node tools/lint-ratchet.mjs --update   # rewrite baseline from current state
//
// CI runs the check form; it fails the build on regression.

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baselinePath = path.join(root, '.eslint-baseline.json')
const update = process.argv.includes('--update')

// Run eslint over the whole repo, JSON format, no max-warnings gate (we count).
let json
try {
  json = execFileSync(
    'yarn',
    ['eslint', '.', '--format', 'json', '--no-cache', '--no-error-on-unmatched-pattern'],
    { cwd: root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 }
  )
} catch (e) {
  // eslint exits 1 when there are findings; stdout still holds the JSON.
  json = e.stdout || ''
}

let results
try {
  results = JSON.parse(json)
} catch {
  console.error('ratchet: could not parse eslint JSON output')
  process.exit(2)
}

// Count findings per rule (errors + warnings together).
const counts = {}
for (const file of results) {
  for (const m of file.messages || []) {
    const rule = m.ruleId || '(parse-error)'
    counts[rule] = (counts[rule] || 0) + 1
  }
}

const total = Object.values(counts).reduce((a, b) => a + b, 0)

if (update) {
  const baseline = { _comment: 'eslint ratchet baseline; regenerate with: node tools/lint-ratchet.mjs --update', total, rules: counts }
  writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + '\n')
  console.log(`ratchet: baseline updated — ${total} findings across ${Object.keys(counts).length} rules`)
  process.exit(0)
}

if (!existsSync(baselinePath)) {
  console.error('ratchet: no baseline found. Run `node tools/lint-ratchet.mjs --update` to create one.')
  process.exit(2)
}

const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
const baseRules = baseline.rules || {}

// Regression = any rule count exceeds its baseline (or a new rule appears).
const regressions = []
for (const [rule, n] of Object.entries(counts)) {
  const allowed = baseRules[rule] ?? 0
  if (n > allowed) regressions.push(`  ${rule}: ${n} (baseline ${allowed}, +${n - allowed})`)
}
// Improvement = any rule count dropped below baseline (informational).
const improvements = []
for (const [rule, allowed] of Object.entries(baseRules)) {
  const n = counts[rule] || 0
  if (n < allowed) improvements.push(`  ${rule}: ${n} (baseline ${allowed}, -${allowed - n})`)
}

if (regressions.length) {
  console.error(`❌ eslint ratchet: lint debt REGRESSED on ${regressions.length} rule(s):`)
  console.error(regressions.slice(0, 40).join('\n'))
  if (regressions.length > 40) console.error(`  … and ${regressions.length - 40} more`)
  console.error('\nFix the new findings, or if intentional, refresh: node tools/lint-ratchet.mjs --update')
  process.exit(1)
}

console.log(`✅ eslint ratchet: no regression (current ${total} findings; baseline ${baseline.total}).`)
if (improvements.length) {
  console.log(`   ${improvements.length} rule(s) improved — consider refreshing the baseline: node tools/lint-ratchet.mjs --update`)
}
