// part-d-checker.js — a reader of the monthly Part D EOB's printed fields alone (the answer key's `part-d-eob.*`
// fields) that applies rules R1 to R14 of the 0.9.0 Part D table as a careful reviewer would, with the 2026 standard
// benefit's values read as data (reference-data/cms-annual-parameters.json) and the model's fixed deductible sentence
// and stage names read from the CMS snapshot. Drugs are told apart by their nonproprietary names (insulin glargine,
// zoster vaccine) and the Part B vaccine categories by theirs; payers by their names on the row. It also reports
// "guards": facts a generated EOB must never break (the decidability test requires none).
const cents = (x) => Math.round(Number(x) * 100);
const moneyIn = (s) => { const m = /\$([\d,]+(?:\.\d{2})?)/.exec(String(s ?? '')); return m ? Math.round(Number(m[1].replace(/,/g, '')) * 100) : null; };
const squash = (s) => String(s).replace(/\s+/g, ' ').trim();

export function checkPartDEob(fields, { params, snapshot }) {
  const T = 'part-d-eob.'; const f = (k) => fields[T + k];
  const P = { ded: cents(params.deductible.value), thr: cents(params.outOfPocketThreshold.value), share: params.initialCoinsurance.value,
    ins: cents(params.insulinMonthCap.value), lisMax: cents(params.lisCategory1Other.value), d2: params.manufacturerDiscountInitial.value, d3: params.manufacturerDiscountCatastrophic.value };
  const snap = squash(snapshot);
  const MODEL_LABELS = ['Stage 1: Yearly Deductible', 'Stage 2: Initial Coverage', 'Stage 3: Catastrophic Coverage'].filter((l) => snap.includes(l));
  const DED_SENTENCE = (/The deductible doesn’t apply to covered insulin products[^.]*\./.exec(snap) || [])[0];
  const found = []; const guards = [];
  const flag = (kind, at) => { if (!found.some((x) => x.kind === kind && x.fieldRef === T + at)) found.push({ kind, fieldRef: T + at }); };

  // the rows, in fill-date order as printed
  const rows = [];
  for (let j = 0; f(`chart1.rows[${j}].drug`) !== undefined; j++) {
    const g = (c) => f(`chart1.rows[${j}].${c}`);
    const payer = String(g('otherPayer') ?? '');
    rows.push({ j, at: `chart1.rows[${j}]`, drug: String(g('drug')).toLowerCase(), date: g('fillDate'), supply: String(g('supply') ?? ''),
      you: cents(g('youPaid')), plan: cents(g('planPaid')), other: cents(g('otherPayments')), price: cents(g('drugPrice')),
      eh: /Extra Help/.test(payer), tricare: /TRICARE/.test(payer), discount: /Manufacturer Discount Program/.test(payer) });
  }
  const partB = (r) => /\bflu\b|influenza|pneumococcal|covid-19/.test(r.drug);
  const zoster = (r) => /zoster vaccine/.test(r.drug);
  const insulin = (r) => /insulin glargine/.test(r.drug);
  const counting = (r) => (r.eh ? r.other : 0);
  const member = { eh: rows.some((r) => r.eh) || f('stage.deductibleAmount') === 'not applicable' || /LIS Rider/.test(String(f('rights.eoc') ?? '')) };
  const note1 = f('countsNote.chart1'); const note2 = f('countsNote.chart2Ytd');
  const nonCountingRow = rows.some((r) => r.tricare || r.discount);
  const r14 = nonCountingRow && note1 === null && note2 === null;

  // R1 to R3: the sums, one finding per defect
  const r1gaps = [];
  for (const r of rows) if (r.price !== r.you + r.plan + r.other) { flag('math-error', r.at); r1gaps.push(Math.abs(r.price - (r.you + r.plan + r.other))); r.finding = true; }
  const cols = { youPaid: 'you', planPaid: 'plan', otherPayments: 'other', drugPrice: 'price' };
  const r2 = new Set();
  for (const [col, k] of Object.entries(cols)) {
    const gap = Math.abs(cents(f(`chart1.totals.${col}`)) - rows.reduce((s, r) => s + r[k], 0));
    if (gap && !r1gaps.includes(gap)) { flag('math-error', `chart1.totals.${col}`); r2.add(col); }
  }
  for (const [c2, c1] of [['youPaid', 'youPaid'], ['planPaid', 'planPaid'], ['otherPayments', 'otherPayments'], ['totalDrugCosts', 'drugPrice']]) {
    if (cents(f(`chart2.month.${c2}`)) !== cents(f(`chart1.totals.${c1}`)) && !r2.has(c1)) flag('math-error', `chart2.month.${c2}`);
  }
  // R4, R5: the Out-of-Pocket figures
  const ytdOop = cents(f('oop.ytd')); const table = cents(f('oop.stageTable'));
  if (ytdOop !== table) flag('math-error', 'oop.stageTable');
  const countYtd = note2 !== null ? moneyIn(note2) : cents(f('chart2.ytd.otherPayments'));
  const countMonth = note1 !== null ? moneyIn(note1) : cents(f('chart1.totals.otherPayments'));
  const basic = /\bbasic\b/.test(String(f('planDesign') ?? ''));
  if (basic && !r14 && (ytdOop !== cents(f('chart2.ytd.youPaid')) + countYtd || cents(f('oop.month')) !== cents(f('chart1.totals.youPaid')) + countMonth)) flag('troop-miscount', 'oop');
  // R6, R7: the stage label and what happens next, against Chart 3's own figure
  const shown = Number((/Stage (\d)/.exec(String(f('stage.current.column') ?? '')) || [])[1]);
  const ded615 = moneyIn(f('stage.deductibleAmount')) === P.ded;
  if (shown === 3 && table < P.thr) flag('benefit-phase-error', 'stage.current');
  if (shown === 1 && table >= P.ded && !member.eh) flag('benefit-phase-error', 'stage.current');
  if (shown === 2 && table < P.ded && !member.eh && !nonCountingRow && note2 === null && ded615) flag('benefit-phase-error', 'stage.current');
  if (shown === 2 && table >= P.thr) flag('benefit-phase-error', 'stage.current');
  const thr = moneyIn(f('stage.threshold'));
  if (shown === 2 && moneyIn(f('stage.current.whatHappensNext')) !== thr - table) flag('math-error', 'stage.current.whatHappensNext');
  // R8 to R10: the printed parameters, the stage names, the deductible sentence
  const ded = moneyIn(f('stage.deductibleAmount'));
  if (ded !== null && ded > P.ded) flag('deductible-misapplied', 'stage.deductibleAmount');
  if (thr !== P.thr) flag('benefit-phase-error', 'stage.threshold');
  const labels = []; for (let i = 0; f(`stage.labels[${i}]`) !== undefined; i++) labels.push(f(`stage.labels[${i}]`));
  if (labels.length !== MODEL_LABELS.length || labels.some((l, i) => l !== MODEL_LABELS[i])) flag('benefit-phase-error', 'stage.labels');
  if (shown === 1 && !member.eh && f('stage.deductibleText') !== DED_SENTENCE) flag('deductible-misapplied', 'stage.deductibleText');
  // R11: each row, from TrOOP before it (a range when the notes are missing)
  const monthYou = rows.reduce((s, r) => s + r.you, 0); const monthOther = rows.reduce((s, r) => s + r.other, 0);
  const monthCount = rows.reduce((s, r) => s + counting(r), 0);
  const ytdYou = cents(f('chart2.ytd.youPaid')); const ytdOther = cents(f('chart2.ytd.otherPayments'));
  const priorLo = (ytdYou - monthYou) + (r14 ? 0 : countYtd - monthCount);
  const priorHi = (ytdYou - monthYou) + (r14 ? ytdOther - monthOther : countYtd - monthCount);
  let lo = priorLo; let hi = priorHi;
  const anyEh = rows.some((r) => r.eh);
  for (const r of [...rows].sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
    r.lo = lo; r.hi = hi;
    const months = Math.max(1, Math.ceil(Number((/(\d+) day/.exec(r.supply) || [])[1] || 30) / 30));
    if (partB(r)) { flag('wrong-part', r.at); r.finding = true; } else if (zoster(r) && r.you > 0) { flag('vaccine-cost-sharing', r.at); r.finding = true; } else if (insulin(r) && hi < P.thr && r.you > Math.min(months * P.ins, r.price * P.share)) { flag('ira-insulin-cap-not-applied', r.at); r.finding = true; } else if (lo >= P.thr && r.you > 0) { flag('oop-max-exceeded', r.at); r.finding = true; } else if (anyEh && hi < P.thr && r.you > P.lisMax) { flag('lis-copay-not-applied', r.at); r.finding = true; }
    lo += r.you + counting(r); hi += r.you + (r14 ? r.other : counting(r));
  }
  // R12, R13, R14
  const claims = /^([A-Za-z]+) (\d{4})$/.exec(String(f('claimsFor') ?? ''));
  const nd = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(f('noticeDate') ?? ''));
  if (claims && nd) {
    const m = new Date(`${claims[1]} 1, ${claims[2]} UTC`).getUTCMonth() + 1; const y = Number(claims[2]);
    const due = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
    if (`${nd[3]}-${nd[1]}-${nd[2]}` > due) flag('late-notice', 'noticeDate');
  }
  if (f('pageNumbers') === null) flag('missing-required-section', 'pageNumbers');
  if (f('footer') === null) flag('missing-required-section', 'footer');
  if (r14) flag('missing-required-section', 'countsNote');

  // guards on the rows with no finding, by the stage TrOOP before them gives (both ends of the range)
  for (const r of rows.filter((x) => !x.finding)) {
    const stage = (t) => (t < P.ded ? 1 : t < P.thr ? 2 : 3); const s = stage(r.lo);
    if (s !== stage(r.hi)) continue;
    const g = (ok, what) => { if (!ok) guards.push(`${r.at}: ${what}`); };
    if (insulin(r) || zoster(r)) {
      if (r.discount || r.other) g(r.other === Math.round(r.price * (s === 2 ? P.d2 : s === 3 ? P.d3 : 0)), 'the discount at its stage\'s rate');
      else g(s === 1, 'no discount outside Stage 1');
      continue;
    }
    if (member.eh) {
      if (s === 1) g(r.you + r.other === r.price && r.plan === 0, 'Extra Help below the deductible pays the rest of the price');
      else if (s === 2) g(r.you + r.other === Math.round(r.price * P.share), 'the Extra Help share is 25%');
      else g(r.you === 0, 'nothing in Stage 3');
    } else if (s === 1) g(r.you === r.price, 'the full price in Stage 1');
    else if (s === 2) g(r.you + (r.tricare ? r.other : 0) === Math.round(r.price * P.share), 'a 25% share in Stage 2');
    else g(r.you === 0, 'nothing in Stage 3');
  }
  if (nonCountingRow && (note1 === null) !== (note2 === null)) guards.push('the counts notes print together on a month with a non-counting payer');
  if (claims) for (const r of rows) { const m = /^(\d{2})\//.exec(String(r.date)); if (!m || Number(m[1]) !== new Date(`${claims[1]} 1, ${claims[2]} UTC`).getUTCMonth() + 1) guards.push(`${r.at}: filled outside the claims month`); }
  if (cents(f('chart1.monthTotalDrugCosts')) !== cents(f('chart1.totals.drugPrice'))) guards.push('the month\'s Total Drug Costs are the Drug Price total');
  return { found, guards };
}
