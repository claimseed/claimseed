// The Part D EOB's rights page, a page of dense prose, spreads its sections down the page (rows of a table the height
// of the page, with no flex or grid row) and sets its lines a little closer (part-d-eob/style.css `.rt`, `.rp .rb p`),
// so a low-resolution copy of it keeps plain paper around the watermark at
// every resolution the preset draws (75 to 90 dpi): its page image holds the plain-paper tiles the floors need, with
// room, also with the Extra Help rider, the page's fullest.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { launchBrowser, findChrome, render, degradePdf, degradationParams } from '../src/index.js';
import { markHeights } from '../src/render.js';
import { copyMarks, LOW_RES_MIN_DPI } from '../src/degrade.js';
import { watermarkContrast, belowFloors } from './watermark-contrast.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser;
before(async () => { if (!skip) browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

test('a low-resolution copy of the Part D EOB\'s rights page keeps its floors with room at every resolution', { skip, timeout: 600000 }, async () => {
  // the page as most months print it, and with the Extra Help rider, its fullest
  for (const doc of [{ type: 'part-d-eob', scenario: 'catastrophic-reached-this-month', seed: 's1' }, { type: 'part-d-eob', scenario: 'extra-help', seed: 's1' }]) {
    const clean = await render({ ...doc, browser });
    // the rights page alone (the last page), as the stamp placed its watermark
    const src = await PDFDocument.load(clean.bytes, { updateMetadata: false }); const one = await PDFDocument.create({ updateMetadata: false });
    const [page] = await one.copyPages(src, [src.getPageCount() - 1]); one.addPage(page); const bytes = Buffer.from(await one.save());
    const heights = await markHeights(bytes);
    for (let dpi = LOW_RES_MIN_DPI; dpi <= 90; dpi++) {
      const params = { ...degradationParams('low-res', doc), dpi, quality: 0.4 };
      const { pdf, images } = await degradePdf(browser, bytes, { preset: 'low-res', params, label: 'rights low-res' });
      const [im] = images; const [mark] = copyMarks('low-res', params, heights);
      const m = await watermarkContrast(browser, pdf, 1, { url: `data:${im.mimeType};base64,${im.data.toString('base64')}`, dpi }, mark);
      assert.deepEqual(belowFloors(m, { clean: false }), [], `${doc.scenario} ${dpi} dpi`);
      assert.ok(m.tiles >= 24, `${doc.scenario} ${dpi} dpi: ${m.tiles} plain-paper tiles`);
    }
  }
});
