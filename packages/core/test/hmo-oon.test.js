// The MA EOB line a payment denial notice accompanies: an HMO claim from a provider outside the network, approved at
// $0 with the member liable for the whole charge (not cost sharing, so not counted toward the out-of-pocket maximum).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { generateData } from '../src/generate/index.js';
import { asCompanion } from '../src/companions.js';
import { RENDERERS } from '../src/layouts.js';
import { printHooks } from '../src/browser.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const validate = (() => { const a = new Ajv2020({ allErrors: true, strict: false }); addFormats(a); return a.compile(JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'))); })();
const stock = JSON.parse(fs.readFileSync(path.join(here, '../data/hmo-eob/stock-content.json'), 'utf-8'));
const NOTE = { text: 'fixture note', rule: 'fixture rule' };
const MSG = JSON.parse(fs.readFileSync(path.join(here, '../data/ma-operations.json'), 'utf-8')).messages;
const refused = (key) => (e) => e.message === MSG[key];
const gen = (op, extra = {}) => generateData({ type: 'hmo-eob', scenario: 'baseline-clean', seed: 'oon', overrides: { claimCount: 3, claimShapes: ['RAD', 'IM', 'DERM'], mutations: [{ op, args: { claim: 0, line: 0, note: NOTE } }], ...extra } });

test('the out-of-network line: $0 approved and paid, the whole charge billable, the network status printed', () => {
  const { data, groundTruth } = gen('ma-deny-out-of-network');
  const c = data.claims[0]; const i = c.lineItems[0];
  assert.equal(c.lineItems.length, 1);
  assert.equal(i.planApproved, 0); assert.equal(i.amountPlanPaid, 0); assert.equal(i.maxYouMayBeBilled, i.providersCharged);
  assert.equal(c.claimTotal.maxYouMayBeBilled, c.claimTotal.providersCharged); assert.equal(c.claimTotal.amountPlanPaid, 0);
  assert.equal(c.networkStatus, stock.claims.outOfNetworkStatus); assert.equal(data.claims[1].networkStatus, 'Plan provider');
  const k = groundTruth.claims[0].lines[0];
  assert.deepEqual([k.approved, k.allowed, k.paid, k.nonCovered, k.patientMayBeBilled], [false, 0, 0, i.providersCharged, i.providersCharged]);
  assert.deepEqual(groundTruth.errors.map((e) => [e.kind, e.severity, e.lineRef, e.fieldRef, e.rule]), [['coverage-denial', 'info', 'claims[0].lines[0]', 'claims[0].lineItems[0]', NOTE.rule]]);
  assert.ok(validate(groundTruth), JSON.stringify(validate.errors));
  assert.ok(validate(asCompanion(groundTruth)), JSON.stringify(validate.errors));
});

test('the liability takes nothing from the out-of-pocket maximum; the year to date holds the month', () => {
  const oon = gen('ma-deny-out-of-network').data; const harmless = gen('ma-deny-line').data;
  // an in-network denial (the member held harmless) and the out-of-network one leave the same out-of-pocket total
  assert.equal(oon.financialSummary.oopUsed, harmless.financialSummary.oopUsed);
  const f = oon.financialSummary;
  for (const k of ['providersCharged', 'planApproved', 'amountPlanPaid', 'maxYouMayBeBilled']) assert.ok(f.ytd[k] >= f.monthly[k], k);
  assert.ok(f.monthly.maxYouMayBeBilled >= oon.claims[0].lineItems[0].maxYouMayBeBilled);
  assert.equal(f.ytd.maxYouMayBeBilled, harmless.financialSummary.ytd.maxYouMayBeBilled + oon.claims[0].lineItems[0].maxYouMayBeBilled);
});

test('refused on the PPO EOB, on a claim of two lines, on a taken line and without a note', () => {
  assert.throws(() => generateData({ type: 'ppo-eob', scenario: 'baseline-clean', seed: 'oon', overrides: { claimCount: 1, claimShapes: ['RAD'], mutations: [{ op: 'ma-deny-out-of-network', args: { claim: 0, note: NOTE } }] } }), refused('oonHmoOnly'));
  assert.throws(() => generateData({ type: 'hmo-eob', scenario: 'baseline-clean', seed: 'oon', overrides: { claimCount: 1, claimShapes: ['DERM'], mutations: [{ op: 'ma-deny-out-of-network', args: { claim: 0, note: NOTE } }] } }), refused('oonOneLine'));
  assert.throws(() => gen('ma-deny-out-of-network', { mutations: [{ op: 'ma-deny-line', args: { claim: 0, line: 0, note: NOTE } }, { op: 'ma-deny-out-of-network', args: { claim: 0, note: NOTE } }] }), /already carries/);
  assert.throws(() => gen('ma-deny-out-of-network', { mutations: [{ op: 'ma-deny-out-of-network', args: { claim: 0 } }] }), refused('oonNeedsNote'));
  assert.throws(() => gen('ma-deny-out-of-network', { mutations: [{ op: 'ma-deny-out-of-network', args: { claim: 0, note: { text: 'x'.repeat(501) } } }] }), refused('oonNoteTooLong'));
  assert.throws(() => gen('ma-deny-out-of-network', { mutations: [{ op: 'ma-deny-out-of-network', args: { claim: 9, note: NOTE } }] }), /does not exist/);
});

test('the page prints the status, the charge as the most the member may be billed, and the note (capture mode)', async () => {
  const { data } = gen('ma-deny-out-of-network');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-oon-')); const parts = [];
  const quiet = console.log; console.log = () => {};
  printHooks.capture = (html) => parts.push(html);
  try { await RENDERERS['hmo-eob'](data, stock, work, { title: 't', band: 'b' }); } finally { printHooks.capture = null; console.log = quiet; fs.rmSync(work, { recursive: true, force: true }); }
  const html = parts.join('\n');
  assert.ok(html.includes(stock.claims.outOfNetworkStatus), 'network status');
  assert.ok(html.includes(NOTE.text), 'the denial note');
  const charge = data.claims[0].lineItems[0].providersCharged.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  assert.ok(html.split(charge).length - 1 >= 2, 'the charge printed as charged and as billable');
});
