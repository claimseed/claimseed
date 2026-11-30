// render-abn.js — the Advance Beneficiary Notice (generate/abn.js) on one letter page, in the order and at the sizes
// of the CMS file (Noto Sans): the patient's labels and the notifier's block, the title and opening, the item table
// with its gray heading row, "What to do now", the options box with a circle for each option (a filled dot in a
// chosen one), the additional information, the closing, the signature and date cells, the accessibility sentence,
// the PRA statement and the footer. A field left out (null) prints nothing in its place. The signature and the date
// are drawn strokes (hand.js). The print's fit check refuses a page the notice overfills, and the notice is then
// printed in the compact style; a notice never takes a second page.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { env, launchBrowser, mergePdfs, templateContext, stampMeta } from './render.js';
import { hardenHtml, printPage } from './print.js';
import { handDate, handSignature } from './hand.js';

// a word with a hyphen inside (a phone, form or OMB number, "co-pays") or a web address never breaks inside
const NOWRAP = /(\S*\w-\w\S*|\S*[A-Za-z]\.(?:gov|org|example)\S*)/;
const segments = (line) => String(line).split(NOWRAP).filter(Boolean).map((t) => ({ t, nowrap: NOWRAP.test(t) && new RegExp(`^${NOWRAP.source}$`).test(t) }));
const lead = (t) => { const [a, ...b] = String(t).split(/(?<=:)\s/); return { lead: a, rest: b.join(' ') }; };

export function abnView(data, text) {
  const f = data.abn; const C = text.cms['cms-r-131-2026']; const S = text.cmsShort['cms-r-131-2026']; const p = data._parts;
  const rows = []; for (let i = 0; f[`items[${i}].item`] !== undefined; i++) rows.push({ item: segments(f[`items[${i}].item`]), reason: segments(f[`items[${i}].reason`]), cost: f[`items[${i}].cost`] });
  const id = lead(C.idLine);
  const options = [1, 2, 3].map((n) => ({ marked: p.selected.includes(n), lead: C[`option${n}Lead`], body: segments(C[`option${n}Body`]) }));
  const [dateLabel, ...dateRest] = S.date.split(' ');
  return {
    patient: [{ label: S.patientName, note: null, value: f.patientName }, { label: id.lead, note: id.rest, value: f.identificationNumber }],
    notifier: [f['notifier.name'], f['notifier.secondName'], ...(f['notifier.address'] === null ? [] : String(f['notifier.address']).split('\n')), f['notifier.phone']].filter((x) => x !== null).map(segments),
    title: f['text.title'],
    opening: f['text.opening'] === null ? null : p.opening.map(segments),
    headings: String(f['text.tableHeadings']).split('\n'), rows,
    what: f['text.whatToDoNow'] === null ? null : { heading: p.what[0], bullets: p.what.slice(1).map(segments) },
    chooseOne: f['text.chooseOne'], otherInsurance: f['text.otherInsurance'] === null ? null : segments(f['text.otherInsurance']), options,
    additionalLabel: S.additional, additional: f.additionalInformation === null ? null : segments(f.additionalInformation),
    closing: segments(f['text.closing']),
    signatureLabel: S.signature, dateLabel, dateRest: dateRest.join(' '),
    signature: f['signature.signer'] ? handSignature(p.hand) : null,
    date: f['signature.date'] ? handDate(f['signature.date'], p.hand) : null,
    accessibility: segments(f['text.accessibility']),
    praLead: C.praLead, praText: segments(String(f['text.disclosure']).slice(C.praLead.length + 1)),
    foot: [f['footer.formNumber'], f['footer.ombNumber']],
  };
}

export async function renderAbn(data, text, outputDir, opts = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-pages-'));
  try {
    const stock = { ...text, fonts: { family: "'Noto Sans', sans-serif", bodySize: '12pt' }, colors: { text: '#111111' } };
    const ownBrowser = !opts.browser;
    const browser = opts.browser || await launchBrowser();
    const part = path.join(work, '.abn-1.pdf');
    const view = abnView(data, text);
    try {
      // a notice the page cannot hold at the form's sizes is printed once more in the compact style (11 pt text, the
      // notifier's entries at 10 pt); the longest notice the stock can make fits it
      for (const compact of [false, true]) {
        try { await printPage(browser, hardenHtml(env.render('abn/notice.html', templateContext({}, stock, { _d: { ...view, compact } }))), part, { landscape: false }); break; }
        catch (e) { if (!/content overflows its page box/.test(e.message) || compact) throw e; }
      }
    } finally { if (ownBrowser) await browser.close(); }
    const got = (await PDFDocument.load(fs.readFileSync(part), { updateMetadata: false })).getPageCount();
    if (got !== 1) throw new Error(`abn/notice.html: rendered ${got} pages, the notice is one`);
    const finalPdf = path.join(outputDir, 'abn.pdf');
    await mergePdfs([part], finalPdf, { ...stampMeta(opts), expectedPages: 1 });
    return finalPdf;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
