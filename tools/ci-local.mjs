#!/usr/bin/env node
// ci-local.mjs — mirror the four .github/workflows/code-quality.yml gates locally
// so problems are caught before push/CI (board TODO-6faac68b).
//
// Gates (CI order):
//   1. secrets    gitleaks dir scan (blocks newly committed secrets)
//   2. lint       eslint ratchet vs .eslint-baseline.json
//   3. typecheck  tsc ratchet vs .typecheck-baseline.json
//   4. unit-tests vitest (modules/ + dense security suites) + mocha
//                 (access-token-encryptor); needs a real mongo on :27017.
//
// Usage:
//   node tools/ci-local.mjs                 # all gates
//   node tools/ci-local.mjs --skip unit-tests
//   node tools/ci-local.mjs --only secrets,lint
//   node tools/ci-local.mjs --install       # yarn install --immutable first
//
// Exit code is non-zero if any selected gate fails.

import { spawnSync } from 'node:child_process';
import { mkdirSync, chmodSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m',
};
const ok = (s) => `${C.green}${s}${C.reset}`;
const bad = (s) => `${C.red}${s}${C.reset}`;
const warn = (s) => `${C.yellow}${s}${C.reset}`;
const dim = (s) => `${C.dim}${s}${C.reset}`;

// ---- arg parsing -------------------------------------------------------
const argv = process.argv.slice(2);
let only = null;
let skip = new Set();
let doInstall = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--only') only = new Set((argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
  else if (a === '--skip') { for (const s of (argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean)) skip.add(s); }
  else if (a === '--install') doInstall = true;
  else if (a === '--help' || a === '-h') {
    process.stdout.write('usage: node tools/ci-local.mjs [--only a,b] [--skip a,b] [--install]\n');
    process.exit(0);
  } else {
    process.stderr.write(`unknown arg: ${a}\n`);
    process.exit(2);
  }
}

// ---- helpers -----------------------------------------------------------
const results = [];
function record(name, status, seconds, note) {
  results.push({ name, status, seconds, note });
}

function sh(cmd, env = {}) {
  const t0 = Date.now();
  const res = spawnSync(cmd, {
    shell: true, cwd: ROOT, stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  return { code: res.status ?? 1, seconds: (Date.now() - t0) / 1000 };
}

function gate(name, ciLabel, fn) {
  if (only && !only.has(name)) return;
  if (skip.has(name)) { record(name, 'skip', 0, 'skipped'); return; }
  process.stdout.write(`\n${C.bold}${C.cyan}▶ ${name}${C.reset} ${dim(`(CI: ${ciLabel})`)}\n`);
  const t0 = Date.now();
  let status;
  let note;
  try {
    const out = fn();
    status = out.status;
    note = out.note || '';
  } catch (e) {
    status = 'fail';
    note = String(e && e.message ? e.message : e);
  }
  const seconds = (Date.now() - t0) / 1000;
  record(name, status, seconds, note);
  const colour = status === 'pass' ? ok : status === 'skip' ? warn : bad;
  process.stdout.write(`${colour(status === 'pass' ? '✔ PASS' : status === 'skip' ? '○ SKIP' : '✘ FAIL')} ${dim(`${seconds.toFixed(1)}s`)}${note ? ' ' + dim(note) : ''}\n`);
}

// ---- gate 1: secrets (gitleaks) ----------------------------------------
gate('secrets', 'secrets job', () => {
  const r = sh('gitleaks dir . --config .gitleaks.toml --no-banner --exit-code 1');
  return { status: r.code === 0 ? 'pass' : 'fail' };
});

// ---- gate 2: lint (eslint ratchet) -------------------------------------
gate('lint', 'lint job', () => {
  const r = sh('node tools/lint-ratchet.mjs');
  return { status: r.code === 0 ? 'pass' : 'fail' };
});

// ---- gate 3: typecheck (tsc ratchet) ------------------------------------
gate('typecheck', 'typecheck job', () => {
  const r = sh('node tools/typecheck-ratchet.mjs');
  return { status: r.code === 0 ? 'pass' : 'fail' };
});

// ---- gate 4: unit tests (vitest + mocha) --------------------------------
gate('unit-tests', 'unit-tests job', () => {
  // 4a. mongo must be reachable on 127.0.0.1:27017 (CI uses a mongo:9 service;
  //     locally the test-mongo-27017 container provides it).
  // (async probe resolved synchronously via spawnSync of a tiny node -e)
  const mongoReady = spawnSync(
    'node', ['-e',
      "const net=require('net');const s=net.connect(27017,'127.0.0.1');s.on('connect',()=>{s.end();process.exit(0)});s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),3000)"],
    { stdio: 'ignore' },
  );
  if (mongoReady.status !== 0) {
    return { status: 'fail', note: 'mongo not reachable on 127.0.0.1:27017 (start test-mongo-27017 or a mongo:9)' };
  }

  // 4b. prepare /var/lib/overleaf/data (mirrors the production volume; the
  //     credential helpers auto-generate key files there). Best-effort locally.
  try { mkdirSync('/var/lib/overleaf/data', { recursive: true }); chmodSync('/var/lib/overleaf/data', 0o777); } catch { /* non-root or already present */ }

  // 4c. generate lezer grammars (git-ignored build artifacts the analyze tests
  //     import transitively).
  const gen = sh('cd services/web && yarn lezer-latex:generate');
  if (gen.code !== 0) return { status: 'fail', note: 'lezer-latex:generate failed' };

  // 4d. vitest — module suites + dense security suites (CI-parity scope).
  const vitestCmd = [
    'cd services/web &&',
    'NODE_ENV=test MONGO_CONNECTION_STRING=mongodb://127.0.0.1:27017/test-overleaf',
    'yarn vitest run modules/',
    'test/unit/src/Security/NetworkGuard.test.mjs',
    'test/unit/src/Security/TokenCipherWiring.test.mjs',
    'test/unit/src/Collaborators/AutoaddInvitedHandler.test.mjs',
    'test/unit/src/Contact/ContactManager.sequential.test.mjs',
    'test/unit/src/History/HistoryManager.sequential.test.mjs',
    'test/unit/src/Security/OneTimeTokenHandler.sequential.test.mjs',
    'test/unit/src/infrastructure/FeatureUsageRateLimiter.sequential.test.mjs',
    'test/unit/src/infrastructure/WorkbenchRateLimiter.sequential.test.mjs',
  ].join(' ');
  const vt = sh(vitestCmd);
  if (vt.code !== 0) return { status: 'fail', note: 'vitest failed' };

  // 4e. mocha — access-token-encryptor.
  const mocha = sh('yarn workspace @overleaf/access-token-encryptor run test:unit');
  if (mocha.code !== 0) return { status: 'fail', note: 'access-token-encryptor mocha failed' };

  return { status: 'pass' };
});

// ---- optional install step ------------------------------------------------
if (doInstall) {
  process.stdout.write(`\n${C.bold}${C.cyan}▶ install${C.reset} ${dim('yarn install --immutable')}\n`);
  const r = sh('yarn install --immutable');
  record('install', r.code === 0 ? 'pass' : 'fail', 0, '');
  if (r.code !== 0) {
    process.stderr.write(bad('yarn install failed; aborting.\n'));
    process.exit(1);
  }
}

// ---- summary table ------------------------------------------------------
const pad = (s, n) => String(s).padEnd(n);
process.stdout.write(`\n${C.bold}── ci-local summary ──${C.reset}\n`);
let failed = 0;
for (const r of results) {
  const mark = r.status === 'pass' ? ok('PASS') : r.status === 'skip' ? warn('SKIP') : bad('FAIL');
  process.stdout.write(`  ${pad(r.name, 14)} ${mark}  ${dim(`${r.seconds.toFixed(1)}s`)}${r.note ? '  ' + dim(r.note) : ''}\n`);
  if (r.status === 'fail') failed++;
}
const ran = results.filter((r) => r.status !== 'skip').length;
process.stdout.write(`\n${failed === 0 ? ok(`✔ all ${ran} gate(s) passed`) : bad(`✘ ${failed} gate(s) failed`)}\n`);
process.exit(failed === 0 ? 0 : 1);