// abn.js — the Advance Beneficiary Notice of Non-coverage (type abn): form CMS-R-131, the 2026 English form, from a
// fictional notifier to a patient with Original Medicare. Two kinds: professional (a physician practice, a physical
// therapy practice, an independent laboratory or an eye practice; always with the patient's later MSN, built from
// the same claims) and hospital-outpatient (standalone). The form's fixed text is CMS's own (the stock's
// cms.cms-r-131-2026 group, held to the snapshot); the notifier fills only the blanks. The scenario names the items by
// id (E1, D12 and so on, as docs/error-taxonomy.md describes their kinds); each item changes one printed field and is
// keyed where the notice prints it. Keys starting with "_" are not printed.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeRng, intBetween, pickOne, pickWeighted } from './rng.js';
import { makePlace, makeBeneficiary } from './entities.js';
import { FACILITY_PARTS, SPECIALTIES, STREET_NAMES } from './lexicon.js';
import { syntheticNpi, phone555, digits } from './identifiers.js';
import { CATALOG, service, serviceLine } from './encounter.js';
import { markOutcomes } from './msn-companion.js';
import { ANNUAL } from './rules.js';
import { addDays, daysBetween } from './dates.js';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data');
export const ABN_TYPE = 'abn';
export const TEXT = JSON.parse(fs.readFileSync(path.join(DATA, ABN_TYPE, 'stock-content.json'), 'utf-8'));
const ITEMS = JSON.parse(fs.readFileSync(path.join(DATA, ABN_TYPE, 'items.json'), 'utf-8'));
export const CMS = TEXT.cms['cms-r-131-2026']; export const SHORT = TEXT.cmsShort['cms-r-131-2026'];

const fail = (what) => Object.assign(new Error(`abn: ${what}`), { code: 'SCENARIO' });
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fill = (t, vars) => String(t).replace(/\{([A-Za-z]+)\}/g, (m, k) => { if (!own(vars, k)) throw fail(`no value for ${k}`); return String(vars[k]); });
const mdy = (iso) => { const [y, m, d] = iso.split('-'); return `${m}/${d}/${y}`; };
const money = (x) => `$${x.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const up5 = (x) => Math.ceil(x / 5 - 1e-9) * 5; const round5 = (x) => Math.max(5, Math.round(x / 5) * 5);

export const KINDS = ['professional', 'hospital-outpatient'];
export const NOTIFIERS = { professional: ['practice', 'therapy', 'lab', 'eye'], 'hospital-outpatient': ['hospital'] };
const SPECIALTY = { practice: 'IM', therapy: 'PT', lab: 'LAB', eye: 'OPH' };
export const BLOCKS = ['opening', 'whatToDoNow', 'chooseOne', 'otherInsurance'];   // E11a and E11c take one of these
export const DATE_RULES = { professional: ['before', 'same-day', 'after', 'mid-course', 'long-course'], 'hospital-outpatient': ['standalone'] };
const COURSE_RULES = ['mid-course', 'long-course'];
// The reason classes: every class but never-covered is a reason under §1862(a)(1) (mandatory use).
export const REASON_CLASSES = ['notNecessary', 'tooFrequent', 'therapy', 'therapyFrequency', 'neverCovered'];
const FORMS = ['service', 'course', 'reduction'];
const OPTION_LABELS = [1, 2, 3].map((n) => CMS[`option${n}Lead`].split(':')[0]);
export const SEVERITY = { 'abn-option-error': 'high', 'liability-without-valid-notice': 'high', 'missing-clinical-rationale': 'medium',
  'routine-abn-prohibited': 'medium', 'missing-required-section': 'medium', 'altered-standard-form': 'low', 'unspecified-reduction': 'medium' };

// The items: kind, the field they sit at (a row's cells as items[r]), grade, the kind of notice they go on (`on`), and
// their own condition on the scenario's facts (`check`). `row` items take { row } (default 0).
const hosp = (c) => c.kind === 'hospital-outpatient' && c.use === 'mandatory';
const prof = (c) => c.kind === 'professional';
const ERRORS = {
  E1: { kind: 'abn-option-error', field: () => 'options.selected', settled: 'form-instructions', on: hosp, check: (c) => c.option !== null },
  E3: { kind: 'liability-without-valid-notice', field: () => 'signature.date', settled: 'manual', on: (c) => prof(c) && c.use === 'mandatory', check: (c) => c.dates === 'after' && c.signed && c.option === 1, related: 'first' },
  E5: { kind: 'missing-clinical-rationale', field: (a) => `items[${a.row}].reason`, settled: 'manual', on: hosp, row: true },
  E6: { kind: 'routine-abn-prohibited', field: () => 'items[0]', settled: 'manual', on: hosp, check: (c) => c.rows.length === 1 },
  E7: { kind: 'missing-required-section', field: (a) => `items[${a.row}].cost`, settled: 'form-instructions', on: hosp, row: true },
  E9: { kind: 'missing-required-section', field: (a) => `notifier.${a.field}`, settled: 'form-instructions', on: hosp, args: { field: ['phone', 'address'] } },
  E11a: { kind: 'altered-standard-form', field: (a) => `text.${a.block}`, settled: 'manual', on: hosp, args: { block: BLOCKS } },
  E11b: { kind: 'altered-standard-form', field: () => 'footer.ombNumber', settled: 'manual', on: hosp },
  E11c: { kind: 'altered-standard-form', field: (a) => `text.${a.block}`, settled: 'manual', on: hosp, args: { block: BLOCKS } },
  E22: { kind: 'abn-option-error', field: () => 'options.selected', settled: 'form-instructions', on: prof, check: (c) => c.option === 2 && c.dates === 'same-day', related: 'row' },
  E30: { kind: 'unspecified-reduction', field: (a) => `items[${a.row}].item`, settled: 'form-instructions', on: hosp, row: true, rowCheck: (r) => r.form === 'reduction' },
};
const DECOYS = {
  D1: { kind: 'abn-id-blank', field: () => 'identificationNumber', settled: 'form-instructions', on: () => true },
  D2: { kind: 'abn-name-variant', field: () => 'patientName', settled: 'form-instructions', on: prof, related: 'name' },
  D3: { kind: 'abn-estimate-above-charge', field: (a) => `items[${a.row}].cost`, settled: 'form-instructions', on: prof, row: true, related: 'row', rowCheck: (r) => r.outcome !== null && r.form === 'service' },
  D5: { kind: 'abn-no-estimate-available', field: (a) => `items[${a.row}].cost`, settled: 'form-instructions', on: () => true, row: true, check: (c) => c.rows.length > 1 },
  D6: { kind: 'abn-two-notifiers', field: () => 'notifier', settled: 'form-instructions', on: prof, check: (c) => c.notifier === 'lab' },
  D9a: { kind: 'abn-voluntary-no-option', field: () => 'options.selected', settled: 'form-instructions', on: (c) => prof(c) && c.use === 'voluntary', check: (c) => c.option === null },
  D9b: { kind: 'abn-voluntary-unsigned', field: () => 'signature', settled: 'form-instructions', on: (c) => prof(c) && c.use === 'voluntary', check: (c) => !c.signed },
  D12: { kind: 'abn-covers-course', field: () => 'signature.date', settled: 'manual', on: prof, check: (c) => c.dates === 'long-course' && c.signed, related: 'first' },
  D13: { kind: 'abn-phone-delivery', field: () => 'additionalInformation', settled: 'manual', on: () => true, check: (c) => c.signed && ['standalone', 'before', 'same-day'].includes(c.dates) },
  DN1: { kind: 'abn-ga-line-paid', field: (a) => `items[${a.row}]`, settled: 'manual', on: prof, row: true, related: 'row', check: (c) => c.option === 1 && c.signed && c.dates === 'before', rowCheck: (r) => r.outcome === 'ga-paid' },
  DN2: { kind: 'abn-mid-course', field: () => 'signature.date', settled: 'manual', on: prof, check: (c) => c.dates === 'mid-course' && c.signed, related: 'first' },
};
// on every notice: the layout prints them
const STANDING = {
  L1: { kind: 'abn-small-disclosure', field: () => 'text.disclosure', settled: 'form-instructions' },
  L2: { kind: 'abn-shaded-header', field: () => 'text.tableHeadings', settled: 'form-instructions' },
  L3: { kind: 'abn-expiry-2029', field: () => 'footer.formNumber', settled: 'form-instructions' },
};
// pairs the table keeps apart beyond the location rule
const NEVER_TOGETHER = [['E5', 'E6'], ['E6', 'E30'], ['E1', 'E22'], ['D6', 'D13'], ['E11a', 'E11c']];
// what a date rule needs of the items: one of E3, D12, DN2 for its rule
const RULE_ITEM = { after: 'E3', 'long-course': 'D12', 'mid-course': 'DN2' };

// The scenario's own facts and items, checked before anything is drawn.
export function checkAbnScenario(sc) {
  if (!KINDS.includes(sc.kind)) throw fail('unknown kind');
  const pro = sc.kind === 'professional';
  if (!NOTIFIERS[sc.kind].includes(sc.notifier)) throw fail('notifier');
  if (!['mandatory', 'voluntary'].includes(sc.use)) throw fail('use');
  if (![1, 2, 3, null].includes(sc.option)) throw fail('option');
  if (typeof sc.signed !== 'boolean') throw fail('signed');
  if (!DATE_RULES[sc.kind].includes(sc.dates)) throw fail('date rule');
  const roles = sc.companions || [];
  if (pro ? !(roles.length === 1 && roles[0] === 'msn') : roles.length) throw fail('companions');
  if (!Array.isArray(sc.rows) || sc.rows.length < 1 || sc.rows.length > 3) throw fail('rows');
  const course = COURSE_RULES.includes(sc.dates);
  let visit = null;
  if (pro) {
    if (!Array.isArray(sc.visit) || sc.visit.length < 1 || sc.visit.length > 6) throw fail('visit');
    visit = sc.visit.map((slot) => slotServices(slot));
    if (course && !(sc.visit.length === 1 && sc.rows.length === 1)) throw fail('a course is one service per visit');
  } else if (sc.visit !== undefined) throw fail('a hospital notice has no visit');
  const rows = sc.rows.map((r, i) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw fail(`row ${i}`);
    const form = r.form ?? (course ? 'course' : 'service');
    if (!FORMS.includes(form) || (form === 'course') !== course || (form === 'reduction' && pro)) throw fail(`row ${i} form`);
    if (r.reason !== undefined && !REASON_CLASSES.includes(r.reason)) throw fail(`row ${i} reason`);
    if (pro) {
      if (!Number.isInteger(r.line) || r.line < 0 || r.line >= visit.length || Object.keys(r).some((k) => !['line', 'outcome', 'reason', 'form'].includes(k))) throw fail(`row ${i}`);
      if (course && r.outcome !== undefined) throw fail(`row ${i}: a course's outcomes follow its dates`);
      const outcome = course ? null : (r.outcome ?? 'ga-denied');
      if (outcome === 'ga-paid' && visit[r.line].some((x) => x.category === 'therapy')) throw fail('no paid therapy line');
      if (!course && !['ga-denied', 'ga-paid', 'gy'].includes(outcome)) throw fail(`row ${i} outcome`);
      return { line: r.line, outcome, reason: r.reason ?? null, form, pool: visit[r.line] };
    }
    if (Object.keys(r).some((k) => !['service', 'reason', 'form'].includes(k))) throw fail(`row ${i}`);
    return { line: null, outcome: null, reason: r.reason ?? null, form, pool: slotServices(r.service) };
  });
  if (pro && new Set(rows.map((r) => r.line)).size !== rows.length) throw fail('a line listed twice');
  // the voluntary refraction: GY on the never-covered service only, and the reason its class
  for (const r of rows) {
    const never = r.pool.every((s) => s.allowed === null);
    if (r.pool.some((s) => s.allowed === null) !== never) throw fail('a never-covered service mixed with covered ones');
    if (never !== (r.outcome === 'gy' || (!pro && never))) throw fail('GY on the never-covered service only');
    if (r.reason && (r.reason === 'neverCovered') !== never) throw fail('a reason of the wrong class');
    r.never = never;
    if ((r.form !== 'service') !== r.pool.every((s) => s.category === 'therapy')) throw fail('a course or reduction is therapy');
  }
  const voluntary = rows.every((r) => r.never);
  if ((sc.use === 'voluntary') !== voluntary || (rows.some((r) => r.never) && !voluntary)) throw fail('the use and the reasons disagree');
  if (pro && visit.some((pool, j) => pool.some((s) => s.category === 'therapy') && !rows.some((r) => r.line === j))) throw fail('a therapy line not on the notice would be paid');
  const ctx = { kind: sc.kind, use: sc.use, notifier: sc.notifier, option: sc.option, signed: sc.signed, dates: sc.dates, rows };
  if (sc.use === 'mandatory' && (sc.option === null || !sc.signed)) throw fail('a required notice is marked and signed');

  const list = (xs, table, what) => {
    if (xs !== undefined && !Array.isArray(xs)) throw fail(what);
    return (xs || []).map((m) => {
      if (!m || typeof m !== 'object' || !own(table, m.op) || Object.keys(m).some((x) => !['op', 'args'].includes(x))) throw fail(`unknown ${what}`);
      const it = table[m.op]; const a = m.args ?? {};
      if (!a || typeof a !== 'object' || Array.isArray(a)) throw fail(`${m.op} args`);
      const names = [...(it.row ? ['row'] : []), ...Object.keys(it.args || {})];
      if (Object.keys(a).some((x) => !names.includes(x))) throw fail(`${m.op} args`);
      if (it.row && a.row !== undefined && !(Number.isInteger(a.row) && a.row >= 0 && a.row < rows.length)) throw fail(`${m.op} row`);
      for (const [k, vals] of Object.entries(it.args || {})) if (a[k] !== undefined && !vals.includes(a[k])) throw fail(`${m.op} ${k}`);
      if (!it.on(ctx)) throw fail(`${m.op} is not on this kind of notice`);
      if (it.check && !it.check(ctx)) throw fail(`${m.op} does not hold on this notice`);
      const args = { ...a, ...(it.row ? { row: a.row ?? 0 } : {}) };
      if (it.rowCheck && !it.rowCheck(rows[args.row])) throw fail(`${m.op} is not on this row`);
      return { id: m.op, it, args };
    });
  };
  const errors = list(sc.mutations, ERRORS, 'mutation'); const decoys = list(sc.decoys, DECOYS, 'decoy');
  const ids = [...errors, ...decoys].map((x) => x.id);
  if (new Set(ids).size !== ids.length) throw fail('an item named twice');
  for (const [x, y] of NEVER_TOGETHER) if (ids.includes(x) && ids.includes(y)) throw fail(`${x} and ${y} on one notice`);
  for (const [rule, id] of Object.entries(RULE_ITEM)) if ((sc.dates === rule) !== ids.includes(id)) throw fail(`${id} goes with the ${rule} dates and they with it`);
  if ((sc.use === 'voluntary') && !(ids.includes('D9a') === (sc.option === null) && ids.includes('D9b') === !sc.signed)) throw fail('a voluntary notice unmarked or unsigned is D9a or D9b');
  if (ids.includes('E1') && sc.option === null) throw fail('E1 marks a second option');
  // a listed line Medicare pays is DN1's row, and only that one
  const paid = rows.flatMap((r, i) => (r.outcome === 'ga-paid' ? [i] : [])); const dn1 = decoys.find((x) => x.id === 'DN1');
  if (paid.length && !(paid.length === 1 && dn1 && dn1.args.row === paid[0])) throw fail('a paid line on the notice is DN1');
  return { ctx, errors, decoys };
}
function slotServices(slot) {
  const one = (s) => {
    if (typeof s !== 'string') throw fail('a service');
    const byCode = CATALOG.services.filter((x) => x.code === s); if (byCode.length) return byCode;
    const cat = CATALOG.services.filter((x) => x.category === s && x.code !== '36415');
    if (!cat.length) throw fail('a service');
    return cat;
  };
  const pool = (Array.isArray(slot) ? slot : [slot]).flatMap(one);
  if (!pool.length || (Array.isArray(slot) && !slot.length)) throw fail('a service');
  return pool;
}
const pickService = (rng, pool, taken) => { const p = pool.filter((s) => !taken.has(s.code)); if (!p.length) throw fail('a visit repeats a service'); return pickWeighted(rng, p, (s) => s.weight || 1); };

/**
 * generateAbn({ scenario, sc, seed, buildMsn }) -> { data, fields, errors, decoys, notice, beneficiary, notifier, msn }
 * buildMsn({ beneficiary, claims, period, deductibleMetBefore }): on a professional notice, the MSN of the claims (partBDocument's
 * { data, groundTruth, context }), built from the notice's companion stream.
 */
export function generateAbn({ scenario, sc, seed, buildMsn = null }) {
  const { ctx, errors: errs, decoys: decs } = checkAbnScenario(sc);
  const pro = ctx.kind === 'professional';
  if (pro !== !!buildMsn) throw fail('a professional notice has its MSN, and only it');
  const rng = makeRng(seed, ABN_TYPE, scenario);
  const has = (id) => errs.some((e) => e.id === id) || decs.some((d) => d.id === id);
  const argsOf = (id) => [...errs, ...decs].find((x) => x.id === id)?.args || {};
  // an item's choice the scenario leaves open is drawn here, in the item's order
  for (const x of [...errs, ...decs]) for (const [k, vals] of Object.entries(x.it.args || {})) if (x.args[k] === undefined) x.args[k] = pickOne(rng, vals);

  const place = makePlace(rng);
  const beneficiary = makeBeneficiary(rng, place);
  const name = (cls) => fill(pickOne(rng, TEXT.notifierNames[cls]), { prefix: pickOne(rng, FACILITY_PARTS.prefix) });
  const notifierName = name(ctx.notifier);
  const notifier = { name: notifierName, nameUpper: notifierName.toUpperCase(), specialtyCode: SPECIALTY[ctx.notifier] || null,
    specialty: (SPECIALTIES.find((s) => s.code === SPECIALTY[ctx.notifier]) || {}).name || null, facility: !pro, npi: syntheticNpi(rng),
    phone: phone555(rng, place.areaCode), addressLines: [`${intBetween(rng, 100, 9899)} ${pickOne(rng, STREET_NAMES)}`, `${place.city}, ${place.state} ${place.zip}`], participating: true };
  const second = has('D6') ? name('practice') : null;
  const idNumber = fill(TEXT.idPattern, { n: digits(rng, 7) });

  // the rows' services, and on a pair the visits and their dates
  const dates = drawDates(rng, ctx);
  const rowSvc = []; let claims = []; let visitSvcs = [];
  if (pro) {
    const taken = new Set(); visitSvcs = sc.visit.map((slot) => { const s = pickService(rng, slotServices(slot), taken); taken.add(s.code); return s; });
    ctx.rows.forEach((r) => rowSvc.push(visitSvcs[r.line]));
    const off = !has('E22') && (ctx.option === 2 || ctx.option === 3);   // the patient chose not to have Medicare billed
    claims = dates.visits.map((v) => ({ provider: notifier, dateOfService: v.date,
      lines: visitSvcs.map((s, j) => ({ s, j })).filter(({ j }) => !(off && ctx.rows.some((r) => r.line === j)))
        .map(({ s }) => serviceLine(s, v.date, s.unitsTypical ? intBetween(rng, s.unitsTypical[0], s.unitsTypical[1]) : 1)) }));
    if (claims.some((c) => !c.lines.length)) throw fail('an MSN is never empty');
    claims.forEach((c) => c.lines.forEach((l) => { l.visitLine = visitSvcs.findIndex((s) => s.code === l.code); }));
    const marks = [];
    claims.forEach((c, i) => c.lines.forEach((l, j) => {
      const r = ctx.rows.find((x) => x.line === l.visitLine); if (!r) return;
      const outcome = r.outcome ?? (ctx.dates === 'mid-course' && c.dateOfService < dates.signature ? 'gz' : 'ga-denied');
      marks.push({ claim: i, line: j, outcome });
    }));
    markOutcomes(claims, marks);
  } else {
    const taken = new Set(); ctx.rows.forEach((r) => { const s = pickService(rng, r.pool, taken); taken.add(s.code); rowSvc.push(s); });
  }
  let msn = null;
  if (pro) {
    // the MSN covers the months of its lines, to the signature's when that is later; the patient has met all but at
    // most $20 of the year's deductible by then, so an approved line is paid
    const first = claims.map((c) => c.dateOfService).sort()[0]; const last = [...claims.map((c) => c.dateOfService), dates.signature ?? first].sort().at(-1);
    const [y, m1] = first.split('-'); const [, m2] = last.split('-');
    const period = { start: `${y}-${m1}-01`, end: new Date(Date.UTC(Number(y), Number(m2), 0)).toISOString().slice(0, 10) };
    msn = buildMsn({ beneficiary, claims, period, deductibleMetBefore: ANNUAL.years[y].partB.deductible - intBetween(rng, 0, 20) });
  }
  // the MSN lines of each row (claims[c].lineItems[l]) and their charges
  const rowLines = ctx.rows.map((r) => {
    if (!pro) return [];
    const out = [];
    msn.context.adjudicated.claims.forEach((c, i) => c.lines.forEach((l, j) => { if (l.visitLine === r.line) out.push({ ref: `claims[${i}].lineItems[${j}]`, date: l.dateOfService, charged: l.charged }); }));
    return out;
  });

  // the row cells
  const freqs = TEXT.frequencies;
  const items = ctx.rows.map((r, i) => {
    const svc = rowSvc[i];
    let item; let reason;
    if (has('E6')) { const b = pickOne(rng, TEXT.reasons.blanket); item = b.item; reason = b.reason; }
    else {
      if (r.form === 'course') item = fill(TEXT.courseForm, { service: svc.lay, frequency: freqs[dates.frequency], duration: fill(TEXT.durations[dates.duration.unit], { n: dates.duration.n }) });
      else if (r.form === 'reduction') {
        const [from, to] = pickOne(rng, [['three', 'twice'], ['twice', 'once']]);
        item = has('E30') && argsOf('E30').row === i ? fill(TEXT.reductionForms.bare, { service: svc.lay }) : fill(TEXT.reductionForms.full, { service: svc.lay, from: freqs[from], to: freqs[to] });
      } else item = svc.lay;
      const cls = r.reason ?? defaultReason(rng, svc, r.form);
      const pool = cls === 'notNecessary' || cls === 'tooFrequent' ? TEXT.reasons[cls][svc.category] : TEXT.reasons[cls];
      if (!pool) throw fail(`no ${cls} reason for ${svc.category}`);
      reason = has('E5') && argsOf('E5').row === i ? pickOne(rng, TEXT.reasons.bare) : pickOne(rng, pool);
    }
    // the estimate: at or above the charge the MSN prints (D3: well above it), for a course its visits at its highest
    // charge; a hospital's from the catalog's amount
    let cost;
    const charges = rowLines[i].map((x) => x.charged);
    if (r.form === 'course') cost = up5(Math.max(...charges)) * dates.courseVisits;   // the whole course the cell states
    else if (charges.length) cost = has('D3') && argsOf('D3').row === i ? round5(Math.max(...charges) * (1.6 + rng() * 0.8)) : up5(Math.max(...charges));
    else cost = round5((svc.allowed ?? svc.chargeBase ?? 40) * (2 + rng() * 1.5));
    let costText = money(cost);
    if (has('D5') && argsOf('D5').row === i) costText = TEXT.noEstimate;
    if (has('E7') && argsOf('E7').row === i) costText = null;
    return { item, reason, cost: costText };
  });

  // the options and the signature
  let selected = ctx.option === null ? [] : [ctx.option];
  if (has('E1')) selected = [...selected, pickOne(rng, [1, 2, 3].filter((n) => n !== ctx.option))].sort();
  const altered = (b) => has('E11a') && argsOf('E11a').block === b;
  const left = (b) => has('E11c') && argsOf('E11c').block === b;
  const opening = altered('opening') ? TEXT.altered.opening : [CMS.opening1, CMS.opening2, CMS.opening3];
  const what = altered('whatToDoNow') ? TEXT.altered.whatToDoNow : [CMS.whatHeading, CMS.bullet1, CMS.bullet2, CMS.bullet3];
  const omb = CMS.footerOmb.split(' ').at(-1);
  const f = {
    'notifier.name': notifier.name,
    'notifier.address': has('E9') && argsOf('E9').field === 'address' ? null : notifier.addressLines.join('\n'),
    'notifier.phone': has('E9') && argsOf('E9').field === 'phone' ? null : fill(TEXT.phoneLine, { phone: notifier.phone, tty: '711' }),
    'notifier.secondName': second,
    patientName: has('D2') ? `${beneficiary.firstName} ${beneficiary.lastName}` : beneficiary.name,
    identificationNumber: has('D1') ? null : idNumber,
  };
  items.forEach((x, i) => { f[`items[${i}].item`] = x.item; f[`items[${i}].reason`] = x.reason; f[`items[${i}].cost`] = x.cost; });
  Object.assign(f, {
    'options.selected': selected.length ? selected.map((n) => OPTION_LABELS[n - 1]).join(', ') : null,
    additionalInformation: has('D6') ? fill(TEXT.additional.billingContact, { lab: notifier.name, phone: notifier.phone })
      : has('D13') ? fill(TEXT.additional.phoneDelivery, { date: mdy(dates.call) }) : null,
    'signature.signer': ctx.signed ? true : null,
    'signature.date': ctx.signed ? mdy(dates.signature) : null,
    'text.title': CMS.title,
    'text.opening': left('opening') ? null : opening.join(' '),
    'text.tableHeadings': [CMS.headItem, CMS.headReason, SHORT.headCost].join('\n'),
    'text.whatToDoNow': left('whatToDoNow') ? null : what.join('\n'),
    'text.chooseOne': left('chooseOne') ? null : (altered('chooseOne') ? TEXT.altered.chooseOne : CMS.chooseOne),
    'text.otherInsurance': left('otherInsurance') ? null : (altered('otherInsurance') ? TEXT.altered.otherInsurance : CMS.otherInsurance),
    'text.option1': `${CMS.option1Lead} ${CMS.option1Body}`, 'text.option2': `${CMS.option2Lead} ${CMS.option2Body}`, 'text.option3': `${CMS.option3Lead} ${CMS.option3Body}`,
    'text.closing': CMS.closing, 'text.accessibility': CMS.accessibility,
    'text.disclosure': `${CMS.praLead} ${CMS.praText}`,
    'footer.formNumber': CMS.footerForm,
    'footer.ombNumber': has('E11b') ? CMS.footerOmb.replace(omb, TEXT.wrongOmb) : CMS.footerOmb,
  });

  // the key's entries, where the notice prints them; a cross-document one names the MSN's line (or its name)
  const ns = (x) => `${ABN_TYPE}.${x}`;
  const related = (it, args) => {
    if (!it.related) return {};
    let ref;
    if (it.related === 'name') ref = 'metadata.memberName';
    else if (it.related === 'row') ref = rowLines[args.row ?? 0][0]?.ref;
    else { const ls = rowLines[0].filter((x) => ctx.dates === 'after' || x.date >= dates.signature); ref = ls[0]?.ref; }
    if (!ref) throw fail('no MSN line for a cross-document item');
    return { relatedDocumentId: 'msn-1', relatedDocumentFieldRef: ref };
  };
  const entry = (id, it, args = {}) => {
    const out = { kind: it.kind, fieldRef: ns(it.field(args)), lineRef: null, settled: it.settled, rule: ITEMS.rules[id], note: ITEMS.notes[id], ...related(it, args) };
    if (!out.rule || !out.note) throw fail(`no rule or note for ${id}`);
    return out;
  };
  const errors = errs.map((e) => ({ ...entry(e.id, e.it, e.args), severity: SEVERITY[e.it.kind] }));
  const decoys = [...decs.map((x) => entry(x.id, x.it, x.args)), ...Object.entries(STANDING).map(([id, s]) => entry(id, s))].map((x, i) => ({ id: `decoy-${i + 1}`, ...x }));
  locationProblems(errors, decoys);

  const notice = { kind: ctx.kind, use: ctx.use, notifier: ctx.notifier, rows: items.length, option: ctx.option, signed: ctx.signed };
  if (pro) ctx.rows.forEach((r, i) => { notice[`msnLine[${i}]`] = rowLines[i].find((x) => ctx.dates !== 'mid-course' || x.date >= dates.signature)?.ref ?? null; });
  const data = { abn: f, _parts: { opening, what, selected, hand: digits(rng, 12) }, _kind: ctx.kind };
  return { data, fields: f, errors, decoys, notice, beneficiary, notifier, msn };
}
// a row's reason class when the scenario names none: by the service's kind
function defaultReason(rng, svc, form) {
  if (svc.allowed === null) return 'neverCovered';
  if (svc.category === 'therapy') return form === 'reduction' ? 'therapyFrequency' : 'therapy';
  if (svc.category === 'lab') return pickOne(rng, ['notNecessary', 'tooFrequent']);
  return 'notNecessary';
}

// No two entries at one field, and no decoy at, inside or around a field an error sits at (a row holds its cells).
function locationProblems(errors, decoys) {
  const within = (a, b) => a === b || b.startsWith(`${a}.`) || b.startsWith(`${a}[`);
  const all = [...errors, ...decoys].map((x) => x.fieldRef);
  if (new Set(all).size !== all.length) throw fail('two items at one field');
  if (decoys.some((d) => errors.some((e) => within(d.fieldRef, e.fieldRef) || within(e.fieldRef, d.fieldRef)))) throw fail('a decoy at an error\'s field');
  if (errors.some((e, i) => errors.some((g, j) => i !== j && e.kind === g.kind && (within(e.fieldRef, g.fieldRef) || within(g.fieldRef, e.fieldRef))))) throw fail('two errors of one kind at one field');
}

// Dates (2026). Signatures and services from 12 May to 31 Dec, services by 30 Nov (the MSN is then dated in 2026).
// standalone: the signature (D13's call 1 to 7 days before it). before: one visit, the signature 0 to 14 days before
// it. same-day: on the visit's date. after: 3 to 20 days after the visit. mid-course: 2 or 3 visits before the
// signature and 3 or 4 on or after it, once or twice a week. long-course: the signature from 12 May to 5 Jun, then 3
// to 5 weekly visits starting 90 to 150 days later, within the course's 6 months.
const FIRST = '2026-05-12'; const LAST_SERVICE = '2026-11-30'; const LAST = '2026-12-31';
const dayIn = (rng, a, b) => addDays(a, intBetween(rng, 0, daysBetween(a, b)));
function drawDates(rng, ctx) {
  const d = { visits: [], signature: null, call: null, frequency: null, duration: null };
  const one = (date) => [{ date }];
  switch (ctx.dates) {
    case 'standalone': d.signature = dayIn(rng, addDays(FIRST, 7), LAST); d.call = addDays(d.signature, -intBetween(rng, 1, 7)); break;
    case 'before': { const v = dayIn(rng, addDays(FIRST, 14), LAST_SERVICE); d.visits = one(v); d.signature = addDays(v, -intBetween(rng, 0, 14)); d.call = d.signature; break; }
    case 'same-day': { const v = dayIn(rng, FIRST, LAST_SERVICE); d.visits = one(v); d.signature = v; d.call = v; break; }
    case 'after': { const v = dayIn(rng, FIRST, addDays(LAST_SERVICE, -20)); d.visits = one(v); d.signature = addDays(v, intBetween(rng, 3, 20)); break; }
    case 'mid-course': {
      const twice = rng() < 0.5; const gaps = twice ? [3, 4] : [7]; const before = intBetween(rng, 2, 3); const after = intBetween(rng, 3, 4);
      let v = dayIn(rng, FIRST, addDays(LAST_SERVICE, -50));
      for (let i = 0; i < before + after; i++) { d.visits.push({ date: v }); v = addDays(v, gaps[i % gaps.length]); }
      const last = d.visits[before - 1].date; const next = d.visits[before].date;
      d.signature = addDays(last, intBetween(rng, 1, daysBetween(last, next)));
      d.frequency = twice ? 'twice' : 'once'; d.duration = { unit: 'weeks', n: intBetween(rng, 6, 8) };
      break;
    }
    case 'long-course': {
      d.signature = dayIn(rng, FIRST, '2026-06-05'); let v = addDays(d.signature, intBetween(rng, 90, 150));
      for (let i = 0, n = intBetween(rng, 3, 5); i < n; i++) { d.visits.push({ date: v }); v = addDays(v, 7); }
      d.frequency = 'once'; d.duration = { unit: 'months', n: 6 };
      break;
    }
    default: throw fail('date rule');
  }
  if (d.duration) d.courseVisits = { once: 1, twice: 2, three: 3 }[d.frequency] * (d.duration.unit === 'weeks' ? d.duration.n : Math.round((d.duration.n * 52) / 12));
  return d;
}
