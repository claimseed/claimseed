// The Good Faith Estimate (gfe): every scenario of the 0.9.0 GFE table, generated over many seeds, keys exactly what
// the independent checker (scripts/lib/gfe-checker.js) finds on the printed fields (and, on a scheduled estimate, the
// self-pay statement's) and nothing else; the scenarios match the fixture specs; the generator refuses an item off its
// host or beside an item the table keeps apart; an estimate and its statement are one claim, priced and dated by the
// table's rules; the reference values are recorded with their sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path'; import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js'; import addFormats from 'ajv-formats';
import { generateData, listScenarios, loadScenario } from '../src/generate/index.js';
import { TEXT, REF, SHAPES, checkGfeScenario, generateGfe } from '../src/generate/gfe.js';
import { addDays, addBusinessDays, businessDaysAfter, holidayBetween, isBusinessDay } from '../src/generate/dates.js';
import { checkGfeNotice } from '../scripts/lib/gfe-checker.js';
import { verifiedValueProblems } from '../scripts/check-release-ready.js';
import { collisionProblems } from './lib/collisions.js';
import { SPECS } from './fixtures/new-type-keys.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'));
const ajv = new Ajv2020({ allErrors: true, strict: false }); addFormats(ajv); const validate = ajv.compile(schema);
const T = 'gfe'; const SEEDS = Array.from({ length: 20 }, (_, i) => `gfe-${i + 1}`);
const gen = (scenario, seed, overrides) => generateData({ type: T, scenario, seed, ...(overrides ? { overrides } : {}) });
const FS = (g) => g.groundTruth.documents[0].fields;
const F = (g, k) => FS(g)[`${T}.${k}`];
const B = (g) => g.companions?.[0].groundTruth.documents[0].fields ?? null;
const run = (fields, bill = null) => checkGfeNotice(fields, { text: TEXT, ref: REF, bill });
const sig = (xs) => xs.map((x) => `${x.kind}@${x.fieldRef}`).sort();
const iso = (mdy) => { const [m, d, y] = mdy.split('/'); return `${y}-${m}-${d}`; };
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const cents = (x) => Math.round(x * 100);
const lineCount = (g) => { let j = 0; while (F(g, `lines[${j}].description`) !== undefined) j++; return j; };
const billLines = (b) => { const out = []; for (let j = 0; b[`lineItems[${j}].charge`] !== undefined; j++) out.push({ code: b[`lineItems[${j}].code`], charge: b[`lineItems[${j}].charge`], units: b[`lineItems[${j}].units`] }); return out; };
const keys = (t) => [...t.matchAll(/\{([A-Za-z]+)\}/g)].map((x) => x[1]);
const parse = (t, s) => { const m = new RegExp(`^${t.split(/\{[A-Za-z]+\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`).exec(s); return m && Object.fromEntries(keys(t).map((k, i) => [k, m[i + 1]])); };
const plusMonths = (d, n) => { const [y, m, day] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, day)).toISOString().slice(0, 10); };

test('every scenario and seed: a valid key, no collision, and the checker finds exactly the keyed errors', () => {
  const scenarios = listScenarios(T); assert.equal(scenarios.length, 12);
  for (const s of scenarios) for (const seed of SEEDS) {
    const g = gen(s, seed); const at = `${s} ${seed}`;
    assert.ok(validate(g.groundTruth), `${at}: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    assert.deepEqual(collisionProblems(g.groundTruth), [], at);
    for (const c of g.companions || []) assert.ok(validate(c.groundTruth), `${at} companion: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    const r = run(FS(g), B(g));
    assert.deepEqual(r.undecidable, [], at);
    assert.deepEqual(sig(r.found), sig(g.groundTruth.errors), at);
    for (const v of Object.values(FS(g))) assert.ok(v === null || typeof v !== 'string' || v.length <= 1000, `${at}: a field over the cap`);
    for (const x of [...g.groundTruth.errors, ...g.groundTruth.decoys]) assert.ok(x.rule && x.note && x.settled, at);
  }
  for (const seed of SEEDS) assert.deepEqual(run(FS(gen('decoys-only', seed)), B(gen('decoys-only', seed))).found, [], `decoys-only ${seed}`);
});

test('the scenarios match the fixture specs transcribed from the table; every estimate keys the standing D11', () => {
  for (const s of listScenarios(T)) assert.ok(gen(s, 'standing').groundTruth.decoys.some((d) => d.kind === 'no-omb-number' && d.fieldRef === 'gfe.ombNumber' && d.settled === 'model'), s);
  const by = (a, b) => `${a.kind}${a.fieldRef}`.localeCompare(`${b.kind}${b.fieldRef}`);
  for (const [id, spec] of Object.entries(SPECS[T])) for (const seed of ['spec-a', 'spec-b']) {
    const g = gen(spec.scenario, seed); const k = g.groundTruth; const at = `${id} ${seed}`;
    assert.equal(k.notice.kind, spec.notice.kind, at); assert.equal(lineCount(g), spec.rows, at);
    const shape = (x) => ({ kind: x.kind, fieldRef: `${T}.${x.fieldRef}`, ...(x.relatedDocumentFieldRef ? { relatedDocumentFieldRef: x.relatedDocumentFieldRef } : {}), settled: x.settled, rule: x.rule });
    const mine = (x) => ({ kind: x.kind, fieldRef: x.fieldRef, ...(x.relatedDocumentFieldRef ? { relatedDocumentFieldRef: x.relatedDocumentFieldRef } : {}), settled: x.settled, rule: x.rule });
    assert.deepEqual(k.errors.map(mine).sort(by), spec.errors.map(shape).sort(by), `${at} errors`);
    assert.deepEqual(k.decoys.map(mine).sort(by), spec.decoys.map(shape).sort(by), `${at} decoys`);
    for (const n of spec.nulls) assert.equal(F(g, n), null, `${at} ${n} is not printed`);
    assert.equal(!!g.companions, spec.notice.kind === 'scheduled', at);
  }
});

test('the related locations: E4 the total, E12 and E13 their dates, E15 the discount, X1 and D7a the statement\'s total', () => {
  const rel = (s, over) => gen(s, 'rel', over).groundTruth.errors.concat(gen(s, 'rel', over).groundTruth.decoys);
  const find = (xs, kind, ref) => xs.find((x) => x.kind === kind && x.fieldRef === `gfe.${ref}`);
  assert.equal(find(rel('missing-line-code-and-charge'), 'missing-required-section', 'lines[1]').relatedFieldRef, 'gfe.provider.totalExpected');
  assert.equal(find(rel('estimate-after-service'), 'late-notice', 'issueDate').relatedFieldRef, 'gfe.serviceDate');
  assert.equal(find(rel('late-estimate'), 'late-notice', 'issueDate').relatedFieldRef, 'gfe.schedulingDate');
  assert.equal(find(rel('late-estimate'), 'self-pay-discount-not-applied', 'lines[0]').relatedFieldRef, 'gfe.selfPayDiscount');
  for (const [s, kind] of [['bill-over-estimate', 'bill-exceeds-estimate'], ['bill-over-by-unlisted-item', 'bill-exceeds-estimate'], ['bill-just-under-threshold', 'overage-under-threshold']]) {
    const x = find(rel(s), kind, 'provider.totalExpected');
    assert.equal(x.relatedDocumentId, 'self-pay-statement-1', s); assert.equal(x.relatedDocumentFieldRef, 'summary.totalCharges', s);
  }
  assert.equal(gen('bill-over-estimate', 'rel').groundTruth.errors[0].severity, 'info');
});

test('an estimate and its statement: one patient, one practice, the service date, each line billed at its composition', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS) {
    const g = gen(s, seed); const k = g.groundTruth; const at = `${s} ${seed}`;
    if (k.notice.kind !== 'scheduled') { assert.equal(g.companions, undefined, at); assert.deepEqual(k.companions, [], at); continue; }
    const c = g.companions[0]; const b = B(g); const sc = loadScenario(T, s);
    assert.equal(c.type, 'self-pay-statement'); assert.equal(c.groundTruth.schemaVersion, '1.8'); assert.deepEqual(c.groundTruth.companions, [{ role: 'notice', with: null }]);
    assert.deepEqual(k.companions, [{ role: 'bill', with: null }]); assert.equal(c.groundTruth.scenario, `${T}.${s}`);
    assert.deepEqual(c.groundTruth.errors, [], at); assert.deepEqual(c.groundTruth.decoys || [], [], at);
    assert.equal(b.patientName, F(g, 'patientName'), at); assert.equal(b.npi, F(g, 'provider.npi'), at); assert.equal(b.taxId, F(g, 'provider.tin'), at);
    assert.equal(new Date(`${b.dateOfService} UTC`).toISOString().slice(0, 10), iso(F(g, 'serviceDate')), at);
    // the right price of each estimate line: its standard charge less the stated discount (E15's line included)
    const n = lineCount(g); const p = k.notice.discount;
    const right = Array.from({ length: n }, (_, j) => { const std = F(g, `lines[${j}].standardCharge`) ?? F(g, `lines[${j}].expectedCharge`); return p === null ? std : Math.round(cents(std) * (100 - p) / 100) / 100; });
    const bl = billLines(b); assert.ok(bl.every((l) => l.charge > 0), `${at}: no billed line at $0.00`);
    for (let j = 0; j < n; j++) { assert.equal(bl[j].code, F(g, `lines[${j}].serviceCode`).split(' ')[1], at); assert.equal(bl[j].units, F(g, `lines[${j}].quantity`), at); }
    const over = cents(b['summary.totalCharges']) - cents(right.reduce((x, y) => x + y, 0));
    assert.equal(cents(b['summary.totalCharges']), bl.reduce((x, l) => x + cents(l.charge), 0), at);
    switch (sc.statement.overage) {
      case 'none': assert.equal(over, 0, at); assert.equal(bl.length, n, at); break;
      case 'listed': assert.ok(over >= 40000 && over <= 90000, `${at}: ${over}`); assert.equal(bl.length, n, at); break;
      case 'unlisted':
        assert.equal(over, 40000, at); assert.equal(bl.length, n + 1, at); assert.equal(bl[n].code, SHAPES[k.notice.shape].unlisted, at);
        for (let j = 0; j < n; j++) assert.ok(cents(bl[j].charge) - cents(right[j]) < 40000, `${at}: no listed line $400 over`);
        break;
      case 'just-under':
        assert.equal(over, 39999, at); assert.equal(bl.length, n, at);
        assert.ok(cents(bl[1].charge) - cents(right[1]) >= 40001 && cents(bl[1].charge) - cents(right[1]) <= 46000, at);
        assert.ok(cents(bl[0].charge) < cents(right[0]), at);
        break;
      default: assert.fail(at);
    }
  }
});

test('prices: to the cent per unit from the 2026 Medicare amount times 2.0 to 3.2, the discount on every line but E15\'s, the one total', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS) {
    const g = gen(s, seed); const k = g.groundTruth; const at = `${s} ${seed}`; const n = lineCount(g); const p = k.notice.discount;
    const e15 = k.errors.some((e) => e.kind === 'self-pay-discount-not-applied'); const tbd = F(g, 'provider.totalExpected') === TEXT.labels.tbd;
    assert.equal(F(g, 'selfPayDiscount'), p === null ? null : TEXT.discount.replace('{percent}', String(p)), at);
    if (p !== null) assert.ok([15, 20, 25].includes(p), at);
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const code = F(g, `lines[${j}].serviceCode`)?.split(' ')[1] ?? SHAPES[k.notice.shape].lines[j][0]; const q = F(g, `lines[${j}].quantity`);
      const std = p === null ? F(g, `lines[${j}].expectedCharge`) : F(g, `lines[${j}].standardCharge`);
      if (typeof std !== 'number') { assert.ok(tbd && j === 1, at); continue; }
      assert.ok(Number.isInteger(q) && q >= 1, at); assert.equal(cents(std) % q, 0, `${at}: a price per unit to the cent`);
      const unit = cents(std) / q / 100; const amount = REF.services[code].amount; assert.ok(unit >= Math.max(1, 2 * amount - 0.005) && unit <= Math.max(1, 3.2 * amount + 0.005), `${at}: ${code} markup`);
      const exp = F(g, `lines[${j}].expectedCharge`); assert.ok(exp > 0, `${at}: never $0.00`);
      if (p !== null) assert.equal(cents(exp), e15 && j === 0 ? cents(std) : Math.round(cents(std) * (100 - p) / 100), at);
      sum += cents(exp);
    }
    if (tbd) assert.equal(F(g, 'lines[1].expectedCharge'), TEXT.labels.tbd, at); else assert.equal(cents(F(g, 'provider.totalExpected')), sum, at);
    if (e15) assert.ok(p !== null && k.decoys.every((d) => d.kind !== 'discount-reflected'), at);
  }
});

test('dates: a scheduled estimate by its lead and deadline, a requested one on its request, a recurring scope of 12 sessions', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS) {
    const g = gen(s, seed); const k = g.groundTruth; const at = `${s} ${seed}`; const kinds = new Set(k.errors.map((e) => `${e.kind}@${e.relatedFieldRef}`));
    const issue = iso(F(g, 'issueDate'));
    if (k.notice.kind === 'scheduled') {
      const sch = iso(F(g, 'schedulingDate')); const svc = iso(F(g, 'serviceDate')); const lead = businessDaysAfter(sch, svc);
      assert.equal(F(g, 'requestDate'), null, at); assert.ok(isBusinessDay(sch) && sch >= '2026-01-12' && sch <= '2026-10-20', at);
      assert.ok(lead >= 3 && lead <= 20 && lead !== 10 && !holidayBetween(sch, svc), `${at}: lead ${lead}`);
      const st = new Date(`${B(g).statementDate} UTC`).toISOString().slice(0, 10); assert.ok(st > svc, `${at}: the bill after the service`);
      if (kinds.has('late-notice@gfe.serviceDate')) assert.ok(isBusinessDay(issue) && days(svc, issue) >= 1 && days(svc, issue) <= 4 && issue < st, `${at}: a business day after the service, before the bill`);
      else if (kinds.has('late-notice@gfe.schedulingDate')) {
        const deadline = lead >= 10 ? 3 : 1; const past = businessDaysAfter(sch, issue) - deadline;
        assert.ok(past >= 2 && issue < svc && F(g, 'delivery') !== TEXT.delivery.mail, at);
      } else assert.equal(issue, sch, at);
    } else {
      const req = iso(F(g, 'requestDate')); assert.equal(F(g, 'serviceDate'), null, at); assert.equal(F(g, 'schedulingDate'), null, at);
      assert.ok(isBusinessDay(req) && req >= '2026-01-12' && req <= '2026-11-30', at); assert.equal(issue, req, at);
    }
    const scope = F(g, 'recurringScope');
    assert.equal(scope !== null, k.notice.recurring, at);
    if (scope) {
      const v = parse(TEXT.recurring, scope); const start = iso(v.start); const end = iso(v.end);
      assert.ok(days(issue, start) >= 1 && days(issue, start) <= 14, at);
      const long = k.errors.some((e) => e.fieldRef === 'gfe.recurringScope');
      if (long) { assert.ok(end > plusMonths(start, 12) && end <= plusMonths(start, 18), at); assert.equal(v.frequency, TEXT.frequencies.once, at); }
      else { assert.equal(v.count, '12', at); assert.ok(end <= plusMonths(start, 12), at); }
      if (k.decoys.some((d) => d.kind === 'recurring-estimate')) { assert.equal(v.frequency, TEXT.frequencies.once, `${at}: D13 is weekly`); assert.ok(days(start, end) >= 70, `${at}: about 3 months`); }
      // the sessions priced: the one-time lines once, the per-session lines times the sessions the scope states
      for (const [j, [, once, per]] of SHAPES[k.notice.shape].lines.entries()) assert.equal(F(g, `lines[${j}].quantity`), once + per * Number(v.count), at);
    }
  }
});

test('the printed fields: the stock\'s sentences, the three federal contacts as the model prints them, the codes, no OMB number', () => {
  const states = REF.federalStates.states.map((x) => x.state); const D = TEXT.disclaimers; const C = REF.contacts;
  for (const s of listScenarios(T)) for (const seed of SEEDS.slice(0, 5)) {
    const g = gen(s, seed); const k = g.groundTruth; const at = `${s} ${seed}`; const refs = new Set(k.errors.map((e) => e.fieldRef));
    assert.equal(F(g, 'ombNumber'), null, at);
    const dob = iso(F(g, 'patientDob') ?? '01/01/1980'); assert.ok(dob >= '1962-01-01' && dob <= '1999-12-31', `${at}: an adult under 65`);
    const d12 = loadScenario(T, s).decoys.find((d) => d.op === 'D12');
    if (d12?.args?.method) assert.equal(F(g, 'delivery'), TEXT.delivery[d12.args.method], `${at}: the delivery the scenario names`);
    else if (d12) assert.ok([TEXT.delivery.email, TEXT.delivery.portal].includes(F(g, 'delivery')), at);
    else assert.ok([TEXT.delivery.inPerson, TEXT.delivery.mail].includes(F(g, 'delivery')), at);
    assert.ok(states.includes(/, ([A-Z]{2}) \d{5}$/.exec(F(g, 'provider.location'))[1]), `${at}: a federally enforced state`);
    assert.ok(/^\d{3}-555-01\d\d$/.test(/(\d{3}-555-\d{4})/.exec(F(g, 'provider.contact'))[1]), at);
    assert.ok(/^\d{10}$/.test(F(g, 'provider.npi') ?? '0000000000') && /^00-\d{7}$/.test(F(g, 'provider.tin') ?? '00-0000000'), at);
    assert.ok(Object.values(TEXT.coverage).includes(F(g, 'patientCoverage')) && Object.values(TEXT.delivery).includes(F(g, 'delivery')), at);
    for (let j = 0; j < lineCount(g); j++) {
      const code = F(g, `lines[${j}].serviceCode`); if (code === null) { assert.ok(refs.has(`gfe.lines[${j}]`), at); continue; }
      const [system, num] = code.split(' '); assert.equal(system, REF.services[num].system, at);
      assert.equal(F(g, `lines[${j}].diagnosisCode`), REF.diagnosisCodes.codes[k.notice.shape], at);
      assert.equal(F(g, `lines[${j}].description`), TEXT.shapes[k.notice.shape].lines[num], at);
    }
    if (!refs.has('gfe.disclaimer.dispute') && !refs.has('gfe.disclaimer.dispute.info')) assert.equal(F(g, 'disclaimer.dispute.info'), D.dispute.info.replace('{url}', C.web).replace('{email}', C.email).replace('{phone}', C.phone), at);
    if (!refs.has('gfe.disclaimer.notContract')) assert.equal(F(g, 'disclaimer.notContract'), D.notContract, at);
    assert.equal(F(g, 'disclaimer.additionalItems'), D.additionalItems, at);
    for (const x of ['patientDob', 'issueDate', 'serviceDate', 'schedulingDate', 'requestDate']) assert.ok(F(g, x) === null || /^\d{2}\/\d{2}\/\d{4}$/.test(F(g, x)), `${at} ${x}`);
    const all = Object.values(FS(g)).filter((v) => typeof v === 'string').join('\n');
    assert.ok(!/[{}]/.test(all), `${at}: no placeholder left`); assert.ok(!/\bOMB\b/.test(all), `${at}: no OMB text`);
  }
});

test('the checker keeps quiet on the table\'s negative cases and flags their counterparts', () => {
  const base = FS(gen('decoys-only', 'neg')); const bill = B(gen('decoys-only', 'neg'));
  const put = (over) => ({ ...base, ...Object.fromEntries(Object.entries(over).map(([k, v]) => [`gfe.${k}`, v])) });
  const mdy = (d) => { const [y, m, day] = d.split('-'); return `${m}/${day}/${y}`; };
  const at = (sch, lead, late, extra = {}) => { const svc = addBusinessDays(sch, lead); return put({ schedulingDate: mdy(sch), serviceDate: mdy(svc), issueDate: mdy(late ? addBusinessDays(sch, late) : sch), ...extra }); };
  const sameBill = (f) => ({ ...bill, dateOfService: new Date(`${iso(f['gfe.serviceDate'])}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
    ...Object.fromEntries(billLines(bill).map((_, j) => [`lineItems[${j}].date`, f['gfe.serviceDate']])) });
  const q = (f, b = null) => run(f, b);
  // timing: 2 business days past the deadline is late; 1 past, a holiday between, a lead of 10, mail or under 3 are not decided
  assert.deepEqual(sig(q(at('2026-03-02', 5, 3)).found), ['late-notice@gfe.issueDate']);
  assert.deepEqual(q(at('2026-03-02', 5, 2)).found, []); assert.deepEqual(q(at('2026-03-02', 5, 2)).undecidable, ['lateness']);
  assert.deepEqual(q(at('2026-06-15', 7, 4)), { found: [], undecidable: ['lateness'] }, 'Juneteenth inside the lead'); assert.ok(holidayBetween('2026-06-15', addBusinessDays('2026-06-15', 7)));
  assert.deepEqual(q(at('2026-03-02', 10, 6)), { found: [], undecidable: ['lateness'] }, 'a lead of exactly 10');
  assert.deepEqual(q(at('2026-03-02', 5, 3, { delivery: TEXT.delivery.mail })), { found: [], undecidable: ['lateness'] }, 'mailed');
  assert.deepEqual(q(at('2026-03-02', 2, 1)).undecidable, ['lead under 3 business days']);
  assert.deepEqual(sig(q(at('2026-03-02', 5, 0, { issueDate: mdy(addDays(addBusinessDays('2026-03-02', 5), 1)) })).found), ['late-notice@gfe.issueDate'], 'after the service');
  // the window: 120 days from receipt or from the bill's date is right; 90 from either is not
  const W = TEXT.disclaimers.dispute;
  assert.deepEqual(q(put({ 'disclaimer.dispute.window': W.window.replace('{days}', '120') })).found, []);
  assert.deepEqual(q(put({ 'disclaimer.dispute.window': W.windowFromBillDate.replace('{days}', '120') })).found, []);
  assert.deepEqual(sig(q(put({ 'disclaimer.dispute.window': W.windowFromBillDate.replace('{days}', '90') })).found), ['wrong-appeal-deadline@gfe.disclaimer.dispute.window']);
  // the discount to the nearest cent: a half cent either way is right, a cent more is not
  const n0 = Object.keys(base).filter((k) => /^gfe\.lines\[\d+\]\.description$/.test(k)).length;
  const disc = (exp0) => put(Object.assign({ selfPayDiscount: TEXT.discount.replace('{percent}', '25') }, ...Array.from({ length: n0 }, (_, j) => ({ [`lines[${j}].standardCharge`]: 10.02, [`lines[${j}].expectedCharge`]: j === 0 ? exp0 : 7.52 }))));
  assert.deepEqual(q(disc(7.51)).found, []); assert.deepEqual(q(disc(7.52)).found, []);
  assert.deepEqual(sig(q(disc(7.50)).found), ['self-pay-discount-not-applied@gfe.lines[0]']);
  // the contacts: all three, or the part is missing
  assert.deepEqual(sig(q(put({ 'disclaimer.dispute.info': base['gfe.disclaimer.dispute.info'].replace(REF.contacts.email, '') })).found), ['missing-required-section@gfe.disclaimer.dispute.info']);
  // a recurring scope of exactly 12 months is right; a day more is not
  const R = (start, end) => put({ recurringScope: TEXT.recurring.replace('{count}', '52').replace('{frequency}', TEXT.frequencies.once).replace('{start}', mdy(start)).replace('{end}', mdy(end)) });
  assert.deepEqual(q(R('2026-03-02', '2027-03-02')).found, []);
  assert.deepEqual(sig(q(R('2026-03-02', '2027-03-03')).found), ['misstated-rights@gfe.recurringScope']);
  // the dispute right: $400.00 over this provider's total, the same patient and service date, an estimate with nothing wrong
  const f0 = at('2026-03-02', 5, 0); const total = f0['gfe.provider.totalExpected'];
  const billAt = (over, extra = {}) => { const b = sameBill(f0); const n = billLines(b).length; const each = Array.from({ length: n }, (_, j) => (j === 0 ? total + over : 0));
    return { ...b, ...Object.fromEntries(each.map((v, j) => [`lineItems[${j}].charge`, j === 0 ? Math.round(v * 100) / 100 : 0])), ...extra }; };
  assert.deepEqual(sig(q(f0, billAt(400)).found), ['bill-exceeds-estimate@gfe.provider.totalExpected']);
  assert.deepEqual(q(f0, billAt(399.99)).found, [], '$399.99 over');
  assert.deepEqual(q(f0, billAt(500, { patientName: 'Another Person' })).found, [], 'another patient');
  assert.deepEqual(q(f0, billAt(500, { dateOfService: 'January 2, 2026' })).found, [], 'another date');
  assert.deepEqual(sig(q({ ...f0, 'gfe.patientDob': null }, billAt(500)).found), ['missing-required-section@gfe.patientDob'], 'an estimate with an error');
  // what the checker never decides: a state outside the federal list, an OMB number, another coverage line
  assert.ok(q(put({ 'provider.location': base['gfe.provider.location'].replace(/, [A-Z]{2} (\d{5})$/, ', ZZ $1') })).undecidable.includes('provider state'));
  assert.ok(q(put({ ombNumber: '0938-1401' })).undecidable.includes('omb number'));
});

test('the generator refuses an item off its host, an unknown argument, and items the table keeps apart', () => {
  const base = (name, over) => ({ ...loadScenario(T, name), ...over });
  const refused = (sc, why) => assert.throws(() => checkGfeScenario(sc), /gfe:/, why);
  refused(base('decoys-only', { kind: 'walk-in' })); refused(base('decoys-only', { shape: 'surgery' }));
  refused(base('decoys-only', { recurring: true }), 'a knee injection is not recurring');
  refused(base('recurring-over-twelve-months', { recurring: false }), 'physical therapy is recurring');
  refused(base('recurring-over-twelve-months', { kind: 'scheduled', companions: ['bill'], statement: { overage: 'none' }, mutations: [], decoys: [] }), 'a recurring estimate is requested');
  refused(base('no-dispute-disclaimer', { separatelyScheduled: 'yes' }));
  refused(base('missing-disclaimers', { separatelyScheduled: true }), 'no separately scheduled care for a plantar wart');
  refused(base('decoys-only', { companions: [] })); refused(base('missing-disclaimers', { companions: ['bill'] }));
  refused(base('decoys-only', { statement: { overage: 'some' } })); refused(base('missing-disclaimers', { statement: { overage: 'none' } }));
  refused(base('bill-over-estimate', { statement: { overage: 'unlisted' }, mutations: [{ op: 'X1b' }] }), 'no unlisted item for a knee injection');
  refused(base('decoys-only', { mutations: [{ op: 'E99' }] })); refused(base('decoys-only', { mutations: [{ op: 'E8b', args: { days: 30 } }] }));
  refused(base('decoys-only', { mutations: [{ op: 'E8a', args: { size: 'big' } }] })); refused(base('decoys-only', { mutations: [{ op: 'E8b', extra: 1 }] }));
  refused(base('late-estimate', { decoys: [{ op: 'D12', args: { method: 'fax' } }] }), 'D12 is email or the portal');
  refused(base('decoys-only', { mutations: [{ op: 'E1' }] }), 'absence errors are on a requested estimate');
  refused(base('missing-disclaimers', { mutations: [{ op: 'E2a' }] }), 'E2 on a physician shape');
  refused(base('missing-disclaimers', { mutations: [{ op: 'E4' }] }), 'E4 on a multi-line shape');
  refused(base('missing-disclaimers', { mutations: [{ op: 'E15' }] }), 'E15 on a multi-line shape');
  refused(base('missing-disclaimers', { mutations: [{ op: 'E11a' }] }), 'E11a on a recurring estimate');
  refused(base('missing-disclaimers', { mutations: [{ op: 'E12' }] }), 'E12 on a scheduled estimate');
  refused(base('missing-disclaimers', { mutations: [{ op: 'E10a' }] }), 'E10a needs the list');
  refused(base('decoys-only', { mutations: [{ op: 'X1a' }] }), 'X1a needs the listed statement');
  refused(base('decoys-only', { decoys: [{ op: 'D8' }] }), 'D8 needs the just-under statement');
  refused(base('decoys-only', { decoys: [{ op: 'D12' }, { op: 'D12' }] }), 'named twice');
  for (const [x, y, s] of [['E8b', 'D20', 'missing-disclaimers'], ['E9', 'E6c', 'missing-disclaimers'], ['E11a', 'D13', 'recurring-over-twelve-months'], ['E15', 'D18', 'late-estimate'],
    ['E10a', 'E10b', 'no-dispute-disclaimer'], ['E12', 'E13', 'late-estimate'], ['E6b', 'E7', 'no-dispute-disclaimer'], ['E6b', 'E8a', 'no-dispute-disclaimer'], ['E6b', 'E8b', 'no-dispute-disclaimer'], ['E6b', 'D20', 'no-dispute-disclaimer']]) {
    const isDecoy = (id) => id.startsWith('D');
    refused(base(s, { mutations: [x, y].filter((i) => !isDecoy(i)).map((op) => ({ op })), decoys: [x, y].filter(isDecoy).map((op) => ({ op })) }), `${x} and ${y}`);
  }
  refused(base('bill-over-estimate', { mutations: [] }), 'the listed statement is X1a\'s');
  refused(base('bill-just-under-threshold', { decoys: [{ op: 'D7a' }] }), 'D7a and D8 together');
  refused(base('bill-over-estimate', { mutations: [{ op: 'X1a' }, { op: 'E8b' }] }), 'a dispute item on an estimate with an error');
  // two items at one field: E3 and E15 both at line 0
  assert.throws(() => gen('missing-line-code-and-charge', 'x', { mutations: [{ op: 'E3' }, { op: 'E15' }] }), /gfe: two items at one field/);
  // a scheduled estimate is built with its statement, a requested one without
  assert.throws(() => generateGfe({ scenario: 'decoys-only', sc: loadScenario(T, 'decoys-only'), seed: 'x' }), /gfe: a scheduled estimate has its statement/);
  assert.equal(checkGfeScenario(loadScenario(T, 'decoys-only')).decoys.length, 5);
});

test('the reference values: each section sourced, dated and verified; every code priced, every place federally enforced', () => {
  for (const [name, sec] of Object.entries(REF)) {
    if (name === 'description') continue;
    if (name === 'services') { for (const [code, s] of Object.entries(sec)) assert.ok(s.file && s.url && s.read && s.verified === true && s.amount > 0 && s.system, code); continue; }
    assert.ok(sec.source && sec.checked && sec.verified === true, name);
  }
  const states = REF.federalStates.states.map((x) => x.state);
  assert.ok(REF.places.list.length >= 10 && REF.places.list.every((p) => states.includes(p.state) && /^\d{5}$/.test(p.zip) && /^\d{3}$/.test(p.areaCode)));
  for (const [shape, def] of Object.entries(SHAPES)) {
    for (const [code] of def.lines) assert.ok(REF.services[code] && TEXT.shapes[shape].lines[code], `${shape} ${code}`);
    if (def.unlisted) assert.ok(REF.services[def.unlisted] && TEXT.shapes[shape].lines[def.unlisted], shape);
    assert.ok(/^[A-Z]\d{2}\.\w{1,4}$/.test(REF.diagnosisCodes.codes[shape]), shape);
  }
  assert.deepEqual([REF.rules.disputeThreshold, REF.rules.disputeWindowDays, REF.rules.recurringMonths], [400, 120, 12]);
  // the release check refuses an unverified value here as anywhere in reference-data
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-gfe-ref-'));
  try {
    fs.mkdirSync(path.join(tmp, 'gfe')); const bad = structuredClone(REF); bad.services.J3301.verified = false; bad.contacts.verified = 'yes';
    fs.writeFileSync(path.join(tmp, 'gfe/reference.json'), JSON.stringify(bad));
    assert.deepEqual(verifiedValueProblems(tmp), ['unverified value in gfe/reference.json: contacts', 'unverified value in gfe/reference.json: services.J3301']);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
