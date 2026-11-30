// render-commercial-denial.js — the ERISA denial letter (generate/commercial-denial.js) in its insurer's layout family:
//   a  the insurer's mark and an address block, a box of claim details, numbered sections;
//   b  a coloured band, a two-column panel of claim details, the sections boxed.
// The letter prints its fields (data.letter) under the stock's labels and section headings; an element left out (null)
// prints nothing. The pages are planned before printing from each block's estimated height; the print's fit check
// refuses a page that overflows, and the plan is then made again with less on each page, so nothing is ever clipped.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { env, launchBrowser, mergePdfs, templateContext, stampMeta, DATA_DIR } from './render.js';
import { hardenHtml, printPage } from './print.js';
import { INSURERS } from './generate/commercial-eob.js';

const FONTS = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'itemized-bill', 'stock-content.json'), 'utf-8')).fonts;
const fill = (text, vars) => String(text).replace(/\{([A-Za-z]+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
async function pdfPageCount(p) { return (await PDFDocument.load(fs.readFileSync(p), { updateMetadata: false })).getPageCount(); }

// The letter as blocks, in reading order: paragraphs, section headings, the details table and labelled items.
export function letterBlocks(data, text, family) {
  const f = data.letter; const L = text.labels; const final = data._kind === 'final'; const pre = data._claimType === 'pre-service';
  const blocks = [];
  // a phone number never breaks at its hyphens (the reader's text would split it in two)
  const segments = (line) => line.split(/((?:1-)?\d{3}-\d{3}-\d{4})/).filter(Boolean).map((t) => ({ t, nowrap: /^(?:1-)?\d{3}-\d{3}-\d{4}$/.test(t) }));
  const item = (label, value) => { if (value !== null && value !== undefined) blocks.push({ type: 'item', label, lines: String(value).split('\n'), segments: String(value).split('\n').map(segments) }); };
  let n = 0;
  const section = (title, items) => {
    const start = blocks.length; items(); if (blocks.length === start) return;
    n++; blocks.splice(start, 0, { type: 'heading', text: family === 'a' ? `${n}. ${title}` : title });
  };
  blocks.push({ type: 'para', text: `${f.plan} ${f.planStatus}`, small: true });
  blocks.push({ type: 'para', text: fill(text.opening[data._kind], { plan: data.planName }) });
  const rows = [[final ? L.appealedClaimType : L.claimType, f.claimType], [L.claimNumber, f.claimNumber], [pre ? L.plannedDate : L.dateOfService, f.dateOfService],
    [pre ? L.requestingProvider : L.provider, f.provider], [L.claimAmount, f.claimAmount], [L.service, f.service], [final ? L.appealReceived : L.received, f.received]]
    .filter(([, v]) => v !== null).map(([label, value]) => ({ label, value }));
  section(text.sections.details, () => {
    const half = Math.ceil(rows.length / 2);
    blocks.push({ type: 'kv', details: true, rows, left: rows.slice(0, half), right: rows.slice(half) });
    item(L.extension, f.extensionNotice);
  });
  section(text.sections.why, () => {
    item(L.denialCode, f.denialCode); item(L.denialCodeMeaning, f.denialCodeMeaning); item(L.reason, f.reason); item(L.planProvision, f.planProvision);
    item(L.planStandard, f.planStandard); item(L.informationNeeded, f.informationNeeded); item(L.internalRule, f.internalRule); item(L.clinicalRationale, f.clinicalRationale);
    item(L.codes, f.codesOnRequest);
  });
  section(text.sections.decision, () => item(L.decisionDiscussion, f.decisionDiscussion));
  section(text.sections.appeal, () => { item(L.appealWindow, f.appealWindow); item(L.appealProcedure, f.appealProcedure); item(L.appealDecisionTime, f.appealDecisionTime); item(L.appealLevels, f.appealLevels); item(L.voluntaryAppeal, f.voluntaryAppeal); });
  section(text.sections.review, () => { item(L.externalReview, f.externalReview); item(L.externalReviewDeadline, f.externalReviewDeadline); item(L.expeditedExternalReview, f.expeditedExternalReviewTime); });
  // the section's heading names the right, so its one item needs no label; with the statement left out, no heading
  section(text.sections.lawsuit, () => item(null, f.rightToSue));
  section(text.sections.documents, () => item(L.documentAccess, f.documentAccess));
  section(text.sections.help, () => { item(L.otherOptions, f.adrStatement); item(null, f.consumerAssistance); });
  blocks.push({ type: 'para', text: text.retain, small: true });
  return blocks;
}

// Estimated heights in points (9.5pt text on 1.35 lines, 7.3in of measure; the details panel of family b in two
// columns), and the page plan: the first page after its header and address block, a heading kept with what follows.
const LINE = 12.8; const PER_LINE = { a: 100, b: 100 }; const PAGE = 698; const FIRST = { a: 172, b: 184 };
const linesOf = (s, per) => Math.max(1, Math.ceil(String(s).length / per));
export function blockHeight(b, family) {
  const per = PER_LINE[family];
  if (b.type === 'heading') return 26;
  if (b.type === 'para') return linesOf(b.text, b.small ? per * 1.1 : per) * LINE + 8;
  if (b.type === 'item') return (b.label ? 12 : 0) + b.lines.reduce((s, t) => s + linesOf(t, per) * LINE, 0) + 7;
  if (b.type === 'kv') return family === 'b' ? Math.max(...[b.left, b.right].map((c) => c.reduce((s, r) => s + linesOf(`${r.label} ${r.value}`, 46) * 12.5, 0))) + 16 : b.rows.reduce((s, r) => s + linesOf(r.value, 70) * 12.5, 0) + 16;
  return 0;
}
export function planPages(blocks, family, share = 1) {
  const pages = [[]]; let left = (PAGE - FIRST[family]) * share;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]; const h = blockHeight(b, family) + (b.type === 'heading' && blocks[i + 1] ? blockHeight(blocks[i + 1], family) : 0);
    if (h > left && pages.at(-1).length) { pages.push([]); left = PAGE * share; }
    pages.at(-1).push(b); left -= blockHeight(b, family);
  }
  return pages;
}

export async function renderCommercialDenial(data, text, outputDir, opts = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-pages-'));
  try {
    const ins = INSURERS.insurers.find((i) => i.id === data._insurerId);
    const stock = { ...text, fonts: FONTS, colors: { text: ins.palette.text, primary: ins.palette.primary, accent: ins.palette.accent, panelBg: ins.palette.panelBg } };
    const family = ins.id;   // the insurer decides the layout family
    const L = text.labels; const f = data.letter;
    const top = { rows: [[L.date, f.date], [L.claimant, f.claimant], [L.memberId, f.memberId]].map(([label, value]) => ({ label, value })) };
    const blocks = letterBlocks(data, text, family);
    const ownBrowser = !opts.browser;
    const browser = opts.browser || await launchBrowser();
    const part = path.join(work, '.denial-1.pdf');
    let expect = null;
    try {
      // a page the estimate overfilled is refused by the fit check; plan again with less on each page
      for (const share of [1, 0.85, 0.7, 0.55]) {
        const pages = planPages(blocks, family, share);
        const view = { ...data, _mark: ins.mark, top, pages };
        try { await printPage(browser, hardenHtml(env.render(`commercial-denial/${family}.html`, templateContext({}, stock, { _d: view }))), part, { landscape: false }); expect = pages.length; break; }
        catch (e) { if (!/content overflows its page box/.test(e.message) || share === 0.55) throw e; }
      }
    } finally { if (ownBrowser) await browser.close(); }
    const got = await pdfPageCount(part);
    if (got !== expect) throw new Error(`commercial-denial/${family}.html: rendered ${got} page(s), planned ${expect}`);
    const finalPdf = path.join(outputDir, 'commercial-denial.pdf');
    await mergePdfs([part], finalPdf, { ...stampMeta(opts), expectedPages: expect });
    return finalPdf;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
