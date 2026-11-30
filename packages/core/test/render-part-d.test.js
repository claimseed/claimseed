// The monthly Part D EOB as printed: six pages, every printed field on them word for word (amounts as money, D12's
// whole-dollar row without cents), Chart 1's rows whole on page 2, the footer and the page number on pages 2 to 6 and
// not on the cover (each gone where its error removes it), no OMB number and no brand name; and the longest month the
// stock can make still fits its six pages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { execFileSync } from 'child_process';
import { render } from '../src/index.js';
import { generateData } from '../src/generate/index.js';
import { launchBrowser, findChrome } from '../src/browser.js';
import { renderPartD } from '../src/render-part-d.js';
import { TEXT, MODEL } from '../src/generate/part-d.js';
import { findBrands } from '../scripts/lib/brand-denylist.js';
import { pdfWords } from '../scripts/lib/provenance.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser; let dir;
before(async () => { if (!skip) { browser = await launchBrowser(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-pd-')); } });
after(async () => { if (browser) await browser.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const save = (bytes) => { const p = path.join(dir, `t-${Math.random().toString(36).slice(2)}.pdf`); fs.writeFileSync(p, bytes); return p; };
const textOf = (p, page) => flat(execFileSync('pdftotext', ['-raw', ...(page ? ['-f', String(page), '-l', String(page)] : []), p, '-'], { encoding: 'utf-8' }));
const pages = (p) => Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [p], { encoding: 'utf-8' }))[1]);
const money = (x) => `$${x.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const T = 'part-d-eob';
// a value is printed when its words appear in order on the page, a cell's lines interleaved with its neighbours' at most
const printedIn = (text, value) => { const w = text.split(' '); const v = flat(value).split(' '); let i = 0;
  const eq = (a, b) => a === b || a.replace(/[,.;:)]+$/, '') === b;
  for (let s = 0; s < w.length && i < v.length; s++) { if (eq(w[s], v[i])) { const start = s; let k = i + 1; let t = s + 1; for (; k < v.length && t < w.length && t - start < 6 * v.length + 12; t++) if (eq(w[t], v[k])) k++; if (k === v.length) return true; } }
  return false; };

const CASES = ['baseline-clean', 'deductible-stage-decoys', 'stage-1-after-deductible', 'catastrophic-cost-sharing', 'extra-help', 'tricare-counted', 'chart3-out-of-step'];
test('six pages, every printed field on them, rows whole on page 2, the footer and page numbers after the cover, no OMB number or brand', { skip, timeout: 600000 }, async () => {
  for (const scenario of CASES) {
    const r = await render({ type: T, scenario, seed: 'r1', outDir: fs.mkdtempSync(path.join(dir, 'r-')), browser });
    const p = save(r.bytes); const text = textOf(p); const f = r.groundTruth.documents[0].fields; const k = r.groundTruth;
    assert.equal(pages(p), 6, scenario); assert.equal(f['metadata.pageCount'], 6, scenario);
    const whole = new Set(k.decoys.filter((d) => d.kind === 'whole-dollar-amounts').map((d) => d.fieldRef));
    for (const [key, v] of Object.entries(f)) {
      if (v === null || key === 'metadata.pageCount') continue;
      if (typeof v === 'number') {
        const row = /^(part-d-eob\.chart1\.rows\[\d+\])\./.exec(key)?.[1];
        const shown = row && whole.has(row) && Number.isInteger(v) ? `$${v.toLocaleString('en-US')}` : money(v);
        assert.ok(text.includes(shown), `${scenario}: ${key} is printed (${shown})`); continue;
      }
      for (const line of String(v).split('\n')) assert.ok(text.includes(flat(line)) || printedIn(text, line), `${scenario}: ${key} is printed ("${line.slice(0, 40)}")`);
    }
    const p2 = textOf(p, 2);
    for (let j = 0; f[`${T}.chart1.rows[${j}].drug`] !== undefined; j++) for (const c of ['drug', 'rxNumber', 'pharmacy']) assert.ok(printedIn(p2, f[`${T}.chart1.rows[${j}].${c}`]), `${scenario}: row ${j} whole on page 2`);
    const cover = textOf(p, 1);
    for (let n = 2; n <= 6; n++) {
      const pg = textOf(p, n);
      assert.equal(pg.includes(`Page ${n} of 6`), f[`${T}.pageNumbers`] !== null, `${scenario}: page ${n}'s number`);
      assert.equal(pg.includes(flat(f[`${T}.footer`] ?? '\u0000')), f[`${T}.footer`] !== null, `${scenario}: page ${n}'s footer`);
    }
    if (f[`${T}.footer`]) assert.ok(!cover.includes(flat(f[`${T}.footer`])), `${scenario}: no footer on the cover`);
    assert.ok(!/Page 1 of 6/.test(cover), scenario);
    assert.ok(!/\bOMB\b|0938-1228|CMS-10453/.test(text), `${scenario}: no OMB number`);
    assert.deepEqual(findBrands(text), [], `${scenario}: no brand or labeler name`);
  }
});

test('the longest month the stock can make fits its six pages', { skip, timeout: 120000 }, async () => {
  // four rows (the most a scenario may fill) of the longest drug name and pharmacy, both payer labels, both notes, four stages, the Extra Help rider,
  // every amount at six figures
  const { data } = generateData({ type: T, scenario: 'tricare-counted', seed: 'worst', overrides: { mutations: [], decoys: [], fills: [{ drug: 'generic', tricare: true }, { drug: 'insulin', days: 30 }, { drug: 'generic', tricare: true }, { drug: 'generic', tricare: true }] } });
  const f = data[T]; const long = (xs) => xs.reduce((a, b) => (b.length > a.length ? b : a), '');
  const drug = long(Object.values(TEXT.drugNames)); const pharmacy = long(TEXT.pharmacyNames).replace('{prefix}', 'Placeholder');
  const plan = long(TEXT.planNames).replace('{prefix}', 'Placeholder');
  for (let j = 0; j < 4; j++) Object.assign(f, { [`chart1.rows[${j}].drug`]: drug, [`chart1.rows[${j}].pharmacy`]: pharmacy, [`chart1.rows[${j}].youPaid`]: 88888.88, [`chart1.rows[${j}].planPaid`]: 888888.88,
    [`chart1.rows[${j}].otherPayments`]: 88888.88, [`chart1.rows[${j}].drugPrice`]: 888888.88, [`chart1.rows[${j}].priceChange`]: '+88.8%', [`chart1.rows[${j}].otherPayer`]: TEXT.paidBy.replace('{payer}', 'Manufacturer Discount Program') });
  Object.assign(f, { planName: plan, 'chart1.totals.planPaid': 8888888.88, 'chart2.ytd.planPaid': 8888888.88, 'oop.ytd': 2099.99,
    'countsNote.chart1': `${MODEL.countsNote.replace('{amount}', '888,888.88')})`, 'countsNote.chart2Ytd': `${MODEL.countsNote.replace('{amount}', '888,888.88')})`,
    'rights.eoc': `${f['rights.eoc']}\n${MODEL.rEocLis}` });
  data._view.payers = ['TRICARE', 'Manufacturer Discount Program']; data._view.plan.sponsor = long(TEXT.sponsorNames).replace('{prefix}', 'Placeholder');
  data._view.cells.splice(2, 0, { text: TEXT.coverageGapCell.replace('{amount}', '$5,030.00') });
  Object.assign(f, { 'stage.labels[2]': TEXT.coverageGapLabel, 'stage.labels[3]': MODEL.stage3.replace('Stage 3', 'Stage 4') });
  const p = await renderPartD(data, TEXT, fs.mkdtempSync(path.join(dir, 'w-')), { band: 'part-d-eob / worst', title: 'worst', browser });
  assert.equal(pages(p), 6);
  const p2 = textOf(p, 2); assert.ok(printedIn(p2, `${drug} ${pharmacy}`) || p2.split(pharmacy).length - 1 === 4, 'four rows on page 2'); assert.ok(textOf(p, 4).includes(TEXT.coverageGapLabel));
  // the rights page, filled down to its foot by design: its last line ends inside the page's text area (0.95 in above
  // the foot of the page), above the footer; a page that overflowed would be clipped, not refused
  const body = pdfWords(p)[5].filter((w) => w.y0 < 735); const last = Math.max(...body.map((w) => w.y1));
  assert.ok(textOf(p, 6).includes(MODEL.rEocLis.split(' ').slice(0, 6).join(' ')) && last <= 792 - 0.95 * 72 + 0.5, `the rights page's last line ends at ${last} pt`);
});
