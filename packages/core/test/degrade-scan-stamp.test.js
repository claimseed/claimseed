// A scanned copy's stamp (degrade.js copyMarks, render.js watermarkPlacement): the scan turns and shifts the page,
// and the stamp drawn on top is carried the same way, so it lies on the page's own watermark in the picture instead of
// a few points beside it. Held to the scan's own limits. On a page of dense prose the copy keeps its floors with room.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFArray, decodePDFRawStream } from 'pdf-lib';
import { launchBrowser, findChrome, render, degradePdf, degradationParams } from '../src/index.js';
import { markHeights, watermarkCells, WATERMARK_COLOR } from '../src/render.js';
import { copyMarks } from '../src/degrade.js';
import { watermarkContrast, belowFloors } from './watermark-contrast.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser;
before(async () => { if (!skip) browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

// the page's cells turned `deg` degrees about the page's centre (PDF coordinates, y up) and moved by [dx, dy]
const carried = (cells, w, h, deg, [dx, dy]) => { const r = (deg * Math.PI) / 180; const c = Math.cos(r), s = Math.sin(r);
  return cells.map((q) => q.map(([x, y]) => [w / 2 + (x - w / 2) * c - (y - h / 2) * s + dx, h / 2 + (x - w / 2) * s + (y - h / 2) * c + dy])); };
const near = (a, b, what) => a.forEach((q, i) => q.forEach(([x, y], j) => assert.ok(Math.abs(x - b[i][j][0]) < 1e-6 && Math.abs(y - b[i][j][1]) < 1e-6, `${what}: cell ${i} corner ${j}`)));

test('a scan copy\'s stamp is carried as the scan carried the page: turned about its centre, then shifted', () => {
  // the picture: content turned +0.8 degrees on the canvas (clockwise, y down) and moved 12 px right and 12 px up at 200 dpi
  const params = { dpi: 200, rotate: 0.8, shiftX: 12, shiftY: -12 };
  for (const [w, h, fy] of [[612, 792, 0.5], [612, 792, 0.62], [792, 612, 0.41]]) {
    const [mark] = copyMarks('scan', params, [{ fy }]);
    assert.equal(mark.fy, fy);
    near(watermarkCells(w, h, mark), carried(watermarkCells(w, h, { fy }), w, h, -0.8, [12 * 72 / 200, 12 * 72 / 200]), `${w}x${h} at ${fy}`);
  }
  // held to the scan's limits (0.8 degrees, 12 px at 200 dpi) whatever settings a caller passes; nothing else moves
  const [held] = copyMarks('scan', { dpi: 50, rotate: 9, shiftX: 400, shiftY: Number.NaN }, [{ fy: 0.5 }]);
  assert.deepEqual([held.turn, held.shift[0], Math.abs(held.shift[1])], [-0.8, 12 * 72 / 200, 0]);
  // on a page so large that the carried run would leave it, the stamp stays where the original's went
  const [top] = copyMarks('scan', { dpi: 200, rotate: -0.8, shiftX: 12, shiftY: 12 }, [{ fy: 1 }]);
  near(watermarkCells(5000, 5000, top), watermarkCells(5000, 5000, { fy: 1 }), 'a 5000 pt page, the run at its highest');
  near(watermarkCells(612, 792, top), carried(watermarkCells(612, 792, { fy: 1 }), 612, 792, 0.8, [12 * 72 / 200, -12 * 72 / 200]), 'the same carry on Letter');
  const [none] = copyMarks('scan', { dpi: 200, rotate: 0, shiftX: 0, shiftY: 0 }, [{ fy: 0.5 }]);
  near(watermarkCells(612, 792, none), watermarkCells(612, 792, { fy: 0.5 }), 'no turn, no shift');
  const heights = [{ fy: 0.4 }];
  assert.equal(copyMarks('low-res', degradationParams('low-res', { type: 'msn', scenario: 'baseline-clean', seed: 's' }), heights), heights);
  assert.deepEqual(copyMarks('fax', degradationParams('fax', { type: 'msn', scenario: 'baseline-clean', seed: 's' }), heights), heights);
});

// the first watermark cell's corner on each page, from the stamp's operators
async function firstCells(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }); const c = WATERMARK_COLOR;
  const re = new RegExp(`${c.red} ${c.green} ${c.blue} rg\\n0 w\\n\\[\\] 0 d\\n1 0 0 1 (-?[\\d.]+) (-?[\\d.]+) cm`);
  return doc.getPages().map((pg) => {
    const k = pg.node.Contents(); const refs = k instanceof PDFArray ? k.asArray() : [k];
    const t = refs.map((r) => Buffer.from(decodePDFRawStream(doc.context.lookup(r)).decode()).toString('latin1')).join('\n');
    const m = re.exec(t); return m ? [Number(m[1]), Number(m[2])] : null;
  });
}

test('on the Part D EOB\'s pages of prose, a scan copy shifted 11 pixels keeps its floors with room, turned or not, its stamp drawn where its mark says', { skip, timeout: 300000 }, async () => {
  const clean = await render({ type: 'part-d-eob', scenario: 'stage-2-below-deductible', seed: 'scan-stamp', browser });
  const heights = await markHeights(clean.bytes);
  for (const turn of [-0.01, 0.8]) {
    const params = { ...degradationParams('scan', { type: 'part-d-eob', scenario: 'stage-2-below-deductible', seed: 'scan-stamp' }), rotate: turn, shiftX: 6, shiftY: -11, blur: 1, noise: 0.01 };
    const { pdf } = await degradePdf(browser, clean.bytes, { preset: 'scan', params, label: 'scan stamp', pageImages: false });
    const marks = copyMarks('scan', params, heights); const cells = await firstCells(pdf);
    marks.forEach((mk, i) => { const want = watermarkCells(612, 792, mk)[0][0]; assert.ok(cells[i] && Math.abs(cells[i][0] - want[0]) < 0.001 && Math.abs(cells[i][1] - want[1]) < 0.001, `turn ${turn} p${i + 1}: drawn at ${cells[i]}, mark at ${want}`); });
    for (const n of [1, 6]) {
      const m = await watermarkContrast(browser, pdf, n, null, marks[n - 1]);
      assert.deepEqual(belowFloors(m, { clean: false }), [], `turn ${turn} p${n}`);
      assert.ok(m.tiles >= 30, `turn ${turn} p${n}: ${m.tiles} plain-paper tiles`);
    }
  }
});
