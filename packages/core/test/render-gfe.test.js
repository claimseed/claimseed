// The Good Faith Estimate as printed: two pages, every printed field on them word for word (amounts as money), the
// three federal contacts exactly as the model prints them, no OMB text, the separately-scheduled disclaimer directly
// above its list, a scheduled estimate's statement rendered beside it with no plan words; and the longest estimate
// the stock can make (every shape's page-1 blocks at once) still fits its two pages, so every seed does.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { execFileSync } from 'child_process';
import { render } from '../src/index.js';
import { generateData } from '../src/generate/index.js';
import { launchBrowser, findChrome } from '../src/browser.js';
import { renderGfe } from '../src/render-gfe.js';
import { TEXT, REF, SHAPES } from '../src/generate/gfe.js';
import { FACILITY_PARTS } from '../src/generate/lexicon.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser; let dir;
before(async () => { if (!skip) { browser = await launchBrowser(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-gfe-')); } });
after(async () => { if (browser) await browser.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const save = (bytes) => { const p = path.join(dir, `t-${Math.random().toString(36).slice(2)}.pdf`); fs.writeFileSync(p, bytes); return p; };
const textOf = (p, page) => flat(execFileSync('pdftotext', ['-raw', ...(page ? ['-f', String(page), '-l', String(page)] : []), p, '-'], { encoding: 'utf-8' }));
const pages = (p) => Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [p], { encoding: 'utf-8' }))[1]);
const money = (x) => `$${x.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const long = (xs) => xs.reduce((x, y) => (y.length > x.length ? y : x), '');

// a scheduled pair with a discount, the account digits and employer coverage; a missing code and charge (TBD); no dispute
// block and a list with no disclaimer; a recurring scope with the list's disclaimer and no how-to
const CASES = ['decoys-only', 'missing-line-code-and-charge', 'no-dispute-disclaimer', 'recurring-dispute-window-wrong'];
test('two pages, every printed field on them, the contacts as the model prints them, no OMB text, the statement beside a scheduled estimate', { skip, timeout: 600000 }, async () => {
  for (const scenario of CASES) {
    const r = await render({ type: 'gfe', scenario, seed: 'r1', outDir: fs.mkdtempSync(path.join(dir, 'r-')), browser });
    const p = save(r.bytes); const text = textOf(p); const f = r.groundTruth.documents[0].fields;
    assert.equal(pages(p), 2, scenario); assert.equal(f['metadata.pageCount'], 2, scenario);
    for (const [k, v] of Object.entries(f)) {
      if (v === null || k === 'metadata.pageCount') continue;
      const shown = typeof v === 'number' ? (/quantity$/.test(k) ? String(v) : money(v)) : flat(v);
      assert.ok(text.includes(shown), `${scenario}: ${k} is printed ("${shown.slice(0, 40)}")`);
    }
    assert.ok(!/\bOMB\b/.test(text), `${scenario}: no OMB text`);
    if (f['gfe.disclaimer.dispute.info']) for (const c of [REF.contacts.web, REF.contacts.email, REF.contacts.phone]) assert.ok(textOf(p, 2).includes(c), `${scenario}: ${c} unbroken on page 2`);
    if (f['gfe.separatelyScheduled.disclaimer']) {
      const p1 = textOf(p, 1); const d = p1.indexOf(flat(f['gfe.separatelyScheduled.disclaimer'])); const i = p1.indexOf(f['gfe.separatelyScheduled.items[0]']);
      assert.ok(d >= 0 && i > d, `${scenario}: the disclaimer directly above its list`);
    }
    if (r.groundTruth.notice.kind === 'scheduled') {
      assert.equal(r.companions.length, 1, scenario); const c = r.companions[0]; assert.equal(c.type, 'self-pay-statement');
      const st = textOf(save(c.bytes)); const m = c.groundTruth.documents[0].fields;
      assert.ok(st.includes(money(m['summary.totalCharges'])) && st.includes(m.patientName), scenario);
      assert.ok(!/Health Plan|Member ID|Claim Number/.test(st), `${scenario}: no plan words on the statement`);
    } else assert.equal(r.companions, undefined, scenario);
  }
});

test('the longest estimate the stock can make, every shape\'s page-1 blocks at once, fits its two pages', { skip, timeout: 120000 }, async () => {
  // a recurring estimate with care scheduled separately (psychotherapy) given three lines, the most any shape has, each
  // with the longest description, and every other field at its longest: whatever a real estimate prints is no longer
  const D = TEXT.disclaimers; const E = TEXT.errorVariants; const prefix = long(FACILITY_PARTS.prefix);
  const { data } = generateData({ type: 'gfe', scenario: 'recurring-dispute-window-wrong', seed: 'worst', overrides: { mutations: [], decoys: [{ op: 'D12' }, { op: 'D14' }, { op: 'D18' }, { op: 'D21' }] } });
  const f = data.gfe; const ST = TEXT.shapes.psychotherapy;
  const allLines = Object.values(TEXT.shapes).flatMap((x) => Object.values(x.lines)); const desc = long(allLines);
  for (let j = 0; j < Math.max(...Object.values(SHAPES).map((x) => x.lines.length)); j++) {
    Object.assign(f, { [`lines[${j}].description`]: desc, [`lines[${j}].serviceCode`]: 'HCPCS J3301', [`lines[${j}].diagnosisCode`]: long(Object.values(REF.diagnosisCodes.codes)),
      [`lines[${j}].quantity`]: 888, [`lines[${j}].standardCharge`]: 88888.88, [`lines[${j}].expectedCharge`]: 88888.88 });
  }
  f['provider.name'] = long(Object.values(TEXT.shapes).flatMap((x) => x.names)).replace('{prefix}', prefix); f['provider.type'] = long(Object.values(TEXT.shapes).map((x) => x.providerType));
  f.primaryService = long(Object.values(TEXT.shapes).map((x) => x.primaryService));
  f.delivery = long(Object.values(TEXT.delivery)); f.patientCoverage = long(Object.values(TEXT.coverage));
  f['provider.contact'] = TEXT.contactLine.replace('{phone}', '000-555-0100').replace('{email}', TEXT.contactEmail.replace('{prefix}', prefix.toLowerCase()));
  f['provider.totalExpected'] = 888888.88;
  f.recurringScope = TEXT.recurring.replace('{count}', '888').replace('{frequency}', long(Object.values(TEXT.frequencies))).replace('{start}', '12/28/2026').replace('{end}', '12/28/2027');
  const sep = Object.values(TEXT.shapes).filter((x) => x.separate);
  Object.assign(f, { 'separatelyScheduled.items[0]': long(sep.map((x) => x.separate.item)), 'separatelyScheduled.howToObtain': long(sep.map((x) => x.separate.howToObtain)),
    'disclaimer.dispute.threshold': long([D.dispute.threshold.replace('{amount}', '$400.00'), E.thresholdPercent.replace('{percent}', '10'), E.thresholdCombined.replace('{amount}', '$400.00')]),
    'disclaimer.dispute.window': long([D.dispute.window, D.dispute.windowFromBillDate]).replace('{days}', '120'),
    'disclaimer.notContract': long([D.notContract, E.notContractBinding, E.notContractMustUse]) });
  const p = await renderGfe(data, TEXT, fs.mkdtempSync(path.join(dir, 'w-')), { band: 'gfe / worst', title: 'worst', browser });
  assert.equal(pages(p), 2);
  const t = textOf(p, 1); assert.ok(t.includes(f['provider.name']) && t.includes('$888,888.88') && t.includes(f['separatelyScheduled.items[0]']) && t.includes(flat(f.recurringScope)));
  assert.equal((t.match(new RegExp(desc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length, 3, 'three lines on page 1');
});
