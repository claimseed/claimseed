// The provider's statement to a self-pay patient, the good faith estimate's companion: it bills the claim it is
// given (patient, provider, account and lines as the estimate draws them), asks for the whole charge, names no plan,
// and keys at 1.8 with no errors or decoys. One stamped page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { PDFDocument } from 'pdf-lib';
import { assembleSelfPayStatement, selfPayKey, SELF_PAY_TYPE } from '../src/generate/self-pay-statement.js';
import { makeRng } from '../src/generate/rng.js';
import { makePlace, makeProvider } from '../src/generate/entities.js';
import { accountNumber, digits } from '../src/generate/identifiers.js';
import { COMPANION_RENDERERS, RENDERERS } from '../src/layouts.js';
import { printHooks, findChrome } from '../src/browser.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const validate = (() => { const a = new Ajv2020({ allErrors: true, strict: false }); addFormats(a); return a.compile(JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'))); })();
const stock = JSON.parse(fs.readFileSync(path.join(here, '../data/self-pay-statement/stock-content.json'), 'utf-8'));
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fromLong = (s) => { const [, m, d, y] = /^(\w+) (\d+), (\d{4})$/.exec(s); return `${y}-${String(MONTHS.indexOf(m) + 1).padStart(2, '0')}-${d.padStart(2, '0')}`; };

// a claim as the estimate's generator would hand it over
function claimOf(seed) {
  const rng = makeRng(seed, 'self-pay-fixture'); const place = makePlace(rng); const p = makeProvider(rng, place, 'DERM');
  return { patient: { name: 'Fixture Q. Patient', dob: '1971-04-09' }, provider: { name: p.name, npi: p.npi, tin: `00-${digits(rng, 7)}`, addressLines: p.addressLines, phone: p.phone },
    accountNumber: accountNumber(rng), dateOfService: '2026-06-15',
    lines: [{ code: '99213', description: 'visit', units: 1, charge: 180.25 }, { code: '17110', description: 'wart', units: 2, charge: 95.1 }, { code: '87102', description: 'lab', units: 1, charge: 42 }] };
}
const build = (seed = 'sps') => { const claim = claimOf(seed); const data = assembleSelfPayStatement({ rng: makeRng(seed, SELF_PAY_TYPE), claim }); return { claim, data, key: selfPayKey({ data, claim, seed, scenario: 'gfe.fixture', sources: [{ what: 'w', source: 's' }] }) }; };

test('the statement bills the claim as given and asks for the whole charge', () => {
  const { claim, data } = build();
  assert.deepEqual(data.lineItems.map((l) => [l.code, l.units, l.charge, l.date]), claim.lines.map((l) => [l.code, l.units, l.charge, '06/15/2026']));
  assert.equal(data.summary.totalCharges, 317.35); assert.equal(data.summary.paymentsReceived, 0); assert.equal(data.summary.balanceDue, 317.35);
  assert.deepEqual([data.providerName, data.npi, data.taxId, data.accountNumber, data.patientName, data.patientDob], [claim.provider.name, claim.provider.npi, claim.provider.tin, claim.accountNumber, claim.patient.name, '04/09/1971']);
  assert.match(data.billingPhone, /^\d{3}-555-01\d\d$/);
});

test('no plan, member ID, claim number or plan rows anywhere', () => {
  const { key } = build();
  for (const f of Object.keys(key.documents[0].fields)) assert.ok(!/plan|member|claimNumber|adjust|denied/i.test(f), f);
  for (const v of Object.values(stock.labels)) assert.ok(!/Health Plan|Member ID|Explanation of Benefits/i.test(v), v);
});

test('the statement date is 5 to 15 days after the service, over many seeds; every draw is the statement\'s own', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) { const { data } = build(`d${i}`); const d = daysBetween('2026-06-15', fromLong(data.statementDate)); assert.ok(d >= 5 && d <= 15, String(d)); seen.add(d); }
  assert.ok(seen.has(5) && seen.has(15), 'both ends reached');
  const a = build('same'); const b = build('same'); assert.deepEqual(a.data, b.data);
});

test('its key: 1.8, no errors or decoys, naming the estimate it accompanies; an incomplete claim is refused', () => {
  const { key } = build();
  assert.ok(validate(key), JSON.stringify(validate.errors));
  assert.deepEqual([key.schemaVersion, key.errors, key.decoys, key.companions], ['1.8', [], [], [{ role: 'notice', with: null }]]);
  assert.equal(key.documents[0].fields['summary.totalCharges'], 317.35);
  for (const edit of [(c) => { delete c.provider.tin; }, (c) => { c.lines = []; }, (c) => { c.lines[0].charge = 0; }, (c) => { c.lines[0].units = 1.5; }, (c) => { c.dateOfService = '2026-02-30'; }, (c) => { c.patient.dob = '1971'; }, (c) => { delete c.accountNumber; }]) {
    const c = claimOf('x'); edit(c); assert.throws(() => assembleSelfPayStatement({ rng: makeRng('x'), claim: c }), { code: 'COMPANION' });
  }
});

test('a companion renderer only: in COMPANION_RENDERERS, never a batch type; the page prints its labels and no plan words (capture mode)', async () => {
  assert.equal(typeof COMPANION_RENDERERS[SELF_PAY_TYPE], 'function'); assert.ok(!(SELF_PAY_TYPE in RENDERERS));
  assert.equal(COMPANION_RENDERERS.msn, RENDERERS.msn); assert.equal(COMPANION_RENDERERS['hmo-eob'], RENDERERS['hmo-eob']); assert.equal(COMPANION_RENDERERS['commercial-eob'], RENDERERS['commercial-eob']);
  const { data } = build(); const parts = []; const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-sps-'));
  const quiet = console.log; console.log = () => {}; printHooks.capture = (h) => parts.push(h);
  try { await COMPANION_RENDERERS[SELF_PAY_TYPE](data, stock, work, { title: 't', band: 'b' }); } finally { printHooks.capture = null; console.log = quiet; fs.rmSync(work, { recursive: true, force: true }); }
  assert.equal(parts.length, 1, 'one page');
  const html = parts[0];
  for (const k of ['title', 'totalCharges', 'balanceDue', 'dateOfBirth']) assert.ok(html.includes(stock.labels[k]), k);
  assert.ok(!/Health Plan|Member ID|Claim Number/.test(html));
  assert.ok(html.includes(data.billingPhone) && html.includes(data.accountNumber));
});

test('rendered with Chrome: one stamped page', { skip: !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI', timeout: 120000 }, async () => {
  const { data } = build(); const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-sps-r-'));
  try {
    const pdf = await COMPANION_RENDERERS[SELF_PAY_TYPE](data, stock, work, { title: 'self-pay fixture', band: 'self-pay fixture' });
    const doc = await PDFDocument.load(fs.readFileSync(pdf));
    assert.equal(doc.getPageCount(), 1);
    assert.match(doc.getSubject() || '', /synthetic specimen/);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
});
