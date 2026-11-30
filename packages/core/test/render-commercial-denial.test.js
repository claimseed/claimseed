// The ERISA denial letter as printed: in each insurer's family every element the answer key records is on the page,
// word for word, and nothing the key leaves out (null) prints its label; a post-service letter's EOB is rendered beside
// it with its own marks; the page plan never clips (the fit check refuses an overfull page, and the plan is redone).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { execFileSync } from 'child_process';
import { render } from '../src/index.js';
import { launchBrowser, findChrome } from '../src/browser.js';
import { TEXT } from '../src/generate/commercial-denial.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser; let dir;
before(async () => { if (!skip) { browser = await launchBrowser(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-denial-')); } });
after(async () => { if (browser) await browser.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const textOf = (bytes) => { const p = path.join(dir, `t-${Math.random().toString(36).slice(2)}.pdf`); fs.writeFileSync(p, bytes); return flat(execFileSync('pdftotext', ['-raw', p, '-'], { encoding: 'utf-8' })); };

// seeds s4 and s5 draw insurer a, s1 and s2 insurer b
const CASES = [['post-extension-mismatch', 's4'], ['final-pre-rights', 's5'], ['final-post-missing', 's1'], ['pre-late-rights', 's2']];
test('every printed element is on the page word for word, and a left-out element prints no label', { skip, timeout: 600000 }, async () => {
  for (const [scenario, seed] of CASES) {
    const r = await render({ type: 'commercial-denial', scenario, seed, outDir: fs.mkdtempSync(path.join(dir, 'r-')), browser });
    const text = textOf(r.bytes); const fields = r.groundTruth.documents[0].fields; const at = `${scenario} ${seed}`;
    assert.ok(r.groundTruth.documents[0].pages >= 2, at);
    for (const [k, v] of Object.entries(fields)) {
      if (!k.startsWith('commercial-denial.') || v === null) continue;
      for (const line of String(v).split('\n')) assert.ok(text.includes(flat(line)), `${at}: ${k} is printed`);
    }
    const label = { rightToSue: TEXT.labels.rightToSue, documentAccess: TEXT.labels.documentAccess, decisionDiscussion: TEXT.labels.decisionDiscussion, planProvision: TEXT.labels.planProvision, internalRule: TEXT.labels.internalRule };
    for (const [k, l] of Object.entries(label)) if (fields[`commercial-denial.${k}`] === null) assert.ok(!text.includes(`${l} `) && !text.endsWith(l), `${at}: no label for the absent ${k}`);
    if (scenario.startsWith('post-')) {
      assert.equal(r.companions.length, 1); const c = r.companions[0];
      assert.equal(c.type, 'commercial-eob'); assert.ok(textOf(c.bytes).includes(fields['commercial-denial.claimNumber']), `${at}: the EOB prints the letter's claim`);
    } else assert.equal(r.companions, undefined, at);
  }
});
