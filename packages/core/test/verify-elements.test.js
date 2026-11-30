// verify.js: a key location also matches a report at an element of the list it names (a long fixed text kept in parts,
// a list of labels). No existing answer key has a location that a report could reach this new way, so no existing score
// changes; the new reach is shown on a small key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateData, listScenarios, RENDERERS, INSURER_IDS, PAIRED_TYPES, BILL_VARIANTS, scoreExtraction } from '../src/index.js';
import { generatePair } from '../src/generate/index.js';

// the value a claims-block path names ("claims[0].lines[1]"), or undefined
const resolve = (root, p) => p.split(/\.|(?=\[)/).reduce((v, seg) => (v == null ? undefined : seg.startsWith('[') ? v[Number(seg.slice(1, -1))] : v[seg]), root);
const locsOf = (x) => [x.fieldRef, x.lineRef, x.relatedFieldRef, x.relatedLineRef].filter((r) => typeof r === 'string' && r);

// the locations a key is meant to reach through their elements: the ABN's PRA statement, kept in parts and keyed whole
// by its layout decoy (L1 of the 0.9.0 ABN table), as the small key below shows, and the Part D EOB's stage names, a list
// keyed whole by E4 (a coverage-gap stage among them)
const KEYED_WHOLE = new Set(['abn.text.disclosure', 'part-d-eob.stage.labels']);
test('no existing key has a location a report could now reach through a list element', () => {
  let n = 0;
  const check = (k, at) => {
    const fields = Object.keys(k.documents[0].fields);
    for (const x of [...(k.errors || []), ...(k.decoys || [])]) for (const L of locsOf(x)) {
      n++;
      assert.ok(KEYED_WHOLE.has(L) || !fields.some((f) => f.startsWith(`${L}[`)), `${at}: a field is an element of ${L}`);
      // a location that names a list (in the claims block or among the fields) would now match its elements
      assert.ok(!Array.isArray(resolve({ claims: k.claims }, L)), `${at}: ${L} names a list`);
    }
  };
  for (const type of Object.keys(RENDERERS)) for (const insurer of type === 'commercial-eob' ? INSURER_IDS : [null]) for (const scenario of listScenarios(type)) for (const seed of ['1', '2', '3']) {
    const overrides = insurer ? { insurer } : {};
    check(generateData({ type, scenario, seed, overrides }).groundTruth, `${type}/${scenario}/${seed}`);
    if (PAIRED_TYPES.includes(type)) for (const bill of BILL_VARIANTS) check(generatePair({ type, scenario, seed, overrides, bill, orClean: true }).statement.groundTruth, `${type}/${scenario}/${seed}/${bill}`);
  }
  assert.ok(n > 500, `${n} locations checked`);
});

// a small key: a fixed text kept in two parts, with a decoy keyed at the whole; a list of labels with an error keyed at it
const key = () => ({
  schemaVersion: '1.8', documents: [{ id: 'k', fields: { 'abn.text.disclosure[0]': 'a', 'abn.text.disclosure[1]': 'b', 'stage.labels[0]': 'x', 'stage.labels[1]': 'y', 'abn.text.disclosureX': 'z' } }],
  errors: [{ kind: 'benefit-phase-error', fieldRef: 'stage.labels', severity: 'high', rule: 'r' }],
  decoys: [{ id: 'l1', kind: 'layout', fieldRef: 'abn.text.disclosure', rule: 'r' }],
});

test('a report at an element of a list finds the error, or flags the decoy, keyed at the list', () => {
  const e = scoreExtraction(key(), { errors: [{ kind: 'benefit-phase-error', fieldRef: 'stage.labels[1]' }] }).errors;
  assert.equal(e.found, 1);
  const d = scoreExtraction(key(), { errors: [{ kind: 'altered-standard-form', fieldRef: 'abn.text.disclosure[1]' }] }).errors;
  assert.deepEqual([d.found, d.falseAlarms, d.decoysFlagged], [0, 1, ['l1']]);
});

test('a path that only shares a prefix matches nothing', () => {
  const d = scoreExtraction(key(), { errors: [{ kind: 'altered-standard-form', fieldRef: 'abn.text.disclosureX' }] }).errors;
  assert.deepEqual([d.found, d.falseAlarms, d.decoysFlagged], [0, 1, []]);
  const e = scoreExtraction(key(), { errors: [{ kind: 'benefit-phase-error', fieldRef: 'stage.labelsX' }] }).errors;
  assert.equal(e.found, 0);
});
