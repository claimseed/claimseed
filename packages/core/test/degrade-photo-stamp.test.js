// A phone photo's copy is stamped stronger than the other copies (render.js PHOTO_STAMP_OPACITY): its soft focus, grain
// and uneven light take the most from the watermark drawn on top. On dense prose (the Part D EOB's cover and rights
// page), the softest photo the preset makes keeps the floors, on the page and on its page image: the watermark shows
// in every quarter of its letters, across and down, on more than half of its tiles (a quarter under half cuts the
// reach below its floor).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFDict, PDFName, PDFNumber } from 'pdf-lib';
import { launchBrowser, findChrome, render, degradePdf, degradationParams, DEGRADE_PRESETS } from '../src/index.js';
import { markHeights, WATERMARK_OPACITY, PHOTO_STAMP_OPACITY } from '../src/render.js';
import { copyMarks } from '../src/degrade.js';
import { watermarkContrast, belowFloors } from './watermark-contrast.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser;
before(async () => { if (!skip) browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

// the fill opacities a page's graphics states set
async function fillOpacities(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }); const res = doc.getPage(0).node.Resources();
  const gs = res && res.lookup(PDFName.of('ExtGState')); const out = new Set();
  if (gs instanceof PDFDict) for (const k of gs.keys()) { const d = gs.lookup(k); const ca = d instanceof PDFDict && d.lookup(PDFName.of('ca')); if (ca instanceof PDFNumber) out.add(ca.asNumber()); }
  return [...out].sort();
}

test('a photo copy is stamped at the photo\'s opacity, every other copy at the watermark\'s own', { skip, timeout: 300000 }, async () => {
  assert.equal(PHOTO_STAMP_OPACITY, 0.14, 'the photo stamp at the opacity its floors were set with');
  assert.ok(PHOTO_STAMP_OPACITY > WATERMARK_OPACITY);
  const doc = { type: 'msn', scenario: 'baseline-clean', seed: 'photo-stamp' };
  const clean = await render({ ...doc, browser });
  for (const preset of DEGRADE_PRESETS) {
    const { pdf } = await degradePdf(browser, clean.bytes, { preset, params: degradationParams(preset, doc), label: 'photo stamp', pageImages: false });
    assert.deepEqual(await fillOpacities(pdf), [preset === 'photo' ? PHOTO_STAMP_OPACITY : WATERMARK_OPACITY], preset);
  }
});

test('the softest photo of the Part D EOB\'s cover and rights page keeps the floors on the page and its image, with room', { skip, timeout: 300000 }, async () => {
  // a month whose cover and rights page, photographed so, left a quarter of the 7% stamp's letters under half its tiles
  const doc = { type: 'part-d-eob', scenario: 'deductible-stage-errors', seed: 's2' };
  const clean = await render({ ...doc, browser }); const heights = await markHeights(clean.bytes);
  // blur 2, the most grain, low quality, the light falling across the sheet
  const params = { ...degradationParams('photo', doc), rotate: -1.17, keystone: 0.053, margin: 0.079, lightAngle: 4.36, shade: 0.17, vignette: 0.18, blur: 2, noise: 0.027, quality: 0.67 };
  const { pdf, images } = await degradePdf(browser, clean.bytes, { preset: 'photo', params, label: 'prose photo' });
  const marks = copyMarks('photo', params, heights);
  for (const n of [1, 6]) {
    const im = images[n - 1];
    for (const [what, m] of [['page', await watermarkContrast(browser, pdf, n, null, marks[n - 1])],
      ['image', await watermarkContrast(browser, pdf, n, { url: `data:${im.mimeType};base64,${im.data.toString('base64')}`, dpi: params.dpi }, marks[n - 1])]]) {
      assert.deepEqual(belowFloors(m, { clean: false }), [], `p${n} ${what}`);
      const low = Math.min(...m.rateX, ...m.rateY);
      assert.ok(low >= 0.55, `p${n} ${what}: a quarter of the letters shows the watermark on ${(low * 100).toFixed(0)}% of its tiles`);
    }
  }
});

// the Part D cover, the densest prose a photo is taken of: its paragraphs and bullets are set at line height 1.42, so
// on the two covers that read lowest among 36 months (each with its own photo settings) every quarter of the letters
// shows the watermark on well over half of its tiles, on the page and its image
test('a photo of the Part D cover shows its watermark in every quarter of its letters, with room', { skip, timeout: 300000 }, async () => {
  for (const doc of [{ type: 'part-d-eob', scenario: 'tricare-not-counted', seed: 'cp35' }, { type: 'part-d-eob', scenario: 'stage-1-after-deductible', seed: 'cp31' }]) {
    const full = await render({ ...doc, browser });
    const src = await PDFDocument.load(full.bytes, { updateMetadata: false }); const one = await PDFDocument.create({ updateMetadata: false });
    const [cover] = await one.copyPages(src, [0]); one.addPage(cover); const bytes = Buffer.from(await one.save());
    const params = degradationParams('photo', doc); const [mark] = copyMarks('photo', params, await markHeights(bytes));
    const { pdf, images: [im] } = await degradePdf(browser, bytes, { preset: 'photo', params, label: 'cover photo' });
    for (const [what, m] of [['page', await watermarkContrast(browser, pdf, 1, null, mark)],
      ['image', await watermarkContrast(browser, pdf, 1, { url: `data:${im.mimeType};base64,${im.data.toString('base64')}`, dpi: params.dpi }, mark)]]) {
      assert.deepEqual(belowFloors(m, { clean: false }), [], `${doc.seed} ${what}`);
      const low = Math.min(...m.rateX, ...m.rateY);
      assert.ok(low >= 0.65, `${doc.seed} ${what}: a quarter of the letters shows the watermark on ${(low * 100).toFixed(0)}% of its tiles`);
    }
  }
});
