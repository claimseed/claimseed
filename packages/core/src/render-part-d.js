// render-part-d.js — the monthly Part D EOB (generate/part-d.js) on six letter pages in the CMS CY 2026 model's order:
// the cover; Chart 1 (the month's prescriptions) and its definitions; Chart 2 (the monthly and year-to-date totals),
// its definitions and the Out-of-Pocket lists; Chart 3 (the payment stage) and About Coverage Stages; Chart 4; the
// rights page. One chart per page, so no chart continues and no row breaks across pages. Pages 2 to 6 carry the footer
// and the page number (each left out when its field is null). A row's whole-dollar amounts print without cents when
// the EOB prints them so (D12); every other amount prints with cents. No OMB number. The print's fit check refuses an
// overfull page.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { env, launchBrowser, mergePdfs, templateContext, stampMeta } from './render.js';
import { hardenHtml, printPage } from './print.js';

const SNAP = 'cms-partd-eob-model-2026';
const PAGES = 6;
const money = (x, whole = false) => (typeof x !== 'number' ? String(x) : whole && Number.isInteger(x) ? `$${x.toLocaleString('en-US')}` : `$${x.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`);
const fill = (t, vars) => String(t).replace(/\{([A-Za-z]+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
const amt = (x) => money(x).slice(1);

// a word with a hyphen inside (a phone number, "Out-of-Pocket"), a web or email address never breaks inside
const NOWRAP = /(\S*\w-\w\S*|\S*@\S+|\S*[A-Za-z]\.(?:gov|org|example)\S*)/;
const segments = (s) => String(s).split(NOWRAP).filter(Boolean).map((t) => ({ t, nowrap: new RegExp(`^${NOWRAP.source}$`).test(t) }));
const seg = (x) => (typeof x === 'string' ? segments(x) : Array.isArray(x) ? x.map(seg) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, seg(v)])) : x);

export function partDView(data, text) {
  const f = data['part-d-eob']; const v = data._view;
  const L = { ...text.cms[SNAP], ...text.cmsShort[SNAP] };
  const rows = []; for (let j = 0; f[`chart1.rows[${j}].drug`] !== undefined; j++) {
    const g = (c) => f[`chart1.rows[${j}].${c}`]; const whole = !!v.rows[j]?.whole;
    rows.push({ drug: g('drug'), fill: `${g('fillDate')}, ${g('pharmacy')}`, rx: fill(text.rxLine, { rx: g('rxNumber'), supply: g('supply') }),
      you: money(g('youPaid'), whole), plan: money(g('planPaid'), whole), other: money(g('otherPayments'), whole), payer: g('otherPayer'),
      price: money(g('drugPrice'), whole), change: g('priceChange'), alt: g('lowerCostAlternative') });
  }
  const payers = v.payers || [];
  const c2label = payers.length === 1 ? fill(text.paidBy, { payer: payers[0] }) : payers.length === 2 ? fill(text.paidByTwo, { first: payers[0], second: payers[1] }) : null;
  const split = L.colDrug.indexOf(',Pharmacy');
  const pageNo = f.pageNumbers === null ? null : Array.from({ length: PAGES - 1 }, (_, i) => fill(text.pageNumber, { page: i + 2, total: PAGES }));
  const listOf = (k) => (f[k] === null ? [] : String(f[k]).split('\n'));
  const labels = []; for (let i = 0; f[`stage.labels[${i}]`] !== undefined; i++) labels.push(f[`stage.labels[${i}]`]);
  const about = []; for (let i = 0; f[`stage.about[${i}]`] !== undefined; i++) { const [h, ...t] = String(f[`stage.about[${i}]`]).split('\n'); about.push({ h, t: t.join(' ') }); }
  const right = (h, k) => ({ h, p: listOf(k) });
  return {
    L, planName: f.planName, operatedBy: fill(L.operatedBy, { planName: f.planName, sponsor: v.plan.sponsor }), returnAddress: v.plan.returnAddress,
    notABill: f.notABill, mailing: [f['member.name'], ...listOf('member.address')], noticeFor: fill(L.noticeFor, { name: f['member.name'] }),
    memberId: f.memberId, noticeDate: f.noticeDate, claimsFor: f.claimsFor, title: f.title, planDesign: f.planDesign,
    bullets: [['notABill', L.b1Lead], ['notEveryMonth', L.b2Lead], ['mistakes', L.b3Lead]].map(([k, lead]) => ({ lead, text: String(f[`coverBullets.${k}`]).slice(lead.length + 1) })),
    msHeading: fill(L.msHeading, { planName: f.planName }), memberServices: listOf('memberServices'), languageBox: f.languageBox, largePrint: f.largePrint,
    itemized: f.itemizedStatementNotice, footer: f.footer, pageNo,
    c1Sub: fill(L.c1Sub, { month: f['chart1.month'] }), c1Totals: fill(L.c1Totals, { month: f['chart1.month'] }),
    oopAmount: fill(L.oopAmount, { amount: amt(f['oop.month']) }), drugCostsAmount: fill(L.drugCostsAmount, { amount: amt(f['chart1.monthTotalDrugCosts']) }),
    colDrug: [L.colDrug.slice(0, split + 1), L.colDrug.slice(split + 1)], rows,
    tot: { you: money(f['chart1.totals.youPaid']), plan: money(f['chart1.totals.planPaid']), other: money(f['chart1.totals.otherPayments']), price: money(f['chart1.totals.drugPrice']) },
    note1: f['countsNote.chart1'], note2: f['countsNote.chart2Ytd'],
    defs1: [[L.colYou, L.defYou1], [L.colPlan, fill(L.defPlan, { planName: f.planName })], [L.colOther, L.defOther], [L.colPrice, L.defPrice], [L.colChange, L.defChange], [L.colAlt, L.defAlt]].map(([h, t]) => ({ h, t })),
    c2Box: fill(L.c2Box, { amount: amt(f['oop.ytd']) }), monthlyTotals: fill(L.monthlyTotals, { month: f['chart1.month'] }), ytdTotals: fill(L.ytdTotals, { month: f['chart1.month'] }),
    c2m: { you: money(f['chart2.month.youPaid']), plan: money(f['chart2.month.planPaid']), other: money(f['chart2.month.otherPayments']), total: money(f['chart2.month.totalDrugCosts']) },
    c2y: { you: money(f['chart2.ytd.youPaid']), plan: money(f['chart2.ytd.planPaid']), other: money(f['chart2.ytd.otherPayments']), total: money(f['chart2.ytd.totalDrugCosts']) },
    c2label,
    defs2: [{ h: L.colYou, t: L.defYou2 }, { h: L.colPlan, t: fill(L.defPlan, { planName: f.planName }) }, { h: L.colTotal, t: L.defTotal, list: [L.defTotal1, L.defTotal2, L.defTotal3] }, { h: L.colOther, t: L.defOther }],
    includes: listOf('chart2.oopIncludes'), excludes: listOf('chart2.oopExcludes'), learnMore: fill(L.learnMoreText, { planName: f.planName }),
    c3Intro: fill(L.c3Intro, { month: f['chart1.month'] }),
    stages: labels.map((label, i) => ({ label, current: label === f['stage.current.column'], cell: v.cells[i] })),
    narrative: listOf('stage.current.narrative'), whatNext: f['stage.current.whatHappensNext'], about,
    chart4: listOf('chart4'),
    rights: [right(L.rMistakesHead, 'rights.mistakes'), right(L.rOptionsHead, 'rights.options'), { h: L.rPayHead, p: [f['rights.extraHelp'], f['rights.spap']] },
      { h: L.rMpppHead, p: [f['rights.mppp']] }, right(L.rProblemsHead, 'rights.problems'),
      { h: fill(L.rEocHead, { lis: /LIS Rider/.test(String(f['rights.eoc'])) ? 'and LIS Rider' : '' }).trim(), p: listOf('rights.eoc') }, right(L.rAppealHead, 'rights.appeal')],
  };
}

export async function renderPartD(data, text, outputDir, opts = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-pages-'));
  try {
    const stock = { ...text, fonts: { family: "'Noto Sans', sans-serif", bodySize: '9.5pt' }, colors: { text: '#111111' } };
    const ownBrowser = !opts.browser;
    const browser = opts.browser || await launchBrowser();
    const part = path.join(work, '.part-d-eob-1.pdf');
    try { await printPage(browser, hardenHtml(env.render('part-d-eob/eob.html', templateContext({}, stock, { _d: seg(partDView(data, text)) }))), part, { landscape: false }); }
    finally { if (ownBrowser) await browser.close(); }
    const got = (await PDFDocument.load(fs.readFileSync(part), { updateMetadata: false })).getPageCount();
    if (got !== PAGES) throw new Error(`part-d-eob/eob.html: rendered ${got} pages, the EOB is ${PAGES}`);
    const finalPdf = path.join(outputDir, 'part-d-eob.pdf');
    await mergePdfs([part], finalPdf, { ...stampMeta(opts), expectedPages: PAGES });
    return finalPdf;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
