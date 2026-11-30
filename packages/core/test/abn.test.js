// The Advance Beneficiary Notice (abn): every scenario of the 0.9.0 ABN table, generated over many seeds, keys exactly
// what the independent checker (scripts/lib/abn-checker.js) finds on the printed fields (and the MSN's) and nothing
// else; the scenarios match the fixture specs; the generator refuses an item off its host or beside an item the table
// keeps apart; a professional notice and its MSN are one set of claims, dated by the table's rules; the form's text is
// printed as the form prints it, with only the notifier's blanks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js'; import addFormats from 'ajv-formats';
import { generateData, listScenarios, loadScenario } from '../src/generate/index.js';
import { TEXT, CMS, SHORT, checkAbnScenario } from '../src/generate/abn.js';
import { CATALOG } from '../src/generate/encounter.js';
import { checkAbnNotice } from '../scripts/lib/abn-checker.js';
import { partFields } from '../src/generate/fixed-parts.js';
import { collisionProblems } from './lib/collisions.js';
import { SPECS } from './fixtures/new-type-keys.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'));
const ajv = new Ajv2020({ allErrors: true, strict: false }); addFormats(ajv); const validate = ajv.compile(schema);
const snapshot = fs.readFileSync(path.join(here, '../data/public-sources/cms-r-131-2026.txt'), 'utf-8');
const lay = CATALOG.services.map((s) => s.lay);
const T = 'abn'; const SEEDS = Array.from({ length: 20 }, (_, i) => `abn-${i + 1}`);
const gen = (scenario, seed, overrides) => generateData({ type: T, scenario, seed, ...(overrides ? { overrides } : {}) });
const F = (g, k) => g.groundTruth.documents[0].fields[`${T}.${k}`];
const M = (g) => g.companions?.[0].groundTruth.documents[0].fields ?? null;
const check = (fields, msn = null) => checkAbnNotice(fields, { text: TEXT, snapshot, lay, msn });
const iso = (mdy) => { const [m, d, y] = mdy.split('/'); return `${y}-${m}-${d}`; };
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const sig = (xs) => xs.map((x) => `${x.kind}@${x.fieldRef}`).sort();
const msnLines = (g) => { const m = M(g); const out = []; for (let c = 0; m[`claims[${c}].lineItems[0].cptCode`] !== undefined; c++) for (let l = 0; m[`claims[${c}].lineItems[${l}].cptCode`] !== undefined; l++) { const p = `claims[${c}].lineItems[${l}]`; out.push({ ref: p, code: m[`${p}.cptCode`], date: iso(m[`${p}.dateOfService`]), billed: m[`${p}.maxYouMayBeBilled`], charged: m[`${p}.amountProviderCharged`], approved: m[`${p}.serviceApproved`] }); } return out; };

test('every scenario and seed: a valid key, no collision, and the checker finds exactly the keyed errors', () => {
  const scenarios = listScenarios(T); assert.equal(scenarios.length, 12);
  for (const s of scenarios) for (const seed of SEEDS) {
    const g = gen(s, seed); const at = `${s} ${seed}`;
    assert.ok(validate(g.groundTruth), `${at}: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    assert.deepEqual(collisionProblems(g.groundTruth), [], at);
    for (const c of g.companions || []) assert.ok(validate(c.groundTruth), `${at} companion: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    assert.deepEqual(sig(check(g.groundTruth.documents[0].fields, M(g))), sig(g.groundTruth.errors), at);
    for (const v of Object.values(g.groundTruth.documents[0].fields)) assert.ok(v === null || typeof v !== 'string' || v.length <= 1000, `${at}: a field over the cap`);
    for (const x of [...g.groundTruth.errors, ...g.groundTruth.decoys]) assert.ok(x.rule && x.note && x.settled, at);
  }
  for (const s of ['hospital-clean', 'baseline-clean']) for (const seed of SEEDS) assert.deepEqual(check(gen(s, seed).groundTruth.documents[0].fields, M(gen(s, seed))), [], `${s} ${seed}`);
});

test('every notice keys the layout decoys L1 to L3; the scenarios match the fixture specs transcribed from the table', () => {
  for (const s of listScenarios(T)) {
    const k = gen(s, 'standing').groundTruth;
    assert.deepEqual(k.decoys.slice(-3).map((d) => [d.kind, d.fieldRef]), [['abn-small-disclosure', 'abn.text.disclosure'], ['abn-shaded-header', 'abn.text.tableHeadings'], ['abn-expiry-2029', 'abn.footer.formNumber']], s);
  }
  for (const [id, spec] of Object.entries(SPECS[T])) for (const seed of ['spec-a', 'spec-b']) {
    const g = gen(spec.scenario, seed); const k = g.groundTruth; const at = `${id} ${seed}`;
    assert.equal(k.notice.kind, spec.notice.kind, at); assert.equal(k.notice.use, spec.notice.use, at); assert.equal(k.notice.rows, spec.rows, at);
    const shape = (x) => ({ kind: x.kind, fieldRef: `${T}.${x.fieldRef}`, ...(x.relatedDocumentFieldRef ? { relatedDocumentFieldRef: x.relatedDocumentFieldRef } : {}), settled: x.settled });
    const mine = (x) => ({ kind: x.kind, fieldRef: x.fieldRef, ...(x.relatedDocumentFieldRef ? { relatedDocumentFieldRef: x.relatedDocumentFieldRef } : {}), settled: x.settled });
    assert.deepEqual(k.errors.map(mine), spec.errors.map(shape), `${at} errors`);
    assert.deepEqual(k.decoys.map(mine), spec.decoys.map(shape), `${at} decoys`);
    for (const n of spec.nulls) assert.equal(F(g, n), null, `${at} ${n} is not printed`);
    assert.equal(!!g.companions, spec.notice.kind === 'professional', at);
  }
});

test('a professional notice and its MSN: one patient, one notifier, the listed lines with their outcomes and modifiers', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS) {
    const g = gen(s, seed); const k = g.groundTruth; const at = `${s} ${seed}`;
    if (k.notice.kind !== 'professional') { assert.equal(g.companions, undefined, at); assert.deepEqual(k.companions, [], at); continue; }
    const c = g.companions[0]; const m = M(g);
    assert.equal(c.type, 'msn'); assert.equal(c.groundTruth.schemaVersion, '1.8'); assert.deepEqual(c.groundTruth.companions, [{ role: 'notice', with: null }]);
    assert.deepEqual(k.companions, [{ role: 'msn', with: null }]); assert.equal(c.groundTruth.scenario, `${T}.${s}`);
    // the companion keys only the MSN type's own entries: coverage-denial at info on a denied line billed to the patient
    const lines = msnLines(g);
    assert.deepEqual(c.groundTruth.errors.map((x) => [x.kind, x.severity]).filter(([kind]) => kind !== 'coverage-denial'), [], at);
    assert.equal(c.groundTruth.errors.length, lines.filter((l) => /-(GP)?G[AY]/.test(l.code) && l.approved === 'NO' && l.billed > 0).length, at);
    assert.deepEqual(c.groundTruth.decoys || [], [], at);
    // the patient and the notifier are the MSN's (D2 drops the middle initial only)
    const name = F(g, 'patientName'); const [first, ...rest] = m['metadata.memberName'].split(' ');
    assert.equal(name.toUpperCase().replace(/\./g, ''), k.decoys.some((d) => d.kind === 'abn-name-variant') ? `${first} ${rest.at(-1)}` : m['metadata.memberName'], at);
    assert.equal(m['claims[0].providerName'], F(g, 'notifier.name').toUpperCase(), at);
    // an approved line is paid (the deductible is all but met); the MSN's period starts in its first line's month
    for (const l of lines.filter((x) => x.approved === 'YES')) assert.ok(m[`${l.ref}.amountMedicarePaid`] > 0, `${at}: ${l.code} approved and paid`);
    assert.equal(new Date(`${m['metadata.processingPeriod.start']} UTC`).toISOString().slice(0, 7), lines.map((l) => l.date).sort()[0].slice(0, 7), at);
    // every listed line carries its modifiers; no paid therapy line; GZ lines owe nothing, GA-denied and GY the charge
    for (const l of lines) {
      if (/^97110/.test(l.code)) assert.ok(/-GPG[AZ]$/.test(l.code) && l.approved === 'NO', `${at}: ${l.code}`);
      if (/-GPGZ$/.test(l.code)) assert.equal(l.billed, 0, at);
      if (/-(GA|GPGA|GYGX)$/.test(l.code) && l.approved === 'NO') assert.equal(l.billed, l.charged, at);
    }
    // the estimate: at or above the charge of each listed line (D3 well above it)
    for (let i = 0; i < k.notice.rows; i++) {
      const cost = F(g, `items[${i}].cost`); if (!/^\$/.test(cost)) continue;
      const amount = Number(cost.replace(/[$,]/g, '')); const ref = k.notice[`msnLine[${i}]`];
      const charges = lines.filter((l) => l.code.split('-')[0] === lines.find((x) => x.ref === ref)?.code.split('-')[0]).map((l) => l.charged);
      if (!charges.length) continue;
      assert.ok(amount >= Math.max(...charges), `${at}: row ${i} estimate below the charge`);
      if (/ for \d+ (weeks|months)$/.test(F(g, `items[${i}].item`))) assert.ok(amount >= charges.reduce((a, b) => a + b, 0), `${at}: a course's estimate covers its visits`);
      if (k.decoys.some((d) => d.fieldRef === `abn.items[${i}].cost` && d.kind === 'abn-estimate-above-charge')) assert.ok(amount >= 1.5 * Math.max(...charges), at);
    }
  }
});

test('dates: signatures and services from 12 May to 31 Dec 2026, each pair by its rule, the MSN dated in 2026', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS) {
    const g = gen(s, seed); const k = g.groundTruth; const sc = loadScenario(T, s); const at = `${s} ${seed}`;
    const signed = F(g, 'signature.date') && iso(F(g, 'signature.date'));
    if (signed) assert.ok(signed >= '2026-05-12' && signed <= '2026-12-31', at);
    if (k.notice.kind !== 'professional') continue;
    const m = M(g); const lines = msnLines(g); const dates = lines.map((l) => l.date).sort();
    assert.ok(dates[0] >= '2026-05-12' && dates.at(-1) <= '2026-11-30', at);
    const notice = new Date(`${m['metadata.dateOfNotice']} UTC`).toISOString().slice(0, 10); assert.ok(notice <= '2026-12-31', at);
    if (signed) assert.ok(signed <= notice, `${at}: signed by the MSN's date`);
    const listed = lines.filter((l) => /-G[AYPZ]/.test(l.code));
    switch (sc.dates) {
      case 'before': assert.ok(days(signed ?? listed[0].date, listed[0].date) >= 0 && days(signed ?? listed[0].date, listed[0].date) <= 14, at); break;
      case 'same-day': assert.equal(signed, listed[0].date, at); break;
      case 'after': assert.ok(days(listed[0].date, signed) >= 3 && days(listed[0].date, signed) <= 20, at); break;
      case 'mid-course': {
        assert.ok(new Set(dates).size === dates.length, `${at}: distinct visit dates`);
        for (const l of listed) assert.equal(l.code.endsWith('GZ'), l.date < signed, `${at}: GZ before the signature, GA on or after`);
        assert.ok([2, 3].includes(listed.filter((l) => l.date < signed).length) && [3, 4].includes(listed.filter((l) => l.date >= signed).length), at);
        break;
      }
      case 'long-course': {
        assert.ok(days(signed, listed[0].date) >= 90 && days(signed, listed[0].date) <= 150, at);
        assert.ok(days(signed, listed.at(-1).date) < 181, `${at}: within the stated 6 months`);
        assert.ok(F(g, 'items[0].item').includes(TEXT.durations.months.replace('{n}', '6')), at);
        break;
      }
      default: assert.fail(at);
    }
  }
});

test('the form prints as the form prints it: its fixed text, the option labels, the footer, the PRA statement in parts', () => {
  for (const s of listScenarios(T)) {
    const g = gen(s, 'form'); const k = g.groundTruth; const errs = new Set(k.errors.map((e) => e.fieldRef));
    assert.equal(F(g, 'text.title'), CMS.title, s);
    assert.equal(F(g, 'text.tableHeadings'), `${CMS.headItem}\n${CMS.headReason}\n${SHORT.headCost}`);
    assert.equal(F(g, 'text.option1'), `${CMS.option1Lead} ${CMS.option1Body}`);
    assert.equal(F(g, 'footer.formNumber'), 'Form CMS-R-131 (Exp. 03/31/2029)');
    if (!errs.has('abn.footer.ombNumber')) assert.equal(F(g, 'footer.ombNumber'), 'Form Approved OMB No. 0938-0566', s);
    else assert.ok(/^Form Approved OMB No\. 0938-\d{4}$/.test(F(g, 'footer.ombNumber')) && !F(g, 'footer.ombNumber').endsWith('0566'), s);
    if (!errs.has('abn.text.opening')) assert.equal(F(g, 'text.opening'), `${CMS.opening1} ${CMS.opening2} ${CMS.opening3}`, s);
    const parts = Object.keys(k.documents[0].fields).filter((x) => x.startsWith('abn.text.disclosure['));
    assert.ok(parts.length >= 2, s); assert.equal(parts.map((x) => F(g, x.slice(4))).join(' '), `${CMS.praLead} ${CMS.praText}`, s);
    const sel = F(g, 'options.selected'); assert.ok(sel === null || /^Option [123](, Option [123])?$/.test(sel), s);
    assert.equal(F(g, 'signature.signer'), F(g, 'signature.date') === null ? null : true, s);
    const all = Object.values(k.documents[0].fields).filter((v) => typeof v === 'string').join('\n');
    assert.ok(!/[{}[\]]/.test(all.replace(/\(\w+\)/g, '')), `${s}: no placeholder left`);
    assert.ok(!/\b(?:GA|GZ|GY|GX|KX)\b|threshold/.test(all), `${s}: no modifier or therapy threshold on the notice`);
    assert.ok(/^PT-\d{7}$/.test(F(g, 'identificationNumber') ?? 'PT-0000000'), s);
    assert.ok(/^\d{3}-555-01\d\d$/.test(/(\d{3}-555-\d{4})/.exec(F(g, 'notifier.phone') ?? '000-555-0100')[1]), s);
  }
});

test('the checker keeps quiet on the table\'s negative cases: voluntary use, a same-day signature, Option 1, Option 2 with no claim', () => {
  for (const seed of SEEDS.slice(0, 5)) {
    // the completion defects on a voluntary notice (the refraction) are not keyed
    const v = gen('voluntary-never-covered', seed); const vf = v.groundTruth.documents[0].fields;
    const bad = { ...vf, 'abn.options.selected': 'Option 1, Option 2', 'abn.items[0].cost': null, 'abn.notifier.phone': null, 'abn.text.chooseOne': TEXT.altered.chooseOne,
      'abn.text.opening': null, 'abn.footer.ombNumber': `Form Approved OMB No. ${TEXT.wrongOmb}` };
    assert.deepEqual(check(bad, M(v)), [], `${seed}: voluntary`);
    assert.ok(check({ ...bad, 'abn.items[0].reason': TEXT.reasons.notNecessary.lab[0] }, M(v)).length >= 5, `${seed}: the same defects on a required notice`);
    // E3 on the same day, E22 with Option 1, Option 2 with no line for the item: nothing
    const same = gen('signed-after-service', seed, { dates: 'same-day', mutations: [] });
    assert.deepEqual(check(same.groundTruth.documents[0].fields, M(same)), [], `${seed}: same-day`); assert.deepEqual(same.groundTruth.errors, []);
    const opt1 = gen('option-2-claim-filed', seed, { option: 1, mutations: [] });
    assert.deepEqual(check(opt1.groundTruth.documents[0].fields, M(opt1)), [], `${seed}: Option 1`);
    const opt2 = gen('option-2-claim-filed', seed, { mutations: [] });
    assert.ok(!msnLines(opt2).some((l) => /-GA$/.test(l.code)) && msnLines(opt2).length >= 1, `${seed}: no line for the item, the visit's others kept`);
    assert.deepEqual(check(opt2.groundTruth.documents[0].fields, M(opt2)), [], `${seed}: Option 2, no claim`);
    // DN2's earlier lines at $0.00 and a full reduction are not keyed; the bare forms are
    const mid = gen('course-started-before-notice', seed); assert.deepEqual(check(mid.groundTruth.documents[0].fields, M(mid)), [], seed);
    const red = gen('hospital-reduction-two-options', seed, { mutations: [{ op: 'E1' }] });
    assert.deepEqual(sig(check(red.groundTruth.documents[0].fields)), ['abn-option-error@abn.options.selected'], `${seed}: the from-and-to reduction`);
    const specific = gen('hospital-missing-entries', seed, { mutations: [{ op: 'E7', args: { row: 1 } }] });
    assert.deepEqual(sig(check(specific.groundTruth.documents[0].fields)), ['missing-required-section@abn.items[1].cost'], `${seed}: a specific reason, the form whole`);
  }
});

test('the generator refuses an item off its host, an unknown argument, and items the table keeps apart', () => {
  const base = (name, over) => ({ ...loadScenario(T, name), ...over });
  const refused = (sc, why) => assert.throws(() => checkAbnScenario(sc), /abn:/, why);
  refused(base('baseline-clean', { mutations: [{ op: 'E7' }] }), 'no completion error on a pair');
  refused(base('baseline-clean', { mutations: [{ op: 'E1' }] }));
  refused(base('hospital-clean', { mutations: [{ op: 'E3' }] }), 'E3 needs the MSN');
  refused(base('hospital-clean', { decoys: [{ op: 'D6' }] }));
  refused(base('baseline-clean', { mutations: [{ op: 'E3' }] }), 'E3 needs the signature after the visit');
  refused(base('signed-after-service', { mutations: [] }), 'the after rule is E3');
  refused(base('hospital-missing-entries', { mutations: [{ op: 'E5' }, { op: 'E6' }] }), 'E5 and E6');
  refused(base('hospital-blanket-notice', { rows: [{ service: 'lab' }, { service: 'lab' }] }), 'E6 has one row');
  refused(base('hospital-clean', { mutations: [{ op: 'E30' }] }), 'E30 on a reduction row');
  refused(base('hospital-clean', { mutations: [{ op: 'E9', args: { field: 'name' } }] }), 'E9 is the phone or the address');
  refused(base('hospital-clean', { mutations: [{ op: 'E11a', args: { block: 'option1' } }] }), 'never an option paragraph');
  refused(base('hospital-clean', { mutations: [{ op: 'E5', args: { row: 3 } }] }));
  refused(base('hospital-clean', { mutations: [{ op: 'E5', args: { colour: 'red' } }] }));
  refused(base('hospital-altered-form', { mutations: [{ op: 'E11a', args: { block: 'opening' } }, { op: 'E11c', args: { block: 'chooseOne' } }] }));
  assert.throws(() => gen('hospital-missing-entries', 'x', { decoys: [{ op: 'D5', args: { row: 1 } }] }), /abn: two items at one field/, 'a decoy at an error\'s cell');
  refused(base('option-2-claim-filed', { decoys: [{ op: 'D6' }, { op: 'D13' }] }), 'D6 and D13');
  refused(base('baseline-clean', { decoys: [{ op: 'D6' }] }), 'D6 is a laboratory\'s');
  refused(base('voluntary-never-covered', { use: 'mandatory' }), 'the refraction is voluntary');
  refused(base('baseline-clean', { option: null }), 'a required notice has an option');
  refused(base('baseline-clean', { signed: false }));
  refused(base('voluntary-never-covered', { decoys: [{ op: 'D9a' }] }), 'unsigned is D9b');
  refused(base('paid-after-notice', { decoys: [{ op: 'D5', args: { row: 1 } }] }), 'a paid line is DN1');
  refused(base('long-running-course', { rows: [{ line: 0, outcome: 'ga-paid' }] }), 'a course\'s outcomes follow its dates');
  refused(base('paid-after-notice', { visit: ['visit', '97110', 'lab', '36415'] }), 'no paid therapy line');
  refused(base('baseline-clean', { visit: ['visit', '97110'], rows: [{ line: 0 }] }), 'a therapy line not on the notice');
  refused(base('baseline-clean', { rows: [{ line: 1, outcome: 'gy' }] }), 'GY on a covered service');
  refused(base('signed-after-service', { decoys: [{ op: 'D13' }] }), 'D13 on a pair is signed before the service');
  refused(base('long-running-course', { dates: 'mid-course' }), 'D12 is the long course');
  refused(base('hospital-clean', { rows: [{ service: 'lab' }, { service: 'lab' }, { service: 'lab' }, { service: 'lab' }] }), 'at most three rows');
  refused(base('voluntary-never-covered', { signed: true, dates: 'after', decoys: [{ op: 'D9a' }], mutations: [{ op: 'E3' }] }), 'E3 on a required notice only');
  refused(base('hospital-reduction-two-options', { mutations: [{ op: 'E6' }, { op: 'E30' }] }), 'E6 and E30');
  refused(base('hospital-clean', { decoys: [{ op: 'D5' }] }), 'D5 on one row of several');
  refused(base('paid-after-notice', { rows: [{ line: 1, outcome: 'ga-paid' }, { line: 2, outcome: 'ga-paid' }] }), 'a second paid row is not DN1\'s');
  refused(base('hospital-clean', { kind: 'professional' }));
  refused(base('baseline-clean', { companions: [] }));
  // and the D3 condition: an estimate is never printed below the charge (no scenario can ask for one)
  assert.equal(checkAbnScenario(base('signed-after-service', {})).decoys.length, 1);
});

test('the PRA statement is over the field cap whole and under it in parts', () => {
  const whole = `${CMS.praLead} ${CMS.praText}`; assert.ok(whole.length > 1000);
  const p = partFields('abn.text.disclosure', whole); assert.ok(Object.values(p).every((x) => x.length <= 1000)); assert.equal(Object.values(p).join(' '), whole);
});
