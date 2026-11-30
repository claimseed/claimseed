// The integrated denial notice as printed: every line of every element the answer key records is on the page, word
// for word; the form's footer (its number and OMB line) is on every page, and on none when the notice leaves it out
// (M-2); a payment notice's HMO EOB is rendered beside it; the page plan never clips (the fit check refuses an overfull
// page or one that runs into the footer, and the plan is redone).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { execFileSync } from 'child_process';
import { render } from '../src/index.js';
import { generateData } from '../src/generate/index.js';
import { launchBrowser, findChrome } from '../src/browser.js';
import { CMS } from '../src/generate/ma-denial.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser; let dir;
before(async () => { if (!skip) { browser = await launchBrowser(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-idn-')); } });
after(async () => { if (browser) await browser.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const save = (bytes) => { const p = path.join(dir, `t-${Math.random().toString(36).slice(2)}.pdf`); fs.writeFileSync(p, bytes); return p; };
const textOf = (p, page) => flat(execFileSync('pdftotext', ['-raw', ...(page ? ['-f', String(page), '-l', String(page)] : []), p, '-'], { encoding: 'utf-8' }));

const CASES = [['payment-clean', 'r1'], ['service-form-altered', 'r1'], ['service-pa-late', 'r2'], ['reduction-clean', 'r3']];
test('every printed line is on the page, the footer on every page (none under M-2), the EOB beside a payment notice', { skip, timeout: 600000 }, async () => {
  for (const [scenario, seed] of CASES) {
    const r = await render({ type: 'ma-denial', scenario, seed, outDir: fs.mkdtempSync(path.join(dir, 'r-')), browser });
    const p = save(r.bytes); const text = textOf(p); const at = `${scenario} ${seed}`;
    const pages = r.groundTruth.documents[0].pages; assert.ok(pages >= 3, at);
    // every line of every element, as the generator printed it (a long text's parts are its lines joined)
    const { data } = generateData({ type: 'ma-denial', scenario, seed });
    for (const [k, v] of Object.entries(data.notice)) {
      if (v === null) continue;
      for (const line of String(v).split('\n')) assert.ok(text.includes(flat(line)), `${at}: ${k} is printed ("${line.slice(0, 40)}")`);
    }
    const footer = r.groundTruth.documents[0].fields['ma-denial.footer'];
    for (let n = 1; n <= pages; n++) {
      const t = textOf(p, n);
      assert.equal(t.includes(CMS.footerForm) && t.includes(CMS.footerOmb), footer !== null, `${at} p${n}: the footer`);
      if (footer === null) assert.ok(!t.includes('10003-NDMCP') && !t.includes('0938-0829 (Expires'), `${at} p${n}: no part of the footer`);
    }
    assert.equal(text.includes('How to ask for a Medicaid State Fair Hearing'), scenario === 'service-pa-late', at);
    if (scenario.startsWith('payment')) {
      assert.equal(r.companions.length, 1); const c = r.companions[0];
      assert.equal(c.type, 'hmo-eob'); assert.ok(textOf(save(c.bytes)).includes(data.notice.memberNumber), `${at}: the EOB is the enrollee's`);
    } else assert.equal(r.companions, undefined, at);
  }
});
