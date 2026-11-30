// Scoring the five notice types against their fixture keys (verify.js, unchanged by these types): a report that flags
// a decoy's field, under any kind the key plants, scores one false alarm, lists the decoy and finds nothing; a report
// at an error's field, or at one of its related fields, or inside a row or group it is keyed at, finds it; the same
// kind at an unrelated field finds nothing. The cases the tables single out: the MA payment notice's Fast Appeal
// decoy beside M-5, and a dispute-eligibility report against the GFE's statement rather than the GFE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreExtraction } from '../src/verify.js';
import { FIELDS, SPECS, NOTICE_TYPES, fixtureKey, companionKey, decoyId } from './fixtures/new-type-keys.js';

const score = (key, errors) => scoreExtraction(key, { errors }).errors;
const within = (a, b) => a === b || b.startsWith(`${a}.`) || b.startsWith(`${a}[`);
const locs = (x) => [x.fieldRef, x.relatedFieldRef].filter(Boolean);

for (const type of NOTICE_TYPES) {
  test(`${type}: decoys score as false alarms, errors are found at their fields, the same kind elsewhere is not`, () => {
    for (const id of Object.keys(SPECS[type])) {
      const key = fixtureKey(type, id); const at = `${type} ${id}`;
      const kinds = [...new Set([...key.errors.map((e) => e.kind), 'missing-required-section', 'misstated-rights'])];
      for (const d of key.decoys) for (const where of locs(d)) for (const kind of kinds) {
        const r = score(key, [{ kind, fieldRef: where }]);
        assert.equal(r.falseAlarms, 1, `${at} ${decoyId(type, id, d)} at ${where} as ${kind}`);
        assert.deepEqual(r.decoysFlagged, [d.id], `${at} ${decoyId(type, id, d)} listed`);
        assert.equal(r.found, 0, `${at} ${decoyId(type, id, d)}: nothing found`);
      }
      key.errors.forEach((e, i) => {
        for (const where of locs(e)) {
          const r = score(key, [{ kind: e.kind, fieldRef: where }]);
          assert.equal(r.found, 1, `${at} ${SPECS[type][id].errors[i].id} at ${where}`); assert.equal(r.falseAlarms, 0);
          assert.deepEqual(r.foundRefs, [`${e.kind}@${e.fieldRef}`]);
        }
        // the same kind at a named field unrelated to every item of the key
        const items = [...key.errors, ...key.decoys].flatMap(locs);
        const away = Object.keys(key.documents[0].fields).find((f) => f.startsWith(`${type}.`) && !items.some((l) => within(l, f) || within(f, l)));
        assert.ok(away, `${at}: an unrelated field`);
        const r = score(key, [{ kind: e.kind, fieldRef: away }]);
        assert.equal(r.found, 0, `${at} ${e.kind} at ${away}`); assert.equal(r.falseAlarms, 1);
      });
    }
  });
}

test('a row or group item is found by a report on any of its cells; a cell item only by its own cell', () => {
  // the ABN's blanket notice keyed at the row, by either cell
  const abn = fixtureKey('abn', 3);
  for (const cell of FIELDS.abn.rows.cells) assert.equal(score(abn, [{ kind: 'routine-abn-prohibited', fieldRef: `abn.items[0].${cell}` }]).found, 1, cell);
  assert.equal(score(abn, [{ kind: 'routine-abn-prohibited', fieldRef: 'abn.items[1].reason' }]).found, 0, 'another row');
  // the GFE's below-threshold line decoy keyed at the row: a flag on any cell is the decoy
  const gfe = fixtureKey('gfe', 4);
  for (const cell of FIELDS.gfe.rows.cells) assert.deepEqual(score(gfe, [{ kind: 'bill-exceeds-estimate', fieldRef: `gfe.lines[1].${cell}` }]).decoysFlagged, [gfe.decoys[1].id], cell);
  assert.deepEqual(score(gfe, [{ kind: 'bill-exceeds-estimate', fieldRef: 'gfe.lines[0].expectedCharge' }]).decoysFlagged, [], 'another line');
  // Part D: the LIS copay row by any cell; the whole Out-of-Pocket group by any of its figures
  const pd = fixtureKey('part-d-eob', 11);
  for (const cell of FIELDS['part-d-eob'].rows.cells) assert.equal(score(pd, [{ kind: 'lis-copay-not-applied', fieldRef: `part-d-eob.chart1.rows[1].${cell}` }]).found, 1, cell);
  for (const f of ['oop.month', 'oop.ytd', 'oop.stageTable']) assert.equal(score(pd, [{ kind: 'troop-miscount', fieldRef: `part-d-eob.${f}` }]).found, 1, f);
  // a list keyed whole (Part D's stage labels) by any label; the ABN's PRA statement decoy by any part
  const pd12 = fixtureKey('part-d-eob', 12);
  for (const i of [0, 1, 2, 3]) assert.equal(score(pd12, [{ kind: 'benefit-phase-error', fieldRef: `part-d-eob.stage.labels[${i}]` }]).found, 1, `label ${i}`);
  assert.deepEqual(score(abn, [{ kind: 'altered-standard-form', fieldRef: 'abn.text.disclosure[1]' }]).decoysFlagged, [abn.decoys.find((d) => d.kind === 'abn-small-disclosure').id]);
  assert.deepEqual(score(abn, [{ kind: 'altered-standard-form', fieldRef: 'abn.text.disclosureX' }]).decoysFlagged, [], 'a sibling name is no part');
});

test('the MA payment notice: a flag on the Fast Appeal section lists the decoy and finds no M-5', () => {
  const key = fixtureKey('ma-denial', 'S8');
  const fa = key.decoys.find((d) => d.kind === 'fast-appeal-section-on-payment');
  for (const f of ['fastAppeal', 'noFastPaymentAppeal']) {
    const r = score(key, [{ kind: 'misstated-rights', fieldRef: `ma-denial.${f}` }]);
    assert.deepEqual(r.decoysFlagged, [fa.id], f); assert.equal(r.found, 0, f); assert.equal(r.falseAlarms, 1, f);
  }
  assert.equal(score(key, [{ kind: 'misstated-rights', fieldRef: 'ma-denial.planAppealNote' }]).found, 1, 'M-5 at the plan\'s note');
});

test('the GFE\'s dispute eligibility belongs to the GFE: reported on its statement it is a false alarm', () => {
  for (const id of [1, 4]) {
    const r = score(companionKey('gfe', id), [{ kind: 'bill-exceeds-estimate', fieldRef: 'summary.totalCharges' }]);
    assert.equal(r.expected, 0); assert.equal(r.found, 0); assert.equal(r.falseAlarms, 1);
  }
  // and a report naming the statement's total on the GFE's own key is the decoy's related document, not its location
  const gfe = fixtureKey('gfe', 4);
  assert.deepEqual(score(gfe, [{ kind: 'bill-exceeds-estimate', fieldRef: 'summary.totalCharges' }]).decoysFlagged, []);
  assert.deepEqual(score(gfe, [{ kind: 'bill-exceeds-estimate', fieldRef: 'gfe.provider.totalExpected' }]).decoysFlagged, [gfe.decoys[0].id]);
});

test('no entry of a notice key is document-level: a report without a location finds nothing', () => {
  for (const type of NOTICE_TYPES) for (const id of Object.keys(SPECS[type])) {
    const key = fixtureKey(type, id);
    for (const e of key.errors) assert.equal(score(key, [{ kind: e.kind }]).found, 0, `${type} ${id} ${e.kind}`);
  }
});
