// The Advance Beneficiary Notice as printed: one page, every printed field on it word for word, the signature and date
// drawn (no text of them), a filled dot in each chosen option's circle and none in the others, a professional notice's
// MSN rendered beside it with the listed lines' modifiers; and the longest notice the stock can make (three rows of the
// longest texts, two notifiers, the billing-contact note) still fits one page, so every seed does.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { execFileSync } from 'child_process';
import { render } from '../src/index.js';
import { generateData } from '../src/generate/index.js';
import { launchBrowser, findChrome } from '../src/browser.js';
import { env, templateContext } from '../src/render.js';
import { renderAbn, abnView } from '../src/render-abn.js';
import { handDate, handSignature } from '../src/hand.js';
import { TEXT } from '../src/generate/abn.js';
import { CATALOG } from '../src/generate/encounter.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser; let dir;
before(async () => { if (!skip) { browser = await launchBrowser(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-abn-')); } });
after(async () => { if (browser) await browser.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const save = (bytes) => { const p = path.join(dir, `t-${Math.random().toString(36).slice(2)}.pdf`); fs.writeFileSync(p, bytes); return p; };
const textOf = (p) => flat(execFileSync('pdftotext', ['-raw', p, '-'], { encoding: 'utf-8' }));
const pages = (p) => Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [p], { encoding: 'utf-8' }))[1]);

const CASES = ['hospital-missing-entries', 'hospital-blanket-notice', 'hospital-reduction-two-options', 'option-2-claim-filed', 'voluntary-never-covered', 'course-started-before-notice'];
test('one page, every printed field on it, the signature and date drawn, the MSN beside a professional notice', { skip, timeout: 600000 }, async () => {
  for (const scenario of CASES) {
    const seed = 'r1'; const r = await render({ type: 'abn', scenario, seed, outDir: fs.mkdtempSync(path.join(dir, 'r-')), browser });
    const p = save(r.bytes); const text = textOf(p); const f = r.groundTruth.documents[0].fields;
    assert.equal(pages(p), 1, scenario); assert.equal(f['metadata.pageCount'], 1, scenario);
    for (const [k, v] of Object.entries(f)) {
      if (typeof v !== 'string' || k === 'abn.signature.date' || k === 'abn.options.selected') continue;   // marks drawn, not printed
      for (const line of v.split('\n')) assert.ok(text.includes(flat(line)), `${scenario}: ${k} is printed ("${line.slice(0, 40)}")`);
    }
    if (f['abn.signature.date']) assert.ok(!text.includes(f['abn.signature.date']), `${scenario}: the date is drawn, not typed`);
    for (const n of [1, 2, 3]) assert.ok(text.includes(`o Option ${n}:`), `${scenario}: the form's circle before Option ${n}`);
    if (r.groundTruth.notice.kind === 'professional') {
      assert.equal(r.companions.length, 1); const c = r.companions[0]; assert.equal(c.type, 'msn');
      const mt = textOf(save(c.bytes)); const m = c.groundTruth.documents[0].fields;
      for (const k of Object.keys(m).filter((x) => /lineItems\[\d+\]\.cptCode$/.test(x))) assert.ok(mt.includes(`(${m[k]})`), `${scenario}: the MSN prints ${m[k]}`);
    } else assert.equal(r.companions, undefined, scenario);
  }
});

test('the options: the form\'s Courier "o" for each circle, a filled dot in each chosen one; the hand strokes are paths, never text, and repeatable', () => {
  for (const [scenario, dots] of [['hospital-clean', 1], ['hospital-reduction-two-options', 2], ['voluntary-never-covered', 0], ['option-2-claim-filed', 1]]) {
    const { data } = generateData({ type: 'abn', scenario, seed: 'dots' });
    const html = env.render('abn/notice.html', templateContext({}, TEXT, { _d: { ...abnView(data, TEXT), compact: false } }));
    assert.equal((html.match(/<span class="circ( on)?">o<\/span>/g) || []).length, 3, scenario);
    assert.equal((html.match(/<span class="circ on">/g) || []).length, dots, scenario);
    assert.equal(html.includes('<path d='), data.abn['signature.signer'] === true, `${scenario}: the strokes exactly when signed`);
  }
  const a = handDate('06/14/2026', 'x'); const b = handDate('06/14/2026', 'x'); const c = handDate('06/14/2026', 'y');
  assert.equal(a.paths, b.paths); assert.notEqual(a.paths, c.paths);
  assert.ok(!/<text|06|2026/.test(a.paths.replace(/<path d="[^"]*"/g, '')), 'no text in the drawn date');
  assert.notEqual(handSignature('x').paths, handSignature('y').paths); assert.ok(!/<text/.test(handSignature('x').paths));
  assert.throws(() => handDate('June 14', 'x'), /digits and slashes/);
});

test('the longest notice the stock can print fits one page', { skip, timeout: 120000 }, async () => {
  const { data } = generateData({ type: 'abn', scenario: 'option-2-claim-filed', seed: 'worst' });
  const f = data.abn; const long = (xs) => xs.reduce((x, y) => (y.length > x.length ? y : x), '');
  const R = TEXT.reasons; const reason = long([...Object.values(R.notNecessary).flat(), ...R.tooFrequent.lab, ...R.therapy, ...R.therapyFrequency, ...R.neverCovered, ...R.blanket.map((x) => x.reason)]);
  const svc = long(CATALOG.services.map((s) => s.lay)); const fq = long(Object.values(TEXT.frequencies));
  const item = long([svc, TEXT.courseForm.replace('{service}', svc).replace('{frequency}', fq).replace('{duration}', TEXT.durations.months.replace('{n}', '12')),
    TEXT.reductionForms.full.replace('{service}', svc).replace('{from}', fq).replace('{to}', fq)]);
  for (let i = 0; i < 3; i++) Object.assign(f, { [`items[${i}].item`]: item, [`items[${i}].reason`]: reason, [`items[${i}].cost`]: TEXT.noEstimate });
  const nm = long(Object.values(TEXT.notifierNames).flat()).replace('{prefix}', 'Placeholder');
  Object.assign(f, { 'notifier.name': nm, 'notifier.secondName': nm, additionalInformation: TEXT.additional.billingContact.replace(/\{lab\}/g, nm).replace('{phone}', '000-555-0100') });
  // and every block as its altered copy where that is the longer
  const C = TEXT.cms['cms-r-131-2026']; const A = TEXT.altered;
  if (A.opening.join(' ').length > [C.opening1, C.opening2, C.opening3].join(' ').length) data._parts.opening = A.opening;
  if (A.whatToDoNow.join(' ').length > [C.whatHeading, C.bullet1, C.bullet2, C.bullet3].join(' ').length) data._parts.what = A.whatToDoNow;
  for (const k of ['chooseOne', 'otherInsurance']) if (A[k].length > f[`text.${k}`].length) f[`text.${k}`] = A[k];
  const out = fs.mkdtempSync(path.join(dir, 'w-'));
  const p = await renderAbn(data, TEXT, out, { band: 'abn / worst', title: 'worst', browser });
  assert.equal(pages(p), 1);
  const text = textOf(p); assert.ok(text.includes(flat(reason).split(' ').slice(0, 6).join(' ')) && text.includes(TEXT.cms['cms-r-131-2026'].footerOmb));
});
