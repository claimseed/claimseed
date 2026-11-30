// Output guard for the generated data and answer keys: for every published scenario of every type at seeds 1-3 (the
// commercial EOB once per insurer), the data object and the answer key generateData returns, and the provider's
// statement each paired type makes with every bill variant (or the clean statement where a variant does not apply),
// hash to the values in test/fixtures/key-guard.json. Shared machinery added for new document types must leave every
// existing document as it was. CLAIMSEED_WRITE_KEY_GUARD=1 rewrites the fixture (only on purpose).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path'; import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { generateData, listScenarios, RENDERERS, INSURER_IDS, PAIRED_TYPES, BILL_VARIANTS } from '../src/index.js';
import { generatePair } from '../src/generate/index.js';
import { loadSet, planWithCounts } from '../src/set.js';
import { REMITTANCE_TYPES } from '../src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, 'fixtures/key-guard.json');
const sha = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const SEEDS = ['1', '2', '3'];
// the types that existed at 0.8.0, which this guard holds; a notice type added since is held by its own tests
const GUARDED = ['msn', 'itemized-bill', 'ppo-eob', 'hmo-eob', 'commercial-eob'];

function hashes() {
  const out = {};
  for (const type of Object.keys(RENDERERS).filter((t) => GUARDED.includes(t))) {
    const insurers = type === 'commercial-eob' ? INSURER_IDS : [null];
    for (const scenario of listScenarios(type)) for (const seed of SEEDS) for (const insurer of insurers) {
      const overrides = insurer ? { insurer } : {};
      const g = generateData({ type, scenario, seed, overrides });
      const at = `${type}/${scenario}/${seed}${insurer ? `/${insurer}` : ''}`;
      out[at] = [sha(g.data), sha(g.groundTruth)];
      if (PAIRED_TYPES.includes(type)) for (const bill of BILL_VARIANTS) {
        const s = generatePair({ type, scenario, seed, overrides, bill, orClean: true }).statement;
        out[`${at}/bill-${bill}`] = [sha(s.data), sha(s.groundTruth)];
      }
    }
  }
  return out;
}

test('every existing document\'s data and answer key, and every statement beside it, hash as recorded', () => {
  const now = hashes();
  if (process.env.CLAIMSEED_WRITE_KEY_GUARD === '1') fs.writeFileSync(FIXTURE, JSON.stringify({ note: 'sha256 of JSON.stringify(data) and of JSON.stringify(groundTruth); recorded at 51db833 (0.8.0)', keys: now }, null, 1) + '\n');
  const want = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8')).keys;
  assert.deepEqual(Object.keys(now).sort(), Object.keys(want).sort(), 'the same documents');
  for (const k of Object.keys(want)) assert.deepEqual(now[k], want[k], `${k}: data or answer key changed`);
  assert.ok(Object.keys(want).length > 300, 'documents hashed');
  assert.deepEqual(GUARDED.filter((t) => !Object.keys(RENDERERS).includes(t)), [], 'every guarded type still renders');
});

// the standard set's plan (its jobs, seeds, layouts, presets and counts) from a fixed salt, with and without the 835s,
// for the 0.8.0 types as recorded at 51db833 (0.8.0); the notice types added since move none of their documents
test('the standard set plans the same documents for the 0.8.0 types', () => {
  const salt = '0'.repeat(32); const std = loadSet('standard');
  const guarded = { ...std, types: std.types.filter((t) => GUARDED.includes(t.type)) };
  assert.equal(sha(planWithCounts(guarded, { salt })), '084ae278197a276d16e456862a90a93ef791e649e86486983e90c71359ee7e69');
  assert.equal(sha(planWithCounts(guarded, { salt, remittanceTypes: REMITTANCE_TYPES })), '1397946ef23f7004ddb6214f79f8e702786fdedd43a93d8bef18e416a2324d47');
  const mine = (jobs) => jobs.filter((j) => GUARDED.includes(j.type));
  assert.deepEqual(mine(planWithCounts(std, { salt, remittanceTypes: REMITTANCE_TYPES }).jobs), planWithCounts(guarded, { salt, remittanceTypes: REMITTANCE_TYPES }).jobs);
});
