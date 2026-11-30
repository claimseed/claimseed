// The MSN beside an advance notice, built on fixture claims through partBDocument: each line's modifiers in the code
// cell, its outcome (GA denied or paid, GZ, GY) with the CMS message it prints, the deductible taken by the next
// approved line, and the MSN type's own key entries (coverage-denial at info on the GA-denied and GY lines only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { partBDocument, loadScenario } from '../src/generate/index.js';
import { makeRng } from '../src/generate/rng.js';
import { makePlace, makeBeneficiary } from '../src/generate/entities.js';
import { makeEncounters, serviceLine, service } from '../src/generate/encounter.js';
import { adjudicatePartB, ANNUAL } from '../src/generate/rules.js';
import { markOutcomes, OUTCOMES } from '../src/generate/msn-companion.js';
import { asCompanion } from '../src/companions.js';
import { RENDERERS } from '../src/layouts.js';
import { printHooks } from '../src/browser.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const validate = (() => { const a = new Ajv2020({ allErrors: true, strict: false }); addFormats(a); return a.compile(JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'))); })();
const stock = JSON.parse(fs.readFileSync(path.join(here, '../data/msn/stock-content.json'), 'utf-8'));
const MSG = Object.assign({}, ...Object.values(stock.cms));
const DED = ANNUAL.years['2026'].partB.deductible;

// four claims: therapy GA-denied first (before any approved line), then a visit (GA-paid) with a biopsy GA-denied,
// therapy GZ, and an eye exam with a refraction under GY
function build({ seed = 'companion', metBefore = DED - 50 } = {}) {
  const sc = { ...loadScenario('msn', 'baseline-clean'), claimCount: 4, claimShapes: ['PT', 'DERM', 'PT', 'OPH'], deductibleMetBefore: metBefore };
  const rng = makeRng(seed, 'msn', 'companion-fixture'); const place = makePlace(rng);
  const beneficiary = makeBeneficiary(rng, place, {});
  const claims = makeEncounters(rng, place, { claimCount: 4, claimShapes: sc.claimShapes, periodStart: sc.period.start, periodEnd: sc.period.end });
  claims[3].lines.push(serviceLine(service('92015'), claims[3].dateOfService));
  markOutcomes(claims, [{ claim: 0, line: 0, outcome: 'ga-denied' }, { claim: 1, line: 0, outcome: 'ga-paid' }, { claim: 1, line: 1, outcome: 'ga-denied' },
    { claim: 2, line: 0, outcome: 'gz' }, { claim: 3, line: 1, outcome: 'gy' }]);
  return partBDocument({ type: 'msn', scenario: 'baseline-clean', sc, seed, rng, beneficiary, claims, companion: true });
}
const line = (d, c, l) => d.claims[c].lineItems[l];
const noteOf = (d, item) => item.noteLetters.map((x) => d.notes.find((n) => n.letter === x));

test('modifiers print in the code cell; each outcome prints its line and its CMS message', () => {
  const { data } = build();
  assert.deepEqual([line(data, 0, 0), line(data, 1, 1), line(data, 2, 0), line(data, 3, 1), line(data, 1, 0)].map((i) => i.cptCode),
    ['97110-GPGA', '11102-GA', '97110-GPGZ', '92015-GYGX', `${line(data, 1, 0).cptCode.split('-')[0]}-GA`]);
  for (const [c, l] of [[0, 0], [1, 1]]) {   // GA denied: NO, nothing approved, the charge billable, the lead-in and 15.4
    const i = line(data, c, l);
    assert.equal(i.serviceApproved, 'NO'); assert.equal(i.medicareApprovedAmount, 0); assert.equal(i.amountMedicarePaid, 0); assert.equal(i.maxYouMayBeBilled, i.amountProviderCharged);
    assert.deepEqual(noteOf(data, i).map((n) => [n.lead, n.text]), [[MSG.deniedLead, MSG['15.4']]]);
  }
  const gz = line(data, 2, 0);
  assert.equal(gz.serviceApproved, 'NO'); assert.equal(gz.maxYouMayBeBilled, 0); assert.deepEqual(noteOf(data, gz).map((n) => n.text), [MSG['8.81']]);
  const gy = line(data, 3, 1);
  assert.equal(gy.serviceApproved, 'NO'); assert.equal(gy.medicareApprovedAmount, 0); assert.equal(gy.maxYouMayBeBilled, gy.amountProviderCharged);
  assert.ok(gy.amountProviderCharged > 0 && Number.isFinite(gy.amountProviderCharged), 'priced from its charge base');
  assert.deepEqual(noteOf(data, gy).map((n) => n.text), [MSG['16.10']]);
  assert.ok(!JSON.stringify(data).includes('NaN'));
  assert.equal(data.summary.allServicesApproved, 'NO'); assert.equal(data.summary.deniedCount, 4);
  // one note per message, the lead-in only on 15.4's, and no paraphrase beside CMS's texts
  assert.equal(data.notes.filter((n) => n.lead).length, 1);
  for (const n of data.notes) assert.ok(Object.values(MSG).includes(n.text) || /^\(\$[\d,]+\.\d\d\) of this approved amount/.test(n.text), `not a CMS text: ${n.text}`);
});

test('the deductible is taken by the next approved line, and prints 37.2 with its amount or 37.1, never a paraphrase', () => {
  const part = build();   // 50.00 left: the GA-paid visit (the first approved line) takes it in part
  const visit = line(part.data, 1, 0); const k = part.groundTruth.claims;
  assert.equal(k[0].lines[0].toDeductible, 0, 'the denied line before it takes none');
  assert.equal(k[1].lines[0].toDeductible, 50);
  assert.deepEqual(noteOf(part.data, visit).map((n) => n.text), [MSG['37.2'].replace('{amount}', '$50.00')]);
  const whole = build({ metBefore: 0 });   // the whole approved amount of the visit goes to the deductible
  const v = line(whole.data, 1, 0);
  assert.equal(whole.groundTruth.claims[1].lines[0].toDeductible, v.medicareApprovedAmount);
  assert.deepEqual(noteOf(whole.data, v).map((n) => n.text), [MSG['37.1']]);
  const met = build({ metBefore: DED });   // nothing left: no deductible note at all
  assert.deepEqual(noteOf(met.data, line(met.data, 1, 0)), []);
  assert.ok(!met.data.notes.some((n) => /deductible/.test(n.text)));
});

test('the companion\'s key: coverage-denial at info on the GA-denied and GY lines only, valid as a 1.8 MSN companion', () => {
  const { groundTruth } = build();
  assert.deepEqual(groundTruth.errors.map((e) => [e.kind, e.severity, e.lineRef, e.fieldRef]),
    [['coverage-denial', 'info', 'claims[0].lines[0]', 'claims[0].lineItems[0]'], ['coverage-denial', 'info', 'claims[1].lines[1]', 'claims[1].lineItems[1]'],
      ['coverage-denial', 'info', 'claims[3].lines[1]', 'claims[3].lineItems[1]']]);
  assert.deepEqual(groundTruth.decoys, []);
  const gy = groundTruth.errors[2]; assert.match(gy.rule, /1862\(a\)\(7\)/);
  assert.equal(groundTruth.claims[2].lines[0].patientMayBeBilled, 0, 'GZ: nothing billable');
  const c = asCompanion(groundTruth);
  assert.ok(validate(c), JSON.stringify(validate.errors));
  for (const l of groundTruth.claims.flatMap((x) => x.lines)) for (const v of Object.values(l)) assert.ok(!(typeof v === 'number' && !Number.isFinite(v)));
});

test('an MSN without the companion option is unchanged by the marks it does not have, and refuses what it cannot print', () => {
  assert.throws(() => partBDocument({ type: 'hmo-eob', scenario: 'baseline-clean', sc: loadScenario('hmo-eob', 'baseline-clean'), seed: 's', rng: makeRng('s'), beneficiary: {}, claims: [], companion: true }), /MSN only/);
  // a never-covered service on an ordinary line has no price
  const rng = makeRng('n'); const l = serviceLine(service('92015'), '2026-06-01');
  assert.throws(() => adjudicatePartB([{ lines: [l] }], { year: 2026, rng }), /no allowed amount/);
  assert.equal(service('92015').allowed, null); assert.equal(service('92015').weight, 0);
});

test('markOutcomes refuses an outcome a line cannot carry', () => {
  const enc = () => [{ lines: [serviceLine(service('97110'), '2026-06-01', 2), serviceLine(service('11102'), '2026-06-01'), serviceLine(service('92015'), '2026-06-01')] }];
  const bad = [[{ claim: 0, line: 0, outcome: 'ga-paid' }, 'therapy'], [{ claim: 0, line: 0, outcome: 'gy' }, 'GY'], [{ claim: 0, line: 1, outcome: 'gy' }, 'GY'],
    [{ claim: 0, line: 2, outcome: 'ga-denied' }, 'GY'], [{ claim: 0, line: 1, outcome: 'gx' }, 'unknown'], [{ claim: 1, line: 0, outcome: 'gz' }, 'no such']];
  for (const [m, re] of bad) assert.throws(() => markOutcomes(enc(), [m]), new RegExp(re), JSON.stringify(m));
  assert.throws(() => markOutcomes(enc(), [{ claim: 0, line: 1, outcome: 'gz' }, { claim: 0, line: 1, outcome: 'ga-denied' }]), /twice/);
  const e = markOutcomes(enc(), [{ claim: 0, line: 0, outcome: 'gz' }, { claim: 0, line: 1, outcome: 'ga-paid' }, { claim: 0, line: 2, outcome: 'gy' }])[0].lines;
  assert.deepEqual(e.map((x) => [x.modifiers, x.preDenied ?? null]), [[['GP', 'GZ'], { liable: false }], [['GA'], null], [['GY', 'GX'], { liable: true }]]);
  assert.deepEqual(OUTCOMES, ['ga-denied', 'ga-paid', 'gz', 'gy']);
});

test('the page prints the bold lead-in before 15.4 (capture mode, no browser)', async () => {
  const { data } = build();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-msn-comp-')); const parts = [];
  const quiet = console.log; console.log = () => {};
  printHooks.capture = (html) => parts.push(html);
  try { await RENDERERS.msn(data, stock, work, { title: 't', band: 'b' }); } finally { printHooks.capture = null; console.log = quiet; fs.rmSync(work, { recursive: true, force: true }); }
  const html = parts.join('\n');
  assert.ok(html.includes(`<b>${MSG.deniedLead}</b> ${MSG['15.4']}`), 'lead-in in bold, then 15.4');
  for (const code of ['97110-GPGA', '11102-GA', '97110-GPGZ', '92015-GYGX']) assert.ok(html.includes(`(${code})`), code);
  assert.ok(html.includes(MSG['16.10']) && html.includes('If the provider knew Medicare would not pay'));
});
