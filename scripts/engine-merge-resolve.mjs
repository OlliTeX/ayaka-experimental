#!/usr/bin/env node
// Apply the recorded per-hunk picks (doc/engine-area-picks-2026-12-24.json)
// to the three-way merge scratch in /tmp/engine3way/out.
//
// The merge scratch holds, per BOTH-class engine file, the git merge-file
// --diff3 output (conflict markers inline). This script walks each file's
// conflict blocks in order and substitutes the recorded pick:
//   "ours"    -> keep the ours side (fork HEAD)
//   "theirs"  -> keep the theirs side (upstream 6.4.1)
//   "named:x" -> substitute NAMED text (fully-known small blocks)
// Resolved files land in /tmp/engine3way/resolved/ mirroring the repo layout.
import fs from 'node:fs'
import path from 'node:path'

const REPO = '/data_1/uni_build/ayakaleaf-pro'
const picks = JSON.parse(
  fs.readFileSync(path.join(REPO, 'doc/engine-area-picks-2026-12-24.json'), 'utf8')
)

const NAMED = {
  'clsi-deps': [
    '    "minimatch": "^11.0.1",',
    '    "multer": "patch:multer@npm%3A2.5.0#~/.yarn/patches/multer-npm-2.5.0-ffc16bae32.patch",',
  ],
}

const files = Object.keys(picks).filter(k => !k.startsWith('_'))
let resolved = 0
for (const rel of files) {
  const picksForFile = picks[rel]
  if (!Array.isArray(picksForFile)) continue
  const src = path.join('/tmp/engine3way/out', rel.replaceAll('/', '_'))
  if (!fs.existsSync(src)) {
    console.error('MISSING scratch', rel)
    process.exitCode = 1
    continue
  }
  const lines = fs.readFileSync(src, 'utf8').split('\n')
  const out = []
  let i = 0
  let block = 0
  while (i < lines.length) {
    if (lines[i].startsWith('<<<<<<< ')) {
      // collect the block: ours / base / theirs segments
      const pick = picksForFile[block]
      if (pick === undefined) {
        console.error('NO PICK for hunk', block, 'of', rel)
        process.exitCode = 1
        i++
        continue
      }
      const text =
        pick === 'ours' || pick === 'theirs' || pick === 'both'
          ? null
          : pick.startsWith('named:')
            ? NAMED[pick.slice(6)]
            : undefined
      if (text === undefined) {
        console.error('UNKNOWN pick', pick, 'in', rel)
        process.exitCode = 1
        i++
        continue
      }
      // walk to the end marker
      let side = 'ours'
      const seg = { ours: [], base: [], theirs: [] }
      i++
      while (i < lines.length && !lines[i].startsWith('>>>>>>> ')) {
        if (lines[i].startsWith('||||||| ')) side = 'base'
        else if (lines[i].startsWith('=======')) side = 'theirs'
        else seg[side].push(lines[i])
        i++
      }
      i++ // skip >>>>>>> line
      if (text !== null && text !== undefined && Array.isArray(text)) out.push(...text)
      else if (pick === 'both') out.push(...seg.ours, ...seg.theirs)
      else if (pick === 'ours') out.push(...seg.ours)
      else if (pick === 'theirs') out.push(...seg.theirs)
      block++
    } else {
      out.push(lines[i])
      i++
    }
  }
  const dst = path.join('/tmp/engine3way/resolved', rel)
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.writeFileSync(dst, out.join('\n'))
  resolved++
}
console.log('resolved', resolved, 'of', files.length, 'files')