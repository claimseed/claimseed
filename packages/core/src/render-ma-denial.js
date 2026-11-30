// render-ma-denial.js — the integrated denial notice (generate/ma-denial.js) in the form's one layout: the plan's
// block, the form's title and header fields, the sections in the form's order and its footer on every page (none on
// any page when the notice leaves it out). The notice prints its elements (data.notice) line by line, each line in the
// role the generator gave it (data._roles: heading, paragraph, bullet, label, address line); an element left out
// (null) prints nothing. The pages are planned before printing from each block's estimated height; the print's fit
// check refuses a page that overflows or runs into the footer, and the plan is then made again with less on each page.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { env, launchBrowser, mergePdfs, templateContext, stampMeta, DATA_DIR } from './render.js';
import { hardenHtml, printPage } from './print.js';

const FONTS = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'itemized-bill', 'stock-content.json'), 'utf-8')).fonts;
async function pdfPageCount(p) { return (await PDFDocument.load(fs.readFileSync(p), { updateMetadata: false })).getPageCount(); }
// the elements of the form's body, in its order (the header's are printed by the template)
export const BODY = ['decision', 'effectiveDate', 'reason', 'requestType', 'requestReceived', 'priorAuthorization', 'extension', 'informationNeeded',
  'doctorCopy', 'appealWindow', 'planAppealNote', 'representative', 'standardAppealTime', 'paymentAppealTime', 'noFastPaymentAppeal', 'fastAppeal',
  'howToAppeal', 'whatHappensNext', 'stateFairHearing', 'getHelp', 'otherFormat'];
// a word with a hyphen inside (a phone or form number, a vanity number) or a web address never breaks inside (the
// reader's text would split it)
const NOWRAP = /(\S*\w-\w\S*|\S*[A-Za-z]\.(?:gov|org|example)\S*)/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// the plan's name is kept on one line too
const segmenter = (plan) => { const re = new RegExp(`(${esc(plan)}|${NOWRAP.source.slice(1, -1)})`); return (line) => line.split(re).filter(Boolean).map((t) => ({ t, nowrap: new RegExp(`^${re.source}$`).test(t) })); };

export function noticeBlocks(data) {
  const blocks = []; const segments = segmenter(data.planName);
  for (const k of BODY) {
    const v = data.notice[k]; if (v === null || v === undefined) continue;
    const roles = data._roles[k]; const lines = String(v).split('\n');
    if (roles.length !== lines.length) throw new Error(`ma-denial: ${k} has ${lines.length} lines and ${roles.length} roles`);
    lines.forEach((t, i) => blocks.push({ role: roles[i], text: t, segments: segments(t) }));
  }
  return blocks;
}

// Estimated heights in points (11pt text on 1.3 lines over 7 in of measure), and the page plan: the first page after
// the plan's block, the title and the header fields; a heading kept with what follows it.
const LINE = 14.3; const PER_LINE = 86; const PAGE = 673; const FIRST = 150;
const linesOf = (s, per) => Math.max(1, Math.ceil(String(s).length / per));
export function blockHeight(b) {
  switch (b.role) {
    case 'h2': return linesOf(b.text, 70) * 17 + 14;
    case 'h3': return linesOf(b.text, 76) * 16 + 12;
    case 'h4': return linesOf(b.text, PER_LINE) * LINE + 8;
    case 'p': return linesOf(b.text, PER_LINE) * LINE + 6;
    case 'b': case 'bc': return linesOf(b.text, PER_LINE - 4) * LINE + 3;
    case 'k': return LINE + 4;
    case 'l': return linesOf(b.text, PER_LINE - 3) * LINE;
    case 'small': return linesOf(b.text, 108) * 11.7 + 6;
    default: return LINE;
  }
}
const heading = (b) => /^h[234]$/.test(b.role);
export function planPages(blocks, share = 1) {
  const pages = [[]]; let left = (PAGE - FIRST) * share;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]; let h = blockHeight(b);
    for (let j = i; heading(blocks[j]) && blocks[j + 1]; j++) h += blockHeight(blocks[j + 1]);   // a heading never ends a page
    if (b.role === 'k') for (let j = i + 1; blocks[j] && blocks[j].role === 'l'; j++) h += blockHeight(blocks[j]);   // a label stays with its address lines
    if (h > left && pages.at(-1).length) { pages.push([]); left = PAGE * share; }
    pages.at(-1).push(b); left -= blockHeight(b);
  }
  return pages;
}

export async function renderMaDenial(data, text, outputDir, opts = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-pages-'));
  try {
    const stock = { ...text, fonts: FONTS, colors: { text: '#111111' } };
    const S = text.cmsShort['cms-10003-ndmcp']; const f = data.notice;
    const top = [[S.date, f.date], [S.memberNumber, f.memberNumber], [S.name, f.enrolleeName]].map(([label, value]) => ({ label, value }));
    const planLines = String(f.planName).split('\n').map(segmenter(data.planName));
    const footLines = f.footer === null ? null : String(f.footer).split('\n');
    const blocks = noticeBlocks(data);
    const ownBrowser = !opts.browser;
    const browser = opts.browser || await launchBrowser();
    const part = path.join(work, '.ma-denial-1.pdf');
    let expect = null;
    try {
      // a page the estimate overfilled is refused by the fit check; plan again with less on each page
      for (const share of [1, 0.85, 0.7, 0.55]) {
        const pages = planPages(blocks, share);
        const view = { ...data, top, planLines, footLines, pages };
        try { await printPage(browser, hardenHtml(env.render('ma-denial/notice.html', templateContext({}, stock, { _d: view }))), part, { landscape: false }); expect = pages.length; break; }
        catch (e) { if (!/content overflows its page box/.test(e.message) || share === 0.55) throw e; }
      }
    } finally { if (ownBrowser) await browser.close(); }
    const got = await pdfPageCount(part);
    if (got !== expect) throw new Error(`ma-denial/notice.html: rendered ${got} page(s), planned ${expect}`);
    const finalPdf = path.join(outputDir, 'ma-denial.pdf');
    await mergePdfs([part], finalPdf, { ...stampMeta(opts), expectedPages: expect });
    return finalPdf;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
