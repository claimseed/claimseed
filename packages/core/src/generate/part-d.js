// part-d.js — the monthly Part D Explanation of Benefits (type part-d-eob, 42 CFR 423.128(e)) of one fictional defined
// standard stand-alone PDP for 2026, in the order of the CMS CY 2026 model: the member's fills simulated from January
// (part-d-engine.js prices each one), the Claims-for month's fills printed in Chart 1, the month and year-to-date totals
// in Chart 2, the payment stage in Chart 3. The model's fixed text is quoted from its snapshot (the stock's `cms` and
// `cmsShort`), claimseed's own lines are the clean side's (data/part-d-eob/stock-content.json), the drugs are
// reference-data/part-d/catalog.json's. The scenario names the items by id (table r2-table-partd §3); a row item names
// its row. Keys starting with "_" are not printed.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeRng, intBetween, pickOne, shuffle } from './rng.js';
import { FACILITY_PARTS, PLACES, STREET_NAMES } from './lexicon.js';
import { makeBeneficiary } from './entities.js';
import { phone555, digits, memberId as planMemberId } from './identifiers.js';
import { listFields } from './fixed-parts.js';
import { priceFill, stageOf, whatNext, priceChange, PARAMS, PAYER } from './part-d-engine.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PARTD_TYPE = 'part-d-eob';
export const TEXT = JSON.parse(fs.readFileSync(path.join(HERE, '../../data/part-d-eob/stock-content.json'), 'utf-8'));
export const CATALOG = JSON.parse(fs.readFileSync(path.join(HERE, '../../reference-data/part-d/catalog.json'), 'utf-8'));
const ITEMS = JSON.parse(fs.readFileSync(path.join(HERE, '../../data/part-d-eob/items.json'), 'utf-8'));
export const SNAP = 'cms-partd-eob-model-2026';
export const MODEL = { ...TEXT.cms[SNAP], ...TEXT.cmsShort[SNAP] };
export const PAGES = 6;
export const GENERICS = Object.keys(CATALOG.products).filter((k) => CATALOG.products[k].kind === 'generic');

const fail = (what) => Object.assign(new Error(`part-d-eob: ${what}`), { code: 'SCENARIO' });
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fill = (t, vars) => String(t).replace(/\{([A-Za-z]+)\}/g, (m, k) => { if (!own(vars, k)) throw fail(`no value for ${k}`); return String(vars[k]); });
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const fillSq = (t, vars) => squash(fill(t, vars));
export const money = (cents) => `$${(cents / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const amt = (cents) => money(cents).slice(1);   // the model prints its own "$" before an amount insert
const dollars = (cents) => Math.round(cents) / 100;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const lastDay = (m) => new Date(Date.UTC(2026, m, 0)).getUTCDate();
const pad = (n) => String(n).padStart(2, '0');
export const SEVERITY = { 'math-error': 'medium', 'troop-miscount': 'high', 'benefit-phase-error': 'high', 'deductible-misapplied': 'high',
  'oop-max-exceeded': 'high', 'ira-insulin-cap-not-applied': 'high', 'vaccine-cost-sharing': 'high', 'wrong-part': 'medium',
  'lis-copay-not-applied': 'high', 'late-notice': 'medium', 'missing-required-section': 'medium' };
const KIND_OF = { generic: 'generic', insulin: 'insulin', vaccine: 'vaccine', flu: 'partB', pneumococcal: 'partB', covid: 'partB' };

// The items: kind, location (a row as chart1.rows[j]), related location, grade, the row's drug when on a row, and the
// scenario facts they need (`on`). The engine and the build check the rest of each condition (see `build`).
const ROW = 'row';
const ERRORS = {
  'E1-a': { kind: 'math-error', field: 'oop.stageTable', related: 'oop.ytd', settled: 'model', on: () => true },
  'E1-b': { kind: 'troop-miscount', field: 'oop', related: 'stage.current.whatHappensNext', settled: 'regulation', on: (c) => !c.extraHelp },
  'E2-s3': { kind: 'benefit-phase-error', field: 'stage.current', settled: 'regulation', on: (c) => c.stage === 2 },
  N2: { kind: 'benefit-phase-error', field: 'stage.current', settled: 'regulation', on: (c) => c.stage === 2 && !c.extraHelp },
  'E2-s2': { kind: 'benefit-phase-error', field: 'stage.current', settled: 'regulation', on: (c) => c.stage === 1 && !c.extraHelp && !c.tricare },
  N3: { kind: 'benefit-phase-error', field: 'stage.current', settled: 'model', on: (c) => c.landsOnThreshold },
  'E2-next': { kind: 'math-error', field: 'stage.current.whatHappensNext', settled: 'model', on: (c) => c.stage === 2 },
  N1: { kind: 'deductible-misapplied', field: 'stage.deductibleAmount', settled: 'regulation', on: (c) => c.stage === 2 && !c.extraHelp },
  'E3-t': { kind: 'benefit-phase-error', field: 'stage.threshold', settled: 'regulation', on: (c) => c.stage === 1 },
  E4: { kind: 'benefit-phase-error', field: 'stage.labels', settled: 'regulation', on: (c) => c.stage === 2 },
  E5: { kind: 'oop-max-exceeded', field: ROW, drug: ['generic'], related: 'oop', settled: 'regulation', on: (c) => c.stage === 3 && !c.landsOnThreshold },
  'E6-a': { kind: 'ira-insulin-cap-not-applied', field: ROW, drug: ['insulin'], settled: 'regulation', on: (c) => c.stage === 1 },
  'E6-b': { kind: 'ira-insulin-cap-not-applied', field: ROW, drug: ['insulin'], settled: 'regulation', on: (c) => c.stage === 2 },
  'E6-c': { kind: 'ira-insulin-cap-not-applied', field: ROW, drug: ['insulin'], settled: 'regulation', on: (c) => c.stage <= 2 },
  E7: { kind: 'vaccine-cost-sharing', field: ROW, drug: ['vaccine'], settled: 'regulation', on: (c) => c.stage <= 2 },
  E8: { kind: 'wrong-part', field: ROW, drug: ['flu', 'pneumococcal', 'covid'], settled: 'model', on: () => true },
  'E9-row': { kind: 'math-error', field: ROW, drug: ['generic'], related: 'chart1.totals.planPaid', settled: 'model', on: () => true },
  'E9-tot': { kind: 'math-error', field: 'chart1.totals.planPaid', related: 'chart2.month.planPaid', settled: 'model', on: () => true },
  'E9-c2': { kind: 'math-error', field: 'chart2.month.planPaid', related: 'chart1.totals.planPaid', settled: 'model', on: () => true },
  'E10-t': { kind: 'missing-required-section', field: 'countsNote', settled: 'model', on: (c) => c.tricare },
  'E10-m': { kind: 'missing-required-section', field: 'countsNote', settled: 'model', on: (c) => c.stage === 2 && !c.tricare },
  E11: { kind: 'troop-miscount', field: 'oop', related: 'stage.current.whatHappensNext', settled: 'model', on: (c) => c.tricare },
  'E12-b': { kind: 'troop-miscount', field: 'oop', related: 'stage.current.whatHappensNext', settled: 'regulation', on: (c) => c.extraHelp },
  'E12-c': { kind: 'lis-copay-not-applied', field: ROW, drug: ['generic'], settled: 'regulation', on: (c) => c.extraHelp && c.stage === 2 },
  E13: { kind: 'late-notice', field: 'noticeDate', related: 'claimsFor', settled: 'regulation', on: (c) => c.month <= 10 },
  E16: { kind: 'deductible-misapplied', field: 'stage.deductibleText', settled: 'regulation', on: (c) => c.stage === 1 && !c.extraHelp },
  'E19-p': { kind: 'missing-required-section', field: 'pageNumbers', settled: 'model', on: () => true },
  'E19-f': { kind: 'missing-required-section', field: 'footer', settled: 'model', on: () => true },
};
const DECOYS = {
  D1: { kind: 'negative-price-change', field: ROW, drug: ['generic'], settled: 'model', on: (c) => c.month >= 2 && !c.extraHelp },
  D2: { kind: 'lis-lower-share', field: ROW, drug: ['generic'], settled: 'regulation', on: (c) => c.extraHelp && c.stage === 2 },
  D4: { kind: 'insulin-capped-in-deductible', field: ROW, drug: ['insulin'], days: 90, settled: 'regulation', on: (c) => c.stage === 1 },
  D5: { kind: 'vaccine-free-in-deductible', field: ROW, drug: ['vaccine'], settled: 'regulation', on: (c) => c.stage === 1 },
  D9: { kind: 'tricare-not-counted', field: 'oop', relatedRow: true, drug: ['generic'], settled: 'model', on: (c) => c.tricare },
  D11: { kind: 'lis-no-deductible-stage', field: 'stage.deductibleAmount', related: 'stage.current.column', settled: 'model', on: (c) => c.extraHelp },
  D12: { kind: 'whole-dollar-amounts', field: ROW, drug: ['generic'], settled: 'model', on: () => true },
  D19: { kind: 'plan-member-id', field: 'memberId', settled: 'model', on: () => true },
};
const STAGE_LABEL = ['E2-s3', 'N2', 'E2-s2', 'N3'];
const PART_B = ERRORS.E8.drug;
// errors that change an Out-of-Pocket figure (none shares a scenario with a stage-label error)
const OOP_CHANGING = ['E1-a', 'E1-b', 'E5', 'E6-a', 'E6-b', 'E6-c', 'E7', 'E11', 'E12-b', 'E12-c'];
const NEVER_TOGETHER = [['E11', 'D9'], ['D4', 'E6-a'], ['E9-row', 'E9-tot'], ['E9-row', 'E9-c2'], ['E9-tot', 'E9-c2'], ['E10-t', 'E10-m'],
  ['E2-next', 'E1-b'], ['E2-next', 'E3-t'], ['E2-next', 'E11'], ['E2-next', 'E12-b'], ['E1-a', 'E1-b'], ['E1-a', 'E11'], ['E1-a', 'E12-b'], ['E1-b', 'E11'], ['E1-b', 'E12-b'], ['E11', 'E12-b'],
  ['E5', 'E1-a'], ['E5', 'E1-b'], ['E5', 'E11'], ['E5', 'D9'], ['E10-t', 'E1-b'], ['E10-t', 'E11'], ['E10-m', 'E1-b'], ['E10-m', 'E11'], ['E16', 'E2-s2'],
  ...STAGE_LABEL.map((x) => ['E2-next', x])];

export function checkPartDScenario(sc) {
  const month = sc.month;
  if (!Number.isInteger(month) || month < 1 || month > 11) throw fail('a claims month from January to November 2026');
  if (![1, 2, 3].includes(sc.stage)) throw fail('stage');
  for (const k of ['extraHelp', 'tricare', 'landsOnThreshold']) if (sc[k] !== undefined && typeof sc[k] !== 'boolean') throw fail(k);
  const ctx = { month, stage: sc.stage, extraHelp: !!sc.extraHelp, tricare: !!sc.tricare, landsOnThreshold: !!sc.landsOnThreshold,
    thresholdMonth: sc.thresholdMonth ?? null, historyInsulin: sc.historyInsulin ?? null };
  if (ctx.extraHelp && ctx.tricare) throw fail('one other payer kind per member');
  if (ctx.landsOnThreshold !== (ctx.stage === 3 && ctx.thresholdMonth === null)) throw fail('Stage 3 is reached this month on the last fill, or in an earlier month (thresholdMonth)');
  if (ctx.thresholdMonth !== null && !(Number.isInteger(ctx.thresholdMonth) && ctx.thresholdMonth >= 2 && ctx.thresholdMonth < month && ctx.stage === 3)) throw fail('thresholdMonth');
  if (ctx.historyInsulin !== null && !(Number.isInteger(ctx.historyInsulin) && ctx.historyInsulin >= 2 && ctx.historyInsulin < month && ctx.stage === 2 && !ctx.extraHelp)) throw fail('historyInsulin');
  if (ctx.extraHelp && ctx.stage !== 2) throw fail('the Extra Help member is in Stage 2');
  if (!Array.isArray(sc.fills) || sc.fills.length < 1 || sc.fills.length > 4) throw fail('one to four fills (Chart 1 holds four on its page)');
  const fills = sc.fills.map((f) => {
    if (!f || typeof f !== 'object' || !own(KIND_OF, f.drug) || Object.keys(f).some((k) => !['drug', 'days', 'tricare'].includes(k))) throw fail('a fill');
    if (f.days !== undefined && !(f.drug === 'insulin' && [30, 90].includes(f.days))) throw fail('days on an insulin fill only, 30 or 90');
    if (f.tricare !== undefined && !(f.tricare === true && f.drug === 'generic' && ctx.tricare && ctx.stage === 2)) throw fail('TRICARE on a Stage 2 generic of a TRICARE member');
    if (ctx.extraHelp && f.drug !== 'generic') throw fail('generics only for the Extra Help member');
    if (ctx.stage === 3 && ['insulin', 'vaccine'].includes(f.drug)) throw fail('no applicable drug in Stage 3');
    return { drug: f.drug, days: f.days ?? (f.drug === 'insulin' ? 30 : null), tricare: !!f.tricare };
  });
  if (ctx.tricare && !fills.some((f) => f.tricare)) throw fail('a TRICARE member has a TRICARE row');
  const list = (xs, table, what) => {
    if (xs !== undefined && !Array.isArray(xs)) throw fail(what);
    return (xs || []).map((m) => {
      if (!m || typeof m !== 'object' || !own(table, m.op) || Object.keys(m).some((x) => !['op', 'args'].includes(x))) throw fail(`unknown ${what}`);
      const it = table[m.op]; const a = m.args ?? {};
      if (!a || typeof a !== 'object' || Array.isArray(a)) throw fail(`${m.op} args`);
      const onRow = it.field === ROW || !!it.relatedRow;
      if (Object.keys(a).some((k) => k !== 'row') || (onRow !== (a.row !== undefined))) throw fail(`${m.op} names its row, and only a row item does`);
      if (onRow) {
        if (!Number.isInteger(a.row) || a.row < 0 || a.row >= fills.length) throw fail(`${m.op} row`);
        const f = fills[a.row];
        if (!it.drug.includes(f.drug)) throw fail(`${m.op} is not on a ${f.drug} row`);
        if (it.days && f.days !== it.days) throw fail(`${m.op} is a ${it.days}-day fill`);
        if (m.op === 'D9' && !f.tricare) throw fail('D9 names a TRICARE row');
        if (['E6-b', 'E6-c'].includes(m.op) && f.days !== 30) throw fail(`${m.op} is a 30-day fill`);
      }
      if (!it.on(ctx)) throw fail(`${m.op} is not on this EOB`);
      return { id: m.op, it, row: a.row ?? null };
    });
  };
  const errors = list(sc.mutations, ERRORS, 'mutation'); const decoys = list(sc.decoys, DECOYS, 'decoy');
  const ids = [...errors, ...decoys].map((x) => x.id); const has = (id) => ids.includes(id);
  if (new Set(ids).size !== ids.length) throw fail('an item named twice');
  for (const [x, y] of NEVER_TOGETHER) if (has(x) && has(y)) throw fail(`${x} and ${y} on one EOB`);
  if (ids.filter((i) => STAGE_LABEL.includes(i)).length > 1) throw fail('one stage-label error per EOB');
  if (ids.some((i) => STAGE_LABEL.includes(i)) && ids.some((i) => OOP_CHANGING.includes(i))) throw fail('no Out-of-Pocket change beside a stage label');
  const rowItems = [...errors, ...decoys].filter((x) => x.it.field === ROW).map((x) => x.row);
  if (new Set(rowItems).size !== rowItems.length) throw fail('one item per row');
  // the facts some items need
  if (has('E10-t') && !fills.some((f) => f.tricare)) throw fail('E10-t needs a TRICARE row');
  if (has('E10-m') && !(fills.filter((f) => f.drug === 'insulin' || f.drug === 'vaccine').length > [...errors].filter((e) => e.id === 'E7').length)) throw fail('E10-m needs a discount row besides E7\'s');
  if (has('E2-s2') && fills.some((f) => f.drug === 'insulin' || f.drug === 'vaccine')) throw fail('E2-s2 needs no discount row');
  if (has('D4') && !fills.some((f) => f.drug === 'generic')) throw fail('D4 sits beside a full-price row');
  if (has('E9-row') && ctx.stage === 3) throw fail('E9-row on a row with a Plan Paid to misprint');
  if (fills.some((f, j) => PART_B.includes(f.drug) && !errors.some((e) => e.id === 'E8' && e.row === j))) throw fail('a Part B vaccine row is E8\'s');
  if (has('D5') && !fills.some((f) => f.drug === 'generic')) throw fail('D5 sits beside a full-price row');
  return { ctx, fills, errors, decoys, ids };
}

/**
 * generatePartD({ scenario, sc, seed }) -> { data, fields, errors, decoys, notice, member, plan }
 */
export function generatePartD({ scenario, sc, seed }) {
  const { ctx, fills, errors: errs, decoys: decs, ids } = checkPartDScenario(sc);
  const has = (id) => ids.includes(id);
  const rowOf = (id) => [...errs, ...decs].find((x) => x.id === id)?.row ?? null;
  for (let attempt = 0; attempt < 400; attempt++) {
    const rng = makeRng(seed, PARTD_TYPE, scenario, attempt || '');
    const built = build(rng, ctx, fills, has, rowOf);
    if (built) return finish(rng, built, ctx, errs, decs, has, rowOf, sc);
  }
  throw fail('no history fits this scenario');
}

// One draw of the member's year: the regimen, the months before (summed only), the Claims-for month's fills priced by
// the engine, as the plan applied them. Returns null when the draw misses a condition (the caller draws again).
function build(rng, ctx, fills, has, rowOf) {
  const { month } = ctx;
  const regimen = shuffle(rng, GENERICS).slice(0, intBetween(rng, 2, 3));
  const others = GENERICS.filter((g) => !regimen.includes(g));
  const base = Object.fromEntries(GENERICS.map((g) => [g, 4 * intBetween(rng, 300, ctx.stage === 1 ? 1000 : 2300)]));   // a 30-day price from $12.00, in $0.04 steps
  const firstPrice = {};
  const ytd = { you: 0, plan: 0, other: 0, counting: 0, nonCounting: 0, total: 0 };
  let troop = 0;
  const book = (r, price) => { ytd.you += r.you; ytd.plan += r.plan; ytd.other += r.other; ytd.counting += r.extraHelp; ytd.nonCounting += r.tricare + r.discount; ytd.total += price; troop = r.troopAfter; };
  // a generic priced to land TrOOP on `goal` (no further than the next boundary)
  const landing = (goal) => {
    const s = stageOf(troop); const gap = goal - troop;
    if (gap <= 0 || s === 3) return;
    const price = s === 1 ? gap : 4 * gap;
    const r = priceFill({ troop, kind: 'generic', price, extraHelp: ctx.extraHelp }); book(r, price);
  };
  const fillTo = (goal) => { while (troop < goal) { const b = troop < PARAMS.deductible ? PARAMS.deductible : PARAMS.threshold; landing(Math.min(goal, b)); } };
  const histFill = (g) => {
    let price = base[g];
    let r; try { r = priceFill({ troop, kind: 'generic', price, extraHelp: ctx.extraHelp }); } catch { fillTo(troop < PARAMS.deductible ? PARAMS.deductible : PARAMS.threshold); r = priceFill({ troop, kind: 'generic', price, extraHelp: ctx.extraHelp }); }
    firstPrice[g] ??= price; book(r, price);
  };
  // the TrOOP the history must reach before the Claims-for month
  const T0 = (() => {
    if (ctx.stage === 1) return null;   // the regimen alone, below the deductible
    if (ctx.thresholdMonth) return PARAMS.threshold;
    if (ctx.landsOnThreshold) return 100 * intBetween(rng, 1880, 2020);
    if (has('N1')) return 100 * intBetween(rng, 760, 1500);
    return 100 * intBetween(rng, ctx.month <= 4 ? 640 : 700, Math.min(1650, 300 + 260 * month));
  })();
  for (let m = 1; m < month; m++) {
    for (const g of regimen) histFill(g);
    if (ctx.historyInsulin === m) {
      if (troop <= PARAMS.deductible) fillTo(PARAMS.deductible + 100 * intBetween(rng, 20, 120));
      const price = 20 * intBetween(rng, 1300, 2000); const r = priceFill({ troop, kind: 'insulin', price, days: 30 }); book(r, price);
    }
    if (T0 !== null) {
      const at = ctx.thresholdMonth ? (m >= ctx.thresholdMonth ? T0 : Math.round(T0 * m / ctx.thresholdMonth * 0.9)) : Math.round(T0 * m / (month - 1));
      if (ctx.historyInsulin && m === ctx.historyInsulin - 1 && at <= PARAMS.deductible) fillTo(PARAMS.deductible + 100 * intBetween(rng, 20, 120));
      else if (!ctx.thresholdMonth || m !== ctx.thresholdMonth) { if (at > troop && !(troop < PARAMS.deductible && at === PARAMS.deductible)) fillTo(at); }
      else fillTo(PARAMS.threshold);
    }
  }
  if (ctx.stage === 1 && troop >= PARAMS.deductible - 10000) return null;
  if (ctx.stage === 2 && (troop < PARAMS.deductible || troop === PARAMS.deductible || troop >= PARAMS.threshold - 30000)) return null;
  if (ctx.thresholdMonth && troop !== PARAMS.threshold) return null;
  const history = { ...ytd, troop };

  // the Claims-for month: dates, then each fill priced by the engine (as applied), in fill-date order
  const days = shuffle(rng, Array.from({ length: lastDay(month) - 2 }, (_, i) => i + 2)).slice(0, fills.length).sort((a, b) => a - b);
  const usedG = new Set(); const rows = [];
  const pickGeneric = (refill) => { const pool = (refill ? regimen : others).filter((g) => !usedG.has(g)); if (!pool.length) return null; const g = pickOne(rng, pool); usedG.add(g); return g; };
  const rxOf = {};
  let t = troop;
  for (const [j, f] of fills.entries()) {
    const item = [...['E5', 'E6-a', 'E6-b', 'E6-c', 'E7', 'E8', 'E9-row', 'E12-c', 'D1', 'D2', 'D4', 'D5', 'D12']].find((id) => has(id) && rowOf(id) === j) || null;
    const st = stageOf(t);
    let kind = KIND_OF[f.drug]; let drug; let price; let refill = false;
    if (kind === 'generic') {
      const last = ctx.landsOnThreshold && j === fills.length - 1;
      const wantRefill = item === 'D1' || (!['D12', 'D2', 'E12-c'].includes(item) && !ctx.extraHelp && !last && rng() < 0.7);
      drug = pickGeneric(wantRefill) || pickGeneric(!wantRefill); if (!drug) return null;
      refill = firstPrice[drug] !== undefined;
      if (item === 'D1' && !refill) return null;
      const step = st === 2 || has('E5') || item === 'E12-c' || item === 'D2' || ctx.extraHelp ? 4 : 1;
      if (item === 'D12') price = (st === 2 ? 400 : 100) * intBetween(rng, st === 2 ? 5 : 18, st === 2 ? 22 : 85);
      else if (item === 'D1') price = step * Math.round(firstPrice[drug] * (1 - intBetween(rng, 30, 120) / 1000) / step);
      else if (item === 'D2') price = 4 * intBetween(rng, 200, 505);                // 25% below the $5.10 copay
      else if (item === 'E12-c') price = 4 * intBetween(rng, 1300, 2600);           // 25% above the $12.65 copay
      else if (ctx.extraHelp) price = 4 * intBetween(rng, 520, 1400);               // 25% above the copay: Extra Help pays the rest
      else if (refill) price = step * Math.round(firstPrice[drug] * (1 + intBetween(rng, 0, 60) / 1000) / step);
      else price = step * Math.round(intBetween(rng, 1200, 9200) / step);
      if (item !== 'D12' && price % 100 === 0) price += step === 4 ? 4 : 1;      // whole-dollar amounts are D12's alone
      if (ctx.landsOnThreshold && j === fills.length - 1) {
        price = 4 * (PARAMS.threshold - t);
        if (price < 2000 || price > 40000) return null;
      }
    } else if (kind === 'insulin') {
      drug = 'insulinGlargine';
      price = 20 * (item === 'E6-c' ? intBetween(rng, 450, 690) : item === 'D4' ? intBetween(rng, 2400, 3500) : item === 'E6-a' ? intBetween(rng, 500, 1000) : intBetween(rng, 1200, 2100));
    } else if (kind === 'vaccine') { drug = 'zosterVaccine'; price = 20 * intBetween(rng, 950, 1150); }
    else { drug = f.drug; price = 100 * { flu: intBetween(rng, 40, 75), pneumococcal: intBetween(rng, 220, 280), covid: intBetween(rng, 120, 160) }[f.drug] + intBetween(rng, 1, 99); }
    const tricare = f.tricare ? Math.max(1, Math.round(price * 0.25 * intBetween(rng, 20, 80) / 100)) : 0;
    let r;
    try { r = priceFill({ troop: t, kind, price, days: f.days ?? 30, extraHelp: ctx.extraHelp, tricare }); } catch { return null; }
    if (kind === 'insulin' && item === 'E6-b' && price * 0.25 <= PARAMS.insulinMonth) return null;
    // as the plan applied it
    const a = { you: r.you, plan: r.plan, other: r.other, otherPayer: r.otherPayer, extraHelp: r.extraHelp, tricare: r.tricare, discount: r.discount };
    if (item === 'E5') { a.you = price / 4; a.plan = price - a.you; }
    if (item === 'E6-a') { a.you = price; a.plan = 0; }
    if (item === 'E6-b') { a.you = price / 4; a.plan = price - a.you - a.other; }
    if (item === 'E6-c') { a.you = PARAMS.insulinMonth; a.plan = price - a.you - a.other; }
    if (item === 'E7') { a.you = st === 1 ? price : price / 4; a.plan = price - a.you - a.other; }
    if (item === 'E12-c') { a.you = price / 4; a.extraHelp = 0; a.other = 0; a.otherPayer = null; }
    const counted = a.you + a.extraHelp;
    if (stageOf(t) !== stageOf(t + counted) && !(ctx.landsOnThreshold && j === fills.length - 1)) {
      if (!(stageOf(t + counted) === 3 && t + counted === PARAMS.threshold && ctx.landsOnThreshold)) return null;   // no fill crosses a boundary as applied
    }
    if (stageOf(t) === 3 && item !== 'E5' && a.you !== 0) return null;
    rxOf[drug] ??= digits(rng, 12);
    rows.push({ j, drug, kind, days: f.days, price, date: `${pad(month)}/${pad(days[j])}/26`, refill, first: firstPrice[drug] ?? price, item, a, troopBefore: t });
    t += counted;
  }
  if (ctx.landsOnThreshold && t !== PARAMS.threshold) return null;
  if (ctx.stage === 1 && t >= PARAMS.deductible) return null;
  if (ctx.stage === 2 && (t >= PARAMS.threshold || t < PARAMS.deductible)) return null;
  if (has('N1') && history.troop < 100 * 700) return null;
  if (has('E2-s2') && t >= PARAMS.deductible) return null;
  if ((has('D4') || has('D5')) && !rows.some((r) => r.kind === 'generic' && r.a.you === r.price)) return null;
  return { regimen, history, rows, troopEnd: t, rxOf };
}

function finish(rng, b, ctx, errs, decs, has, rowOf, sc) {
  const { month } = ctx; const { history, rows } = b;
  const prefix = pickOne(rng, FACILITY_PARTS.prefix);
  const place = pickOne(rng, PLACES); const home = pickOne(rng, PLACES);
  const member = makeBeneficiary(rng, home);
  const plan = {
    name: fill(pickOne(rng, TEXT.planNames), { prefix }), sponsor: fill(pickOne(rng, TEXT.sponsorNames), { prefix }),
    phone: phone555(rng, place.areaCode), tty: '711', website: fill(TEXT.website, { prefix: prefix.toLowerCase() }),
    returnAddress: `${intBetween(rng, 100, 9899)} ${pickOne(rng, STREET_NAMES)}, ${place.city}, ${place.state} ${place.zip}`,
  };
  const pharmacies = shuffle(rng, TEXT.pharmacyNames).slice(0, 2).map((p) => fill(p, { prefix: pickOne(rng, FACILITY_PARTS.prefix) }));
  const memberNo = planMemberId(rng);
  const monthName = `${MONTHS[month - 1]} 2026`;
  const endDate = `${MONTHS[month - 1]} ${lastDay(month)}, 2026`;
  const noticeDate = (() => {
    if (has('E13')) { const m2 = month + 2; return `${pad(m2)}/${pad(intBetween(rng, 1, Math.min(25, lastDay(m2))))}/2026`; }
    const m1 = month + 1; return `${pad(m1)}/${pad(intBetween(rng, 1, lastDay(m1)))}/2026`;
  })();

  // Chart 1 rows as printed
  const S = TEXT;
  const payerLabel = (p) => (p === PAYER.extraHelp ? MODEL.paidByExtraHelp : fill(S.paidBy, { payer: p }));
  const printed = rows.map((r) => {
    const a = { ...r.a };
    if (r.item === 'E9-row') a.planShown = a.plan + 100 * intBetween(rng, 1, 25) + intBetween(rng, 0, 99);
    const display = r.kind === 'partB' ? S.partBVaccines[r.drug] : S.drugNames[r.drug];
    const supply = r.kind === 'vaccine' || r.kind === 'partB' ? S.supplyDose : fill(S.supplyDays, { days: r.days ?? 30 });
    return { r, a, display, supply, pharmacy: pharmacies[r.j % pharmacies.length], change: r.kind === 'generic' && r.refill ? priceChange(r.first, r.price) : 0 };
  });
  const sum = (k) => printed.reduce((s, p) => s + p.a[k], 0);
  const month1 = { you: sum('you'), plan: sum('plan'), other: sum('other'), total: printed.reduce((s, p) => s + p.r.price, 0), counting: sum('extraHelp'), nonCounting: sum('tricare') + sum('discount') };
  const ytd = { you: history.you + month1.you, plan: history.plan + month1.plan, other: history.other + month1.other, total: history.total + month1.total,
    counting: history.counting + month1.counting, nonCounting: history.nonCounting + month1.nonCounting };
  // Out-of-Pocket figures as printed: the plan's (as applied), or the item's misprint
  let oopMonth = month1.you + month1.counting; let oopYtd = ytd.you + ytd.counting;
  if (has('E1-b')) { if (!oopMonth) throw fail('E1-b needs Out-of-Pocket costs this month'); oopYtd -= oopMonth; }
  if (has('E11')) { oopMonth += month1.nonCounting - sum('discount'); oopYtd += sum('tricare'); }
  if (has('E12-b')) { oopMonth = month1.you; oopYtd = ytd.you; }
  let oopChart3 = oopYtd;
  const trueStage = stageOf(ytd.you + ytd.counting);
  if (has('E1-a')) {
    const gap = 100 * intBetween(rng, 5, 60) + intBetween(rng, 0, 99);
    oopChart3 = oopYtd + (oopYtd - gap > PARAMS.deductible + 100 ? -gap : gap);
    if (stageOf(oopChart3) !== stageOf(oopYtd)) throw fail('E1-a keeps Chart 3 in its stage');
  }
  if (['E1-b', 'E11', 'E12-b'].some(has) && stageOf(oopYtd) !== trueStage && !ctx.extraHelp) throw fail('the stage is the same under the printed and the correct figure');
  // the stage printed, by the template the plan used
  let shown = ctx.extraHelp ? 2 : stageOf(oopChart3);
  if (has('N2')) shown = 1; if (has('E2-s2')) shown = 2; if (has('E2-s3')) shown = 3; if (has('N3')) shown = 2;
  if (ctx.landsOnThreshold && !has('N3') && trueStage !== 3) throw fail('the last fill lands on the threshold');
  const deductible = has('N1') ? 100 * pickOne(rng, [625, 635, 640, 650, 660, 675, 680, 690]) : PARAMS.deductible;
  if (has('N1') && history.troop + 0 < deductible) throw fail('N1: the year-to-date figure before the month is at or above the printed deductible');
  const threshold = has('E3-t') ? 100 * pickOne(rng, [1950, 2050, 2150, 2200, 2250, 2300]) : PARAMS.threshold;
  const next = (() => {
    const n = whatNext(shown, oopChart3, { deductible, threshold });
    if (has('E2-next')) return n + (n > 20000 ? -1 : 1) * (100 * intBetween(rng, 10, 150) + intBetween(rng, 0, 99));
    return n;
  })();

  // the counts notes: printed when the month's (or the year's) Other Payments hold an amount that does not count
  const note = (counting) => `${fill(MODEL.countsNote, { amount: amt(counting) })})`;
  let note1 = month1.nonCounting > 0 ? note(month1.counting) : null; let note2 = ytd.nonCounting > 0 ? note(ytd.counting) : null;
  if (has('E10-t') || has('E10-m')) { if (!note1 || !note2) throw fail('both notes would print'); note1 = null; note2 = null; }

  // the printed fields
  const L = MODEL; const f = {};
  const tier = '';
  Object.assign(f, {
    planName: plan.name, planDesign: fill(S.planDesign, { planName: plan.name }), notABill: L.notABill, title: L.title,
    'member.name': member.name, 'member.address': member.addressLines.slice(1).join('\n'), memberId: memberNo,
    noticeDate, claimsFor: monthName,
    'coverBullets.notABill': `${L.b1Lead} ${L.b1Text}`, 'coverBullets.notEveryMonth': `${L.b2Lead} ${L.b2Text}`, 'coverBullets.mistakes': `${L.b3Lead} ${L.b3Text}`,
    memberServices: [fill(L.msCall, { hours: S.hours }), plan.phone, fill(L.msTty, { tty: plan.tty }), fill(L.msWeb, { website: plan.website })].join('\n'),
    languageBox: S.languageLine, largePrint: fill(L.largePrint, { planName: plan.name }), itemizedStatementNotice: S.itemizedStatementNotice,
    pageNumbers: has('E19-p') ? null : fill(S.pageNumber, { page: 2, total: PAGES }),
    footer: has('E19-f') ? null : fill(S.footer, { planName: plan.name, phone: plan.phone, tty: plan.tty, website: plan.website }),
    'chart1.month': monthName, 'oop.month': dollars(oopMonth), 'chart1.monthTotalDrugCosts': dollars(month1.total),
  });
  printed.forEach((p, j) => {
    const pre = `chart1.rows[${j}]`;
    Object.assign(f, {
      [`${pre}.drug`]: p.display, [`${pre}.fillDate`]: p.r.date, [`${pre}.pharmacy`]: p.pharmacy, [`${pre}.rxNumber`]: b.rxOf[p.r.drug] ?? digits(rng, 12),
      [`${pre}.supply`]: p.supply, [`${pre}.youPaid`]: dollars(p.a.you), [`${pre}.planPaid`]: dollars(p.a.planShown ?? p.a.plan), [`${pre}.otherPayments`]: dollars(p.a.other),
      [`${pre}.drugPrice`]: dollars(p.r.price), [`${pre}.otherPayer`]: p.a.otherPayer ? payerLabel(p.a.otherPayer) : null,
      [`${pre}.priceChange`]: `${p.change > 0 ? '+' : ''}${p.change.toFixed(1)}%`, [`${pre}.lowerCostAlternative`]: L.noAlternative,
    });
  });
  const totPlan = has('E9-tot') ? month1.plan + 100 * intBetween(rng, 1, 40) + intBetween(rng, 0, 99) : month1.plan;
  const c2Plan = has('E9-c2') ? month1.plan + (month1.plan > 5000 ? -1 : 1) * (100 * intBetween(rng, 1, 40) + intBetween(rng, 0, 99)) : month1.plan;
  const payersThisMonth = [...new Set(printed.map((p) => p.a.otherPayer).filter(Boolean))];
  Object.assign(f, {
    'chart1.totals.youPaid': dollars(month1.you), 'chart1.totals.planPaid': dollars(totPlan), 'chart1.totals.otherPayments': dollars(month1.other), 'chart1.totals.drugPrice': dollars(month1.total),
    'countsNote.chart1': note1, 'countsNote.chart2Ytd': note2, 'oop.ytd': dollars(oopYtd),
    'chart2.month.youPaid': dollars(month1.you), 'chart2.month.planPaid': dollars(c2Plan), 'chart2.month.otherPayments': dollars(month1.other), 'chart2.month.totalDrugCosts': dollars(month1.total),
    'chart2.ytd.youPaid': dollars(ytd.you), 'chart2.ytd.planPaid': dollars(ytd.plan), 'chart2.ytd.otherPayments': dollars(ytd.other), 'chart2.ytd.totalDrugCosts': dollars(ytd.total),
    'chart2.oopIncludes': [L.inc1, L.inc2, L.inc3].join('\n'), 'chart2.oopExcludes': [L.exc1, L.exc2, L.exc3, L.exc4, L.exc5, L.exc6].join('\n'),
  });
  const labels = has('E4') ? [L.stage1, L.stage2, S.coverageGapLabel, L.stage3.replace('Stage 3', 'Stage 4')] : [L.stage1, L.stage2, L.stage3];
  Object.assign(f, listFields('stage.labels', labels));
  const column = [L.stage1, L.stage2, L.stage3][shown - 1];
  const asOf = shown === 1 ? fill(L.asOf1, { date: endDate, amount: amt(oopChart3) }) : fill(L.asOf2, { date: endDate, amount: amt(oopChart3) });
  const narrative = shown === 1 ? [L.n1Head, fillSq(L.n1a, { tier }), ...(ctx.extraHelp ? [] : [has('E16') ? S.alteredDeductibleSentence : L.deductibleText]), fillSq(L.n1b, { amount: amt(deductible), tier }), asOf]
    : shown === 2 ? [L.n2Head, ...(ctx.extraHelp ? [L.lisStart, fillSq(L.n2aLis, { tier })] : [fillSq(L.n2a, { tier })]), fill(L.n2b, { amount: amt(threshold) }), asOf]
      : [L.n3Head, L.n3a];
  const whn = shown === 1 ? fill(L.next1, { amount: amt(next) }) : shown === 2 ? fill(L.next2, { amount: amt(next) }) : L.next3;
  const about = [ctx.extraHelp ? `${L.stage1}\n${L.about1Lis}` : `${L.stage1}\n${L.about1a} ${fill(L.about1b, { amount: amt(deductible) })}`,
    `${L.stage2}\n${L.about2a} ${fill(L.n2b, { amount: amt(threshold) })}`, `${L.stage3}\n${L.about3a} ${L.next3}`];
  Object.assign(f, {
    'stage.current.column': column, 'stage.current.narrative': narrative.join('\n'), 'stage.current.whatHappensNext': whn,
    'oop.stageTable': dollars(oopChart3), 'stage.deductibleAmount': ctx.extraHelp ? L.cellNA : money(deductible), 'stage.threshold': money(threshold),
    'stage.deductibleText': shown === 1 && !ctx.extraHelp ? (has('E16') ? S.alteredDeductibleSentence : L.deductibleText) : null,
  });
  Object.assign(f, listFields('stage.about', about));
  const ch = { mapd: '', year: 2026 };
  f.chart4 = [L.c4Sub, fill(L.c4Intro, { year: 2026 }), fill(L.c4None, { year: 2026 }), L.c4UnderHead, fillSq(L.c4Under, { ...ch, pdp: '3' })].join('\n');
  const who = { planName: plan.name, phone: plan.phone, tty: plan.tty, website: plan.website };
  Object.assign(f, {
    'rights.mistakes': [fill(L.rMistakes, who), L.rShip].join('\n'),
    'rights.options': [L.rOptions1, fill(L.rOptions2, who), fillSq(L.rOptions3, { mapd: '', pdp: 'Chapter 7' })].join('\n'),
    'rights.extraHelp': L.rExtraHelp, 'rights.spap': L.rSpap, 'rights.mppp': L.rMppp,
    'rights.appeal': [fillSq(L.rAppeal1, { mapd: '', pdp: 'Chapter 7' }), L.rAppeal2].join('\n'),
    'rights.problems': [L.rProblems, fillSq(L.rCh5, { mapd: '', pdp: 'Chapter 5' }), fillSq(L.rCh7, { mapd: '', pdp: 'Chapter 7' })].join('\n'),
    'rights.eoc': [fill(L.rEoc, who), ...(ctx.extraHelp ? [L.rEocLis] : [])].join('\n'),
  });

  // the key's entries
  const ns = (x) => `${PARTD_TYPE}.${x}`;
  const loc = (x) => (x.it.field === ROW ? `chart1.rows[${x.row}]` : x.it.field);
  const entry = (x) => {
    const out = { kind: x.it.kind, fieldRef: ns(loc(x)), lineRef: null, settled: x.it.settled, rule: ITEMS.rules[x.id], note: ITEMS.notes[x.id] };
    if (!out.rule || !out.note) throw fail(`no rule or note for ${x.id}`);
    const rel = x.id === 'E3-t' ? (shown === 2 ? 'stage.current.whatHappensNext' : null) : x.it.relatedRow ? `chart1.rows[${x.row}]` : x.it.related;
    if (rel) out.relatedFieldRef = ns(rel);
    return out;
  };
  const errors = errs.map((e) => ({ ...entry(e), severity: SEVERITY[e.it.kind] }));
  const decoys = decs.map((x, i) => ({ id: `decoy-${i + 1}`, ...entry(x) }));
  locationProblems(errors, decoys);
  const notice = { kind: 'monthly', month: `2026-${pad(month)}`, stage: trueStage, extraHelp: ctx.extraHelp, tricare: ctx.tricare, discount: ytd.nonCounting - sum('tricare') > 0 };
  const view = { shown, labels, cells: stageCells(shown, labels.length, ctx.extraHelp, oopChart3, deductible, threshold, has('E4')), month: monthName,
    payers: payersThisMonth, rows: printed.map((p) => ({ whole: p.r.item === 'D12', troopBefore: p.r.troopBefore, kind: p.r.kind })), plan, pharmacies };
  const data = { [PARTD_TYPE]: f, _view: view, _kind: 'monthly' };
  return { data, fields: f, errors, decoys, notice, member, plan, sc };
}

// Chart 3's cells under the stage labels, by the template of the stage printed: the current stage's cell holds the
// year-to-date figure, an earlier stage "lasts until", a later one "starts when" (E4 adds the coverage-gap cell)
function stageCells(shown, n, lis, oop, deductible, threshold, gap) {
  const L = MODEL; const reach = (x) => fill(L.cellReach, { amount: amt(x) });
  const cur = { amount: money(oop) };
  const s1 = shown === 1 ? cur : lis ? { top: L.cellNA } : { top: L.cellLasts, text: reach(deductible) };
  const s2 = shown === 2 ? cur : shown === 1 ? { top: L.cellStarts, text: reach(deductible) } : { top: L.cellLasts, text: reach(threshold) };
  const s3 = shown === 3 ? cur : { top: L.cellStarts, text: reach(threshold) };
  const cells = gap ? [s1, s2, { text: fill(TEXT.coverageGapCell, { amount: money(503000) }) }, s3] : [s1, s2, s3];
  if (cells.length !== n) throw fail('one cell per stage label');
  return cells;
}

function locationProblems(errors, decoys) {
  const within = (a, b) => a === b || b.startsWith(`${a}.`) || b.startsWith(`${a}[`);
  const locs = (x) => [x.fieldRef, x.relatedFieldRef].filter(Boolean);
  const all = [...errors, ...decoys].map((x) => x.fieldRef);
  if (new Set(all).size !== all.length) throw fail('two items at one field');
  if (decoys.some((d) => errors.some((e) => locs(d).some((a) => locs(e).some((b) => within(a, b)))))) throw fail('a decoy at an error\'s field');
  if (errors.some((e, i) => errors.some((g, j) => i !== j && e.kind === g.kind && (within(e.fieldRef, g.fieldRef) || within(g.fieldRef, e.fieldRef))))) throw fail('two errors of one kind at one field');
}
