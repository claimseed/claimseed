// render-gfe.js — the Good Faith Estimate (generate/gfe.js) on two letter pages in the CMS model's order: the
// practice, the title, the patient, the service and its dates, the provider, the expected charges line by line with
// the one total, the discount, the recurring scope and the care to be scheduled separately (its disclaimer directly
// above its list); then the disclaimers. A field left out (null) prints its label with nothing beside it, or, for a
// disclaimer, nothing at all. No OMB number is printed. The print's fit check refuses an overfull page.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { env, launchBrowser, mergePdfs, templateContext, stampMeta } from './render.js';
import { hardenHtml, printPage } from './print.js';

// a word with a hyphen inside (a phone or tax number), a web or email address never breaks inside
const NOWRAP = /(\S*\w-\w\S*|\S*@\S+|\S*[A-Za-z]\.(?:gov|org|example)\S*)/;
const segments = (line) => (line === null || line === undefined ? null : String(line).split(NOWRAP).filter(Boolean).map((t) => ({ t, nowrap: new RegExp(`^${NOWRAP.source}$`).test(t) })));
const money = (x) => (typeof x === 'number' ? `$${x.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}` : x);

export function gfeView(data, text) {
  const f = data.gfe; const L = text.labels; const D = text.disclaimers;
  const lines = []; for (let j = 0; f[`lines[${j}].description`] !== undefined; j++) lines.push({ description: f[`lines[${j}].description`], code: f[`lines[${j}].serviceCode`],
    diagnosis: f[`lines[${j}].diagnosisCode`], quantity: f[`lines[${j}].quantity`], standard: money(f[`lines[${j}].standardCharge`]), expected: money(f[`lines[${j}].expectedCharge`]) });
  const kv = (label, value) => ({ label, value: segments(value) });
  const scheduled = f.schedulingDate !== null;
  return {
    preparedBy: text.preparedBy.replace('{practice}', f['provider.name']), title: text.title,
    patient: [kv(L.patientName, f.patientName), kv(L.patientDob, f.patientDob), ...(f.accountNumberLast4 !== null ? [kv(L.accountLast4, f.accountNumberLast4)] : []), kv(L.coverage, f.patientCoverage)],
    service: [kv(L.primaryService, f.primaryService), kv(L.serviceDate, f.serviceDate ?? L.notScheduled), scheduled ? kv(L.schedulingDate, f.schedulingDate) : kv(L.requestDate, f.requestDate),
      kv(L.issueDate, f.issueDate), kv(L.delivery, f.delivery)],
    providerHeading: L.provider,
    provider: [kv(L.providerName, f['provider.name']), kv(L.providerType, f['provider.type']), kv(L.providerLocation, f['provider.location']), kv(L.npi, f['provider.npi']),
      kv(L.tin, f['provider.tin']), kv(L.contact, f['provider.contact'])],
    lineHeading: L.lineDetails, cols: { service: L.colService, code: L.colCode, diagnosis: L.colDiagnosis, quantity: L.colQuantity, standard: L.colStandard, expected: L.colExpected },
    showStandard: f.selfPayDiscount !== null, lines, totalLabel: L.total, total: money(f['provider.totalExpected']),
    discount: segments(f.selfPayDiscount),
    recurringHeading: L.recurring, recurring: segments(f.recurringScope),
    separate: f.separatelyScheduled === null ? null : { heading: L.separate, disclaimer: segments(f['separatelyScheduled.disclaimer']), colItem: L.colSeparateItem, colHow: L.colSeparateHow,
      items: [{ item: f['separatelyScheduled.items[0]'], how: segments(f['separatelyScheduled.howToObtain']) }] },
    disclaimersHeading: L.disclaimers,
    additional: segments(f['disclaimer.additionalItems']), estimateOnly: segments(f['disclaimer.estimateOnly']),
    dispute: ['threshold', 'window', 'info', 'quality'].every((k) => f[`disclaimer.dispute.${k}`] === null) ? null
      : { heading: D.dispute.heading, parts: ['threshold', 'window', 'info', 'quality'].map((k) => segments(f[`disclaimer.dispute.${k}`])).filter(Boolean) },
    notContract: segments(f['disclaimer.notContract']),
  };
}

export async function renderGfe(data, text, outputDir, opts = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-pages-'));
  try {
    const stock = { ...text, fonts: { family: "'Noto Sans', sans-serif", bodySize: '10pt' }, colors: { text: '#111111' } };
    const ownBrowser = !opts.browser;
    const browser = opts.browser || await launchBrowser();
    const part = path.join(work, '.gfe-1.pdf');
    try { await printPage(browser, hardenHtml(env.render('gfe/estimate.html', templateContext({}, stock, { _d: gfeView(data, text) }))), part, { landscape: false }); }
    finally { if (ownBrowser) await browser.close(); }
    const got = (await PDFDocument.load(fs.readFileSync(part), { updateMetadata: false })).getPageCount();
    if (got !== 2) throw new Error(`gfe/estimate.html: rendered ${got} pages, the estimate is two`);
    const finalPdf = path.join(outputDir, 'gfe.pdf');
    await mergePdfs([part], finalPdf, { ...stampMeta(opts), expectedPages: 2 });
    return finalPdf;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
