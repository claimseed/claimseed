// Default-output guard for the commercial EOB (html-guard.test.js covers the four older types): the hardened HTML of
// every template part, for every published scenario, both insurers, seeds 1-3, is hashed and compared with
// test/fixtures/html-guard-commercial.json (recorded at 51db833, 0.8.0). No browser: the render path runs in capture
// mode. CLAIMSEED_WRITE_HTML_GUARD=1 rewrites the fixture (only on purpose).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path'; import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { generateData, listScenarios, RENDERERS, INSURER_IDS } from '../src/index.js';
import { printHooks } from '../src/browser.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, 'fixtures/html-guard-commercial.json');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const TYPE = 'commercial-eob';

async function hashes() {
  const out = {};
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-guard-'));
  const quiet = console.log; console.log = () => {};
  try {
    const stock = JSON.parse(fs.readFileSync(path.join(here, `../data/${TYPE}/stock-content.json`), 'utf-8'));
    for (const scenario of listScenarios(TYPE)) for (const seed of ['1', '2', '3']) for (const insurer of INSURER_IDS) {
      const parts = []; printHooks.capture = (html) => parts.push(sha(html));
      try { await RENDERERS[TYPE](generateData({ type: TYPE, scenario, seed, overrides: { insurer } }).data, stock, work, { title: 't', band: 'b' }); } finally { printHooks.capture = null; }
      out[`${scenario}/${seed}/${insurer}`] = parts;
    }
  } finally { console.log = quiet; fs.rmSync(work, { recursive: true, force: true }); }
  return out;
}

test('every commercial EOB template part prints the same HTML as recorded (both insurers)', async () => {
  const now = await hashes();
  if (process.env.CLAIMSEED_WRITE_HTML_GUARD === '1') fs.writeFileSync(FIXTURE, JSON.stringify({ note: 'sha256 of each hardened template part; recorded at 51db833 (0.8.0)', parts: now }, null, 1) + '\n');
  const want = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8')).parts;
  assert.deepEqual(Object.keys(now).sort(), Object.keys(want).sort(), 'the same documents');
  for (const k of Object.keys(want)) assert.deepEqual(now[k], want[k], `${k}: template HTML changed`);
  assert.ok(Object.values(want).flat().length > 60, 'parts hashed');
});
