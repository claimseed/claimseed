// A scan's grain is held to SCAN_NOISE (degrade.js), so the page images written beside a scanned PDF keep enough plain
// paper to measure the watermark on, to its floors: on the commercial denial whose page images fell to 9 and 12
// plain-paper tiles at the old top of the range (grain 0.034, JPEG quality 0.88), and on the densest pages of a Part D
// EOB with the grain at the cap, the JPEG at the top of its quality and no softening, the worst a seed can draw.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser, findChrome, render, degradePdf, degradationParams } from '../src/index.js';
import { markHeights } from '../src/render.js';
import { copyMarks, SCAN_NOISE } from '../src/degrade.js';
import fs from 'fs'; import path from 'path';
import { listScenarios, SCENARIOS_DIR } from '../src/generate/index.js';
import { watermarkContrast, belowFloors } from './watermark-contrast.js';

const TYPES = fs.readdirSync(SCENARIOS_DIR).filter((d) => fs.statSync(path.join(SCENARIOS_DIR, d)).isDirectory());
const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser;
before(async () => { if (!skip) browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

test('a scan copy\'s grain never passes the cap, and a copy under it keeps the grain its seed draws', () => {
  assert.equal(SCAN_NOISE, 0.027);
  let held = 0; let under = 0;
  for (const type of TYPES) for (const scenario of listScenarios(type)) for (const seed of ['s1', 's2', 's3', 'g-17', 'audit-marks']) {
    const p = degradationParams('scan', { type, scenario, seed });
    assert.ok(p.noise >= 0.01 && p.noise <= SCAN_NOISE, `${type}/${scenario}/${seed}: grain ${p.noise}`);
    if (p.noise === SCAN_NOISE) held++; else under++;
  }
  // the seed still draws from 0.01 to 0.035, so about a third of the copies are held at the cap and the rest keep theirs
  assert.ok(held > 0 && under > held, `${held} held, ${under} under the cap`);
});

async function imageTiles(doc, params) {
  const clean = await render({ ...doc, browser });
  const heights = await markHeights(clean.bytes);
  const { pdf, images } = await degradePdf(browser, clean.bytes, { preset: 'scan', params, label: 'scan grain' });
  const marks = copyMarks('scan', params, heights); const out = [];
  for (const im of images) {
    const m = await watermarkContrast(browser, pdf, im.page, { url: `data:${im.mimeType};base64,${im.data.toString('base64')}`, dpi: params.dpi }, marks[im.page - 1]);
    out.push({ page: im.page, m });
  }
  return out;
}

test('the scan copy\'s page images keep the floors with room at the cap', { skip, timeout: 600000 }, async () => {
  // the commercial denial with its seed's own settings (grain held from 0.034 to the cap; quality 0.88)
  const cd = { type: 'commercial-denial', scenario: 'post-clean', seed: 'audit-marks' };
  const own = degradationParams('scan', cd);
  assert.equal(own.noise, SCAN_NOISE); assert.equal(own.quality, 0.88);
  // the Part D EOB's six pages, the fullest of them, at the worst a seed can draw: grain at the cap, the JPEG's top
  // quality, no softening
  const pd = { type: 'part-d-eob', scenario: 'extra-help', seed: 's1' };
  const worst = { ...degradationParams('scan', pd), noise: SCAN_NOISE, quality: 0.88, blur: 0 };
  for (const [doc, params] of [[cd, own], [pd, worst]]) {
    for (const { page, m } of await imageTiles(doc, params)) {
      const what = `${doc.type}/${doc.scenario}/${doc.seed} page image ${page}`;
      assert.deepEqual(belowFloors(m, { clean: false }), [], what);
      assert.ok(m.tiles >= 40, `${what}: ${m.tiles} plain-paper tiles`);
    }
  }
});
