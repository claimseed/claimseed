// Every degraded preset of the two denial notices (the commercial letter in both insurers' layouts) and the ABN: the markers on every page and file, the watermark above its floors (test/degrade-floors.js).
import { test, before, after } from 'node:test';
import { launchBrowser, findChrome } from '../src/index.js';
import { degradedFloors } from './degrade-floors.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
let browser;
before(async () => { if (!skip) browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

test('every preset of the commercial denial letter in both insurers\' layouts, the Medicare Advantage denial notice and the ABN: the band and the watermark on top of every degraded page, above their floors on the page and its image, and the markers on every file', { skip, timeout: 600000 }, async () => {
  // the denial letter's seed picks its insurer and with it the layout: deg-t draws b, deg-a draws a
  await degradedFloors(browser, [['commercial-denial', 'pre-clean', {}], ['commercial-denial', 'pre-clean', { seed: 'deg-a' }], ['ma-denial', 'service-standard-clean', {}], ['abn', 'hospital-clean', {}]]);
});
