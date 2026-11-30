// gfe.js — the Good Faith Estimate for an uninsured or self-pay patient (type gfe, 45 CFR 149.610): one freestanding
// practice in a state where CMS enforces the rule directly, one of six shapes of care with one diagnosis code per line,
// two kinds: scheduled (always with the practice's self-pay statement for the service once furnished, built from the
// same claim) and requested (standalone). Every sentence is the clean side's (data/gfe/stock-content.json); the
// values it rests on are reference-data/gfe/reference.json's. The scenario names the items by id (E1, X1a, D18 and so
// on, as docs/error-taxonomy.md describes their kinds); a decoy names the fact it is about. Keys starting with "_" are
// not printed.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeRng, intBetween, pickOne } from './rng.js';
import { FIRST_NAMES, LAST_NAMES, STREET_NAMES, FACILITY_PARTS } from './lexicon.js';
import { syntheticNpi, phone555, digits, accountNumber } from './identifiers.js';
import { addDays, addBusinessDays, businessDaysAfter, holidayBetween, isBusinessDay } from './dates.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GFE_TYPE = 'gfe';
export const TEXT = JSON.parse(fs.readFileSync(path.join(HERE, '../../data/gfe/stock-content.json'), 'utf-8'));
export const REF = JSON.parse(fs.readFileSync(path.join(HERE, '../../reference-data/gfe/reference.json'), 'utf-8'));
const ITEMS = JSON.parse(fs.readFileSync(path.join(HERE, '../../data/gfe/items.json'), 'utf-8'));

const fail = (what) => Object.assign(new Error(`gfe: ${what}`), { code: 'SCENARIO' });
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fill = (t, vars) => String(t).replace(/\{([A-Za-z]+)\}/g, (m, k) => { if (!own(vars, k)) throw fail(`no value for ${k}`); return String(vars[k]); });
const mdy = (iso) => { const [y, m, d] = iso.split('-'); return `${m}/${d}/${y}`; };
const money = (x) => `$${x.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const c2 = (x) => Math.round(x * 100) / 100;

export const KINDS = ['scheduled', 'requested'];
// The six shapes: each line's code and quantity (a recurring shape's per session), and whether it is recurring; the
// physician shapes may carry E2. office-labs names the in-office item a bill may add (X1b).
export const SHAPES = {
  'physical-therapy': { lines: [['97161', 1, 0], ['97110', 0, 2], ['97140', 0, 1]], recurring: true, physician: false },
  psychotherapy: { lines: [['90791', 1, 0], ['90837', 0, 1]], recurring: true, physician: false },
  'office-labs': { lines: [['99213', 1, 0], ['80053', 1, 0], ['83036', 1, 0]], unlisted: '85025', recurring: false, physician: true },
  'knee-injection': { lines: [['20610', 1, 0], ['J3301', 4, 0]], recurring: false, physician: true },
  cerumen: { lines: [['69210', 1, 0]], recurring: false, physician: true },
  'plantar-wart': { lines: [['17110', 1, 0]], recurring: false, physician: false },
};
export const SEVERITY = { 'missing-required-section': 'medium', 'misstated-rights': 'high', 'wrong-appeal-deadline': 'high', 'late-notice': 'medium',
  'self-pay-discount-not-applied': 'high', 'bill-exceeds-estimate': 'info' };
const STATEMENT_ID = 'self-pay-statement-1';

const req = (c) => c.kind === 'requested';
const sch = (c) => c.kind === 'scheduled';
const pair = (over) => (c) => sch(c) && c.overage === over;
// The items: kind, field (a line as lines[j]), grade, host (`on`), args, and their own condition (`check`).
const ERRORS = {
  E1: { kind: 'missing-required-section', field: () => 'patientDob', on: req },
  E2a: { kind: 'missing-required-section', field: () => 'provider.npi', on: (c) => req(c) && SHAPES[c.shape].physician },
  E2b: { kind: 'missing-required-section', field: () => 'provider.tin', on: (c) => req(c) && SHAPES[c.shape].physician },
  E3: { kind: 'missing-required-section', field: () => 'lines[0]', on: req },
  E4: { kind: 'missing-required-section', field: () => 'lines[1]', related: 'provider.totalExpected', on: (c) => req(c) && SHAPES[c.shape].lines.length > 1 },
  E6a: { kind: 'missing-required-section', field: () => 'disclaimer.estimateOnly', on: req },
  E6b: { kind: 'missing-required-section', field: () => 'disclaimer.dispute', on: req },
  E6c: { kind: 'missing-required-section', field: () => 'disclaimer.notContract', on: req },
  E7: { kind: 'missing-required-section', field: () => 'disclaimer.dispute.info', on: req },
  E8a: { kind: 'misstated-rights', field: () => 'disclaimer.dispute.threshold', on: () => true, args: { form: ['amount', 'percent', 'combined'] } },
  E8b: { kind: 'wrong-appeal-deadline', field: () => 'disclaimer.dispute.window', on: () => true, args: { days: [60, 90] } },
  E9: { kind: 'misstated-rights', field: () => 'disclaimer.notContract', on: () => true, args: { form: ['binding', 'mustUse'] } },
  E10a: { kind: 'missing-required-section', field: () => 'separatelyScheduled.disclaimer', on: (c) => req(c) && c.separate },
  E10b: { kind: 'missing-required-section', field: () => 'separatelyScheduled.howToObtain', on: (c) => req(c) && c.separate },
  E11a: { kind: 'misstated-rights', field: () => 'recurringScope', on: (c) => req(c) && c.recurring },
  E12: { kind: 'late-notice', field: () => 'issueDate', related: 'serviceDate', on: sch },
  E13: { kind: 'late-notice', field: () => 'issueDate', related: 'schedulingDate', on: sch },
  E15: { kind: 'self-pay-discount-not-applied', field: () => 'lines[0]', related: 'selfPayDiscount', on: (c) => SHAPES[c.shape].lines.length > 1 },
  X1a: { kind: 'bill-exceeds-estimate', field: () => 'provider.totalExpected', on: pair('listed'), statement: true },
  X1b: { kind: 'bill-exceeds-estimate', field: () => 'provider.totalExpected', on: (c) => pair('unlisted')(c) && !!SHAPES[c.shape].unlisted, statement: true },
};
const DECOYS = {
  D7a: { kind: 'overage-under-threshold', field: () => 'provider.totalExpected', on: pair('just-under'), statement: true },
  D8: { kind: 'line-over-total-under', field: () => 'lines[1]', on: (c) => pair('just-under')(c) && SHAPES[c.shape].lines.length > 2 },
  D12: { kind: 'electronic-delivery', field: () => 'delivery', on: () => true, args: { method: ['email', 'portal'] } },
  D13: { kind: 'recurring-estimate', field: () => 'recurringScope', on: (c) => req(c) && c.recurring },
  D14: { kind: 'self-pay-with-coverage', field: () => 'patientCoverage', on: () => true },
  D18: { kind: 'discount-reflected', field: () => 'selfPayDiscount', on: () => true },
  D20: { kind: 'dispute-window-from-bill-date', field: () => 'disclaimer.dispute.window', on: () => true },
  D21: { kind: 'optional-model-field', field: () => 'accountNumberLast4', on: () => true },
};
const SETTLED = { D11: 'model', D20: 'model', D21: 'model' };
// pairs the table keeps apart beyond the location rule
const NEVER_TOGETHER = [['E8b', 'D20'], ['E9', 'E6c'], ['E11a', 'D13'], ['E15', 'D18'], ['E10a', 'E10b'], ['E12', 'E13'], ['E6b', 'E7'], ['E6b', 'E8a'], ['E6b', 'E8b'], ['E6b', 'D20']];
// what a statement composition needs, and an item it needs
const OVERAGE_ITEM = { listed: 'X1a', unlisted: 'X1b', 'just-under': 'D7a' };

export function checkGfeScenario(sc) {
  if (!KINDS.includes(sc.kind)) throw fail('unknown kind');
  if (!own(SHAPES, sc.shape)) throw fail('unknown shape');
  const shape = SHAPES[sc.shape];
  if ((sc.recurring ?? false) !== shape.recurring) throw fail('the physical therapy and psychotherapy shapes are recurring, and only they');
  if (shape.recurring && sc.kind !== 'requested') throw fail('a recurring estimate is a requested one');
  if (sc.separatelyScheduled !== undefined && typeof sc.separatelyScheduled !== 'boolean') throw fail('separatelyScheduled');
  if (sc.separatelyScheduled && !TEXT.shapes[sc.shape].separate) throw fail('no separately scheduled care for this shape');
  const roles = sc.companions || [];
  if (sch(sc) ? !(roles.length === 1 && roles[0] === 'bill') : roles.length) throw fail('companions');
  const overage = sch(sc) ? sc.statement?.overage : undefined;
  if (sch(sc) ? !['none', 'listed', 'unlisted', 'just-under'].includes(overage) : sc.statement !== undefined) throw fail('statement');
  if (overage === 'unlisted' && !shape.unlisted) throw fail('no unlisted item for this shape');
  const ctx = { kind: sc.kind, shape: sc.shape, recurring: shape.recurring, separate: !!sc.separatelyScheduled, overage: overage ?? null };
  const list = (xs, table, what) => {
    if (xs !== undefined && !Array.isArray(xs)) throw fail(what);
    return (xs || []).map((m) => {
      if (!m || typeof m !== 'object' || !own(table, m.op) || Object.keys(m).some((x) => !['op', 'args'].includes(x))) throw fail(`unknown ${what}`);
      const it = table[m.op]; const a = m.args ?? {};
      if (!a || typeof a !== 'object' || Array.isArray(a) || Object.keys(a).some((x) => !own(it.args || {}, x))) throw fail(`${m.op} args`);
      for (const [k, vals] of Object.entries(it.args || {})) if (a[k] !== undefined && !vals.includes(a[k])) throw fail(`${m.op} ${k}`);
      if (!it.on(ctx)) throw fail(`${m.op} is not on this estimate`);
      return { id: m.op, it, args: { ...a } };
    });
  };
  const errors = list(sc.mutations, ERRORS, 'mutation'); const decoys = list(sc.decoys, DECOYS, 'decoy');
  const ids = [...errors, ...decoys].map((x) => x.id); const has = (id) => ids.includes(id);
  if (new Set(ids).size !== ids.length) throw fail('an item named twice');
  for (const [x, y] of NEVER_TOGETHER) if (has(x) && has(y)) throw fail(`${x} and ${y} on one estimate`);
  // a statement composition and its item go together; the dispute items stand on an error-free estimate
  if (sch(sc) && overage !== 'none' && !has(OVERAGE_ITEM[overage])) throw fail(`the ${overage} statement is ${OVERAGE_ITEM[overage]}'s`);
  if (has('D8') !== has('D7a')) throw fail('D7a and D8 are the just-under statement together');
  if ((has('X1a') || has('X1b') || has('D7a')) && errors.some((e) => !e.id.startsWith('X1'))) throw fail('a dispute item stands on an estimate with no error');
  if (ctx.separate && !req(ctx)) throw fail('a separately scheduled list is on a requested estimate');
  return { ctx, errors, decoys, ids };
}

/**
 * generateGfe({ scenario, sc, seed, buildStatement }) -> { data, fields, errors, decoys, notice, claim, statement }
 * buildStatement(claim): on a scheduled estimate, the practice's self-pay statement of the claim (assembled from the
 * estimate's companion stream).
 */
export function generateGfe({ scenario, sc, seed, buildStatement = null }) {
  const { ctx, errors: errs, decoys: decs, ids } = checkGfeScenario(sc);
  if (sch(ctx) !== !!buildStatement) throw fail('a scheduled estimate has its statement, and only it');
  const rng = makeRng(seed, GFE_TYPE, scenario);
  const has = (id) => ids.includes(id);
  for (const x of [...errs, ...decs]) for (const [k, vals] of Object.entries(x.it.args || {})) if (x.args[k] === undefined) x.args[k] = pickOne(rng, vals);
  const argsOf = (id) => [...errs, ...decs].find((x) => x.id === id)?.args || {};
  const shape = SHAPES[ctx.shape]; const ST = TEXT.shapes[ctx.shape];

  // the patient, the practice and its office
  const patient = { first: pickOne(rng, FIRST_NAMES), mi: String.fromCharCode(65 + intBetween(rng, 0, 25)), last: pickOne(rng, LAST_NAMES.filter((n) => n !== 'Specimen')) };
  patient.name = `${patient.first} ${patient.mi}. ${patient.last}`;
  patient.dob = `${intBetween(rng, 1962, 1999)}-${String(intBetween(rng, 1, 12)).padStart(2, '0')}-${String(intBetween(rng, 1, 28)).padStart(2, '0')}`;
  const place = pickOne(rng, REF.places.list);
  const prefix = pickOne(rng, FACILITY_PARTS.prefix);
  const provider = { name: fill(pickOne(rng, ST.names), { prefix }), npi: syntheticNpi(rng), tin: `00-${digits(rng, 7)}`, phone: phone555(rng, place.areaCode),
    addressLines: [`${intBetween(rng, 100, 9899)} ${pickOne(rng, STREET_NAMES)}`, `${place.city}, ${place.state} ${place.zip}`] };
  const account = accountNumber(rng);
  const delivery = has('D12') ? argsOf('D12').method : has('E13') ? 'inPerson' : pickOne(rng, ['inPerson', 'mail']);
  const percent = has('D18') || has('E15') ? pickOne(rng, [15, 20, 25]) : null;
  const markup = 2 + rng() * 1.2;
  const dates = drawDates(rng, ctx, has);

  // the lines: a standard price per unit, to the cent, from the 2026 Medicare amount, the quantity (a recurring
  // shape's per-session quantities times its sessions), the expected charge less the discount to the nearest cent, a
  // half cent up (E15: not on line 0)
  const price = (code) => Math.max(1, c2(REF.services[code].amount * markup));
  const less = (x) => Math.round(Math.round(x * 100) * (100 - percent) / 100) / 100;
  const lines = shape.lines.map(([code, once, perSession], j) => {
    const quantity = once + perSession * (dates.sessions ?? 0);
    const standard = c2(price(code) * quantity);
    const discounted = percent !== null && !(has('E15') && j === 0);
    return { code, system: REF.services[code].system, description: ST.lines[code], quantity, standard, expected: discounted ? less(standard) : standard, right: percent !== null ? less(standard) : standard };
  });
  if (lines.some((l) => !(l.expected > 0))) throw fail('an expected charge of $0.00');
  const total = c2(lines.reduce((s, l) => s + l.expected, 0));

  // the printed fields
  const C = REF.contacts; const D = TEXT.disclaimers;
  const tbd = TEXT.labels.tbd;
  const f = {
    patientName: patient.name, patientDob: has('E1') ? null : mdy(patient.dob), primaryService: ST.primaryService,
    serviceDate: sch(ctx) ? mdy(dates.service) : null,
    'provider.name': provider.name, 'provider.npi': has('E2a') ? null : provider.npi, 'provider.tin': has('E2b') ? null : provider.tin,
    'provider.location': `${provider.addressLines[0]}, ${provider.addressLines[1]}`, 'provider.type': ST.providerType,
    'provider.contact': fill(TEXT.contactLine, { phone: provider.phone, email: fill(TEXT.contactEmail, { prefix: prefix.toLowerCase() }) }),
    'provider.totalExpected': has('E4') ? tbd : total,
  };
  lines.forEach((l, j) => {
    f[`lines[${j}].description`] = l.description;
    f[`lines[${j}].serviceCode`] = has('E3') && j === 0 ? null : `${l.system} ${l.code}`;
    f[`lines[${j}].diagnosisCode`] = REF.diagnosisCodes.codes[ctx.shape];
    f[`lines[${j}].quantity`] = l.quantity;
    if (percent !== null) f[`lines[${j}].standardCharge`] = l.standard;
    f[`lines[${j}].expectedCharge`] = has('E4') && j === 1 ? tbd : l.expected;
  });
  if (ctx.separate) {
    f['separatelyScheduled.disclaimer'] = has('E10a') ? null : TEXT.separate.disclaimer;
    f['separatelyScheduled.howToObtain'] = has('E10b') ? null : ST.separate.howToObtain;
    f['separatelyScheduled.items[0]'] = ST.separate.item;
  } else f.separatelyScheduled = null;
  const threshold = (() => {
    if (!has('E8a')) return fill(D.dispute.threshold, { amount: money(REF.rules.disputeThreshold) });
    const form = argsOf('E8a').form;
    if (form === 'percent') return fill(TEXT.errorVariants.thresholdPercent, { percent: 10 });
    if (form === 'combined') return fill(TEXT.errorVariants.thresholdCombined, { amount: money(REF.rules.disputeThreshold) });
    return fill(D.dispute.threshold, { amount: money(500) });
  })();
  const dispute = !has('E6b');
  Object.assign(f, {
    'disclaimer.additionalItems': D.additionalItems,
    'disclaimer.estimateOnly': has('E6a') ? null : D.estimateOnly,
    'disclaimer.dispute.threshold': dispute ? threshold : null,
    'disclaimer.dispute.window': dispute ? fill(has('D20') ? D.dispute.windowFromBillDate : D.dispute.window, { days: has('E8b') ? argsOf('E8b').days : REF.rules.disputeWindowDays }) : null,
    'disclaimer.dispute.info': dispute && !has('E7') ? fill(D.dispute.info, { url: C.web, email: C.email, phone: C.phone }) : null,
    'disclaimer.dispute.quality': dispute ? D.dispute.quality : null,
    'disclaimer.notContract': has('E6c') ? null : has('E9') ? TEXT.errorVariants[argsOf('E9').form === 'binding' ? 'notContractBinding' : 'notContractMustUse'] : D.notContract,
    recurringScope: ctx.recurring ? fill(TEXT.recurring, { count: dates.sessions, frequency: TEXT.frequencies[dates.frequency], start: mdy(dates.scopeStart), end: mdy(dates.scopeEnd) }) : null,
    issueDate: mdy(dates.issue), schedulingDate: sch(ctx) ? mdy(dates.scheduled) : null, requestDate: req(ctx) ? mdy(dates.request) : null,
    delivery: TEXT.delivery[delivery],
    patientCoverage: TEXT.coverage[has('D14') ? 'groupNoClaim' : 'uninsured'],
    selfPayDiscount: percent === null ? null : fill(TEXT.discount, { percent }),
    accountNumberLast4: has('D21') ? account.slice(-4) : null,
    ombNumber: null,
  });

  // the statement: the same claim billed once furnished, at the composition the scenario names
  let statement = null;
  if (sch(ctx)) {
    const billed = lines.map((l) => ({ code: l.code, description: l.description, units: l.quantity, charge: l.right }));
    const add = (j, cents) => { billed[j].charge = c2(billed[j].charge + cents / 100); };
    if (ctx.overage === 'listed') { const o = intBetween(rng, 40000, 90000); const x = billed.length > 1 ? intBetween(rng, 0, 2000) : 0; add(0, o - x); if (x) add(1, x); }
    else if (ctx.overage === 'unlisted') {
      const u = price(shape.unlisted); billed.push({ code: shape.unlisted, description: ST.lines[shape.unlisted], units: 1, charge: u });
      const rest = 40000 - Math.round(u * 100); const x = intBetween(rng, 0, Math.floor(rest / 3)); add(0, rest - x); add(1, x);
    } else if (ctx.overage === 'just-under') { const o = intBetween(rng, 40001, 46000); add(1, o); add(0, -(o - 39999)); }
    const target = { listed: null, unlisted: 400, 'just-under': 399.99, none: null }[ctx.overage];
    const over = c2(billed.reduce((s, l) => s + l.charge, 0) - lines.reduce((s, l) => s + l.right, 0));
    if (target !== null && Math.abs(over - target) > 0.001) throw fail('the statement misses its overage');
    if (billed.some((l) => !(l.charge > 0))) throw fail('a billed line at $0.00 or less');
    statement = buildStatement({ patient: { name: patient.name, dob: patient.dob }, provider: { name: provider.name, npi: provider.npi, tin: provider.tin, addressLines: provider.addressLines, phone: provider.phone },
      accountNumber: account, dateOfService: dates.service, lines: billed });
  }

  // the key's entries
  const ns = (x) => `${GFE_TYPE}.${x}`;
  const entry = (id, it, args = {}) => {
    const out = { kind: it.kind, fieldRef: ns(it.field(args)), lineRef: null, settled: SETTLED[id] || 'regulation', rule: ITEMS.rules[id], note: ITEMS.notes[id] };
    if (!out.rule || !out.note) throw fail(`no rule or note for ${id}`);
    if (it.related) out.relatedFieldRef = ns(it.related);
    if (it.statement) Object.assign(out, { relatedDocumentId: STATEMENT_ID, relatedDocumentFieldRef: 'summary.totalCharges' });
    return out;
  };
  const errors = errs.map((e) => ({ ...entry(e.id, e.it, e.args), severity: SEVERITY[e.it.kind] }));
  const decoys = [...decs.map((x) => entry(x.id, x.it, x.args)), entry('D11', { kind: 'no-omb-number', field: () => 'ombNumber' })].map((x, i) => ({ id: `decoy-${i + 1}`, ...x }));
  locationProblems(errors, decoys);
  const notice = { kind: ctx.kind, shape: ctx.shape, recurring: ctx.recurring, discount: percent, coverage: has('D14') ? 'group-no-claim' : 'uninsured', delivery, separatelyScheduled: ctx.separate };
  const data = { gfe: f, _view: { percent, lines: lines.length, separate: ctx.separate, dispute, tbd: has('E4') }, _kind: ctx.kind };
  return { data, fields: f, errors, decoys, notice, patient, provider, statement };
}

function locationProblems(errors, decoys) {
  const within = (a, b) => a === b || b.startsWith(`${a}.`) || b.startsWith(`${a}[`);
  const locs = (x) => [x.fieldRef, x.relatedFieldRef].filter(Boolean);
  const all = [...errors, ...decoys].map((x) => x.fieldRef);
  if (new Set(all).size !== all.length) throw fail('two items at one field');
  if (decoys.some((d) => errors.some((e) => locs(d).some((a) => locs(e).some((b) => within(a, b) || within(b, a)))))) throw fail('a decoy at an error\'s field');
  if (errors.some((e, i) => errors.some((g, j) => i !== j && e.kind === g.kind && (within(e.fieldRef, g.fieldRef) || within(g.fieldRef, e.fieldRef))))) throw fail('two errors of one kind at one field');
}

// Dates (2026). scheduled: the scheduling date a business day, the service 3 to 20 business days later (never 10) with
// no holiday or observed day between; the estimate dated on the scheduling day (E13: at least 2 business days past its
// deadline and before the service; E12: a business day 1 to 4 days after the service). requested: the request a
// business day, the estimate dated that day; a recurring scope starting 1 to 14 days later: 12 weekly sessions over
// about 3 months (D13; without it twice-weekly over 1.5 months may be drawn), or for E11a weekly over 15 to 18 months.
function drawDates(rng, ctx, has) {
  const d = {};
  const businessDay = (from, to) => { for (let k = 0; k < 400; k++) { const x = addDays(from, intBetween(rng, 0, Math.round((Date.parse(to) - Date.parse(from)) / 86400000))); if (isBusinessDay(x)) return x; } throw fail('no business day'); };
  if (sch(ctx)) {
    const late = has('E13');
    for (let k = 0; ; k++) {
      if (k > 200) throw fail('no scheduling window clear of holidays');
      const s = businessDay('2026-01-12', '2026-10-20'); let lead = late ? pickOne(rng, [5, 6, 7, 8, 9, 11, 12, 13, 14, 15]) : intBetween(rng, 3, 20);
      if (lead === 10) lead = 11;
      const v = addBusinessDays(s, lead);
      if (holidayBetween(s, v)) continue;
      d.scheduled = s; d.service = v; d.lead = lead; break;
    }
    if (has('E13')) { const deadline = d.lead >= 10 ? 3 : 1; d.issue = addBusinessDays(d.scheduled, intBetween(rng, deadline + 2, d.lead - 1)); }
    else if (has('E12')) d.issue = businessDay(addDays(d.service, 1), addDays(d.service, 4));   // before the bill (5 or more days after)
    else d.issue = d.scheduled;
  } else {
    d.request = businessDay('2026-01-12', ctx.recurring ? '2026-09-15' : '2026-11-30'); d.issue = d.request;
    if (ctx.recurring) {
      d.scopeStart = addDays(d.request, intBetween(rng, 1, 14));
      if (has('E11a')) { d.frequency = 'once'; const months = intBetween(rng, 15, 18); d.scopeEnd = addMonths(d.scopeStart, months); d.sessions = Math.floor(Math.round((Date.parse(d.scopeEnd) - Date.parse(d.scopeStart)) / 86400000) / 7) + 1; }
      else { d.frequency = has('D13') ? 'once' : pickOne(rng, ['once', 'twice']); d.sessions = 12; d.scopeEnd = addDays(d.scopeStart, d.frequency === 'once' ? 77 : 38); }
    }
  }
  return d;
}
function addMonths(iso, n) { const [y, m, day] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, Math.min(day, 28))); return t.toISOString().slice(0, 10); }
