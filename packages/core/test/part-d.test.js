// The monthly Part D EOB (part-d-eob): every scenario of the 0.9.0 Part D table, generated over many seeds, keys exactly
// what the independent checker (scripts/lib/part-d-checker.js) finds on the printed fields and nothing else, and no
// guard fires; the scenarios match the fixture specs; the generator refuses an item off its host or beside an item the
// table keeps apart; every amount follows the benefit engine and the sums hold; the model's text prints as the model
// prints it; the drugs print by their nonproprietary names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js'; import addFormats from 'ajv-formats';
import { generateData, listScenarios, loadScenario } from '../src/generate/index.js';
import { TEXT, MODEL, CATALOG, GENERICS, checkPartDScenario } from '../src/generate/part-d.js';
import { PARAMS, PAYER, stageOf } from '../src/generate/part-d-engine.js';
import { checkPartDEob } from '../scripts/lib/part-d-checker.js';
import { findBrands } from '../scripts/lib/brand-denylist.js';
import { isSyntheticMbi } from '../src/generate/identifiers.js';
import { collisionProblems } from './lib/collisions.js';
import { SPECS } from './fixtures/new-type-keys.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'));
const ajv = new Ajv2020({ allErrors: true, strict: false }); addFormats(ajv); const validate = ajv.compile(schema);
const params = JSON.parse(fs.readFileSync(path.join(here, '../reference-data/cms-annual-parameters.json'), 'utf-8')).years['2026'].partD;
const snapshot = fs.readFileSync(path.join(here, '../data/public-sources/cms-partd-eob-model-2026.txt'), 'utf-8');
const T = 'part-d-eob'; const SEEDS = Array.from({ length: 20 }, (_, i) => `pd-${i + 1}`);
const gen = (scenario, seed, overrides) => generateData({ type: T, scenario, seed, ...(overrides ? { overrides } : {}) });
const FS = (g) => g.groundTruth.documents[0].fields;
const F = (g, k) => FS(g)[`${T}.${k}`];
const run = (fields) => checkPartDEob(fields, { params, snapshot });
const sig = (xs) => xs.map((x) => `${x.kind}@${x.fieldRef}`).sort();
const c = (x) => Math.round(x * 100);
const rowsOf = (g) => { const out = []; for (let j = 0; F(g, `chart1.rows[${j}].drug`) !== undefined; j++) { const r = (k) => F(g, `chart1.rows[${j}].${k}`); out.push({ j, you: c(r('youPaid')), plan: c(r('planPaid')), other: c(r('otherPayments')), price: c(r('drugPrice')), drug: r('drug'), date: r('fillDate'), payer: r('otherPayer'), change: r('priceChange'), view: g.data._view.rows[j] }); } return out; };
const keyed = (g, id) => [...g.groundTruth.errors, ...g.groundTruth.decoys].filter((x) => x.kind === id);

test('every scenario and seed: a valid key, no collision, and the checker finds exactly the keyed errors with no guard', () => {
  const scenarios = listScenarios(T); assert.equal(scenarios.length, 12);
  for (const s of scenarios) for (const seed of SEEDS) {
    const g = gen(s, seed); const at = `${s} ${seed}`;
    assert.ok(validate(g.groundTruth), `${at}: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    assert.deepEqual(collisionProblems(g.groundTruth), [], at);
    const r = run(FS(g));
    assert.deepEqual(r.guards, [], at); assert.deepEqual(sig(r.found), sig(g.groundTruth.errors), at);
    for (const v of Object.values(FS(g))) assert.ok(v === null || typeof v !== 'string' || v.length <= 1000, `${at}: a field over the cap`);
    for (const x of [...g.groundTruth.errors, ...g.groundTruth.decoys]) assert.ok(x.rule && x.note && x.settled, at);
    assert.deepEqual(g.groundTruth.companions, [], at); assert.equal(g.companions, undefined, at);
  }
  for (const seed of SEEDS) assert.deepEqual(run(FS(gen('baseline-clean', seed))).found, [], `baseline-clean ${seed}`);
});

test('the scenarios match the fixture specs transcribed from the table', () => {
  const by = (a, b) => `${a.kind}${a.fieldRef}`.localeCompare(`${b.kind}${b.fieldRef}`);
  for (const [id, spec] of Object.entries(SPECS[T])) for (const seed of ['spec-a', 'spec-b']) {
    const g = gen(spec.scenario, seed); const k = g.groundTruth; const at = `${id} ${seed}`;
    assert.equal(k.notice.kind, spec.notice.kind, at); if (spec.notice.extraHelp !== undefined) assert.equal(k.notice.extraHelp, spec.notice.extraHelp, at);
    assert.equal(rowsOf(g).length, spec.rows, at);
    const shape = (x) => ({ kind: x.kind, fieldRef: `${T}.${x.fieldRef}`, ...(x.relatedFieldRef ? { relatedFieldRef: `${T}.${x.relatedFieldRef}` } : {}), settled: x.settled, rule: x.rule });
    const mine = (x) => ({ kind: x.kind, fieldRef: x.fieldRef, ...(x.relatedFieldRef ? { relatedFieldRef: x.relatedFieldRef } : {}), settled: x.settled, rule: x.rule });
    assert.deepEqual(k.errors.map(mine).sort(by), spec.errors.map(shape).sort(by), `${at} errors`);
    assert.deepEqual(k.decoys.map(mine).sort(by), spec.decoys.map(shape).sort(by), `${at} decoys`);
    for (const n of spec.nulls) assert.equal(F(g, n), null, `${at} ${n} is not printed`);
    let labels = 0; while (F(g, `stage.labels[${labels}]`) !== undefined) labels++; assert.equal(labels, spec.stageLabels || 3, at);
  }
});

test('the scenarios carry the table\'s rows and items; N1\'s year to date before the month is at or above its printed deductible', () => {
  const TABLE = {
    'baseline-clean': [5, 2, 'generic insulin30', '', ''],
    'deductible-stage-decoys': [2, 1, 'generic insulin90 vaccine', 'E1-b', 'D12@0 D4@1 D5@2 D19'],
    'deductible-stage-errors': [3, 1, 'generic insulin30 vaccine', 'E6-a@1 E7@2 E16 E3-t', 'D1@0'],
    'stage-1-after-deductible': [4, 2, 'generic generic generic', 'N2 E13 E19-f', 'D1@0'],
    'stage-2-below-deductible': [2, 1, 'generic flu generic', 'E2-s2 E8@1 E9-row@0', 'D12@2'],
    'catastrophic-cost-sharing': [9, 3, 'generic generic generic', 'E5@1 E19-p', 'D1@0'],
    'catastrophic-reached-this-month': [7, 3, 'generic generic generic', 'N3 E9-c2', 'D12@0'],
    'stage-3-below-threshold': [6, 2, 'generic flu generic', 'E2-s3 E8@1 E9-tot', 'D19'],
    'tricare-not-counted': [8, 2, 'genericT insulin30 genericT', 'E10-t E6-b@1 E2-next', 'D9@0'],
    'tricare-counted': [10, 2, 'genericT insulin30 genericT', 'E11 N1 E6-c@1', 'D19'],
    'extra-help': [5, 2, 'generic generic generic', 'E12-b E12-c@1', 'D2@2 D11'],
    'chart3-out-of-step': [6, 2, 'vaccine insulin30', 'E1-a E7@0 E4 E10-m', ''],
  };
  assert.deepEqual(listScenarios(T).sort(), Object.keys(TABLE).sort());
  const items = (xs) => (xs || []).map((x) => `${x.op}${x.args ? `@${x.args.row}` : ''}`).join(' ');
  for (const [name, [month, stage, fills, errors, decoys]] of Object.entries(TABLE)) {
    const sc = loadScenario(T, name);
    assert.deepEqual([sc.month, sc.stage, sc.fills.map((f) => `${f.drug}${f.days || ''}${f.tricare ? 'T' : ''}`).join(' '), items(sc.mutations), items(sc.decoys)], [month, stage, fills, errors, decoys], name);
  }
  for (const seed of SEEDS) {
    const g = gen('tricare-counted', seed); const printed = Number(String(F(g, 'stage.deductibleAmount')).replace(/[$,]/g, ''));
    assert.ok(printed > 615, seed); assert.ok(c(F(g, 'chart2.ytd.youPaid')) - c(F(g, 'chart2.month.youPaid')) >= c(printed), `${seed}: what the member paid before the month (TRICARE not counted) is at or above $${printed}`);
  }
});

test('the amounts: each row by the engine as the plan applied it, the sums, the year to date, the price rules', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS) {
    const g = gen(s, seed); const k = g.groundTruth; const at = `${s} ${seed}`; const rows = rowsOf(g);
    const rowErr = (j) => k.errors.some((e) => e.fieldRef === `${T}.chart1.rows[${j}]` && e.kind === 'math-error');
    for (const r of rows) {
      if (!rowErr(r.j)) assert.equal(r.price, r.you + r.plan + r.other, `${at} row ${r.j} sums`);
      const before = r.view.troopBefore;
      if (r.view.kind === 'insulin' || r.view.kind === 'vaccine') { assert.equal(r.price % 20, 0, `${at}: an applicable drug in $0.20 steps`); assert.notEqual(before, PARAMS.deductible, `${at}: no applicable fill at exactly $615.00`); }
      if (r.view.kind === 'generic' && stageOf(before) === 2) assert.equal(r.price % 4, 0, `${at}: a Stage 2 generic in $0.04 steps`);
      assert.ok(r.price > 0, at);
      if (r.view.whole) assert.ok([r.you, r.plan, r.other, r.price].every((x) => x % 100 === 0), `${at}: D12's row in whole dollars`);
      if (r.view.kind === 'generic' && !r.view.whole) assert.notEqual(r.price % 100, 0, `${at}: a generic in whole dollars is D12's alone`);
      assert.ok(/^[+-]?\d+\.\d%$/.test(r.change), at);
      if (/^-/.test(r.change)) assert.ok(keyed(g, 'negative-price-change').some((d) => d.fieldRef === `${T}.chart1.rows[${r.j}]`), `${at}: a negative price change is D1's alone`);
    }
    const sum = (key) => rows.reduce((t, r) => t + r[key], 0);
    if (!k.errors.some((e) => e.fieldRef === `${T}.chart1.totals.planPaid`) && !rows.some((r) => rowErr(r.j))) assert.equal(c(F(g, 'chart1.totals.planPaid')), sum('plan'), at);
    assert.equal(c(F(g, 'chart1.totals.youPaid')), sum('you'), at); assert.equal(c(F(g, 'chart1.totals.drugPrice')), sum('price'), at);
    assert.equal(c(F(g, 'chart1.monthTotalDrugCosts')), sum('price'), at);
    if (!k.errors.some((e) => [`${T}.chart2.month.planPaid`, `${T}.chart1.totals.planPaid`].includes(e.fieldRef))) assert.equal(F(g, 'chart2.month.planPaid'), F(g, 'chart1.totals.planPaid'), at);
    assert.equal(c(F(g, 'chart2.ytd.totalDrugCosts')), c(F(g, 'chart2.ytd.youPaid')) + c(F(g, 'chart2.ytd.planPaid')) + c(F(g, 'chart2.ytd.otherPayments')), `${at}: the year to date sums`);
    assert.ok(c(F(g, 'chart2.ytd.totalDrugCosts')) >= c(F(g, 'chart2.month.totalDrugCosts')), at);
    // the stage the EOB truly reached, by the as-applied year-to-date figure
    assert.equal(k.notice.stage, loadScenario(T, s).stage, at);
  }
});

test('dates: fills inside the Claims-for month, the notice by the end of the next month (E13 after it)', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS.slice(0, 8)) {
    const g = gen(s, seed); const at = `${s} ${seed}`; const m = loadScenario(T, s).month;
    assert.equal(F(g, 'claimsFor'), `${new Date(Date.UTC(2026, m - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} 2026`, at);
    for (const r of rowsOf(g)) assert.ok(r.date.startsWith(`${String(m).padStart(2, '0')}/`) && r.date.endsWith('/26'), at);
    const [mm] = F(g, 'noticeDate').split('/').map(Number);
    assert.equal(mm, m + (g.groundTruth.errors.some((e) => e.kind === 'late-notice') ? 2 : 1), at);
  }
});

test('the printed fields: the model\'s text, the stage templates, no OMB number, no brand, the plan\'s own member number', () => {
  // the model's own insert texts the code fills in (payer names, chapter numbers, the rider's name) are the snapshot's words
  for (const w of [...Object.values(PAYER), 'and LIS Rider', 'Chapter 7', 'Chapter 5']) assert.ok(snapshot.includes(w), w);
  for (const s of listScenarios(T)) for (const seed of SEEDS.slice(0, 5)) {
    const g = gen(s, seed); const at = `${s} ${seed}`; const all = Object.values(FS(g)).filter((v) => typeof v === 'string').join('\n');
    assert.equal(F(g, 'title'), MODEL.title, at); assert.equal(F(g, 'notABill'), MODEL.notABill, at);
    assert.ok(!/\bOMB\b|0938-1228|CMS-10453/.test(all), `${at}: no OMB number`);
    assert.deepEqual(findBrands(all), [], `${at}: no brand or labeler name`);
    assert.ok(!isSyntheticMbi(F(g, 'memberId')) && /^SPEC\d{8}$/.test(F(g, 'memberId')), at);
    assert.ok(/^\d{3}-555-01\d\d$/.test(F(g, 'memberServices').split('\n')[1]), at);
    assert.ok(!/[{}]/.test(all.replace(/\{[^}]*\}/g, (x) => x)), at); assert.ok(!/\{[A-Za-z]+\}/.test(all), `${at}: no placeholder left`);
    for (const r of rowsOf(g)) assert.ok(Object.values(TEXT.drugNames).includes(r.drug) || Object.values(TEXT.partBVaccines).includes(r.drug), at);
    const errs = new Set(g.groundTruth.errors.map((e) => e.fieldRef));
    if (!errs.has(`${T}.stage.deductibleText`) && F(g, 'stage.deductibleText') !== null) assert.equal(F(g, 'stage.deductibleText'), MODEL.deductibleText, at);
    if (!errs.has(`${T}.stage.threshold`)) assert.equal(F(g, 'stage.threshold'), '$2,100.00', at);
    if (!errs.has(`${T}.pageNumbers`)) assert.equal(F(g, 'pageNumbers'), 'Page 2 of 6', at);
    for (const k of ['countsNote.chart1', 'countsNote.chart2Ytd']) if (F(g, k) !== null) assert.ok(/^\(Of this amount, \$[\d,]+\.\d{2} counts toward your Out-of-Pocket Costs\.\)$/.test(F(g, k)), at);
    if (g.groundTruth.notice.extraHelp) assert.equal(F(g, 'stage.deductibleAmount'), 'not applicable', at);
  }
});

test('the checker keeps quiet on the table\'s negative cases and flags their counterparts', () => {
  const base = FS(gen('baseline-clean', 'neg'));
  const put = (over, from = base) => ({ ...from, ...Object.fromEntries(Object.entries(over).map(([k, v]) => [`${T}.${k}`, v])) });
  const q = (f) => run(f).found;
  // the stage label against Chart 3's figure: Stage 3 at exactly $2,100 is right, below it is not
  const landed = gen('catastrophic-reached-this-month', 'neg', { mutations: [] });
  assert.equal(F(landed, 'oop.stageTable'), 2100); assert.equal(F(landed, 'stage.current.column'), MODEL.stage3);
  assert.deepEqual(q(FS(landed)), [], 'Stage 3 at exactly $2,100.00');
  const stage3 = put({ 'stage.current.column': MODEL.stage3 });
  assert.deepEqual(sig(q(stage3)), ['benefit-phase-error@part-d-eob.stage.current'], 'Stage 3 below $2,100');
  // what happens next: the threshold less the figure, or a finding
  const whn = put({ 'stage.current.whatHappensNext': MODEL.next2.replace('{amount}', '1.00') });
  assert.deepEqual(sig(q(whn)), ['math-error@part-d-eob.stage.current.whatHappensNext']);
  // the deductible: $615 or "not applicable" is right, more is not; the threshold $2,100 or a finding
  assert.deepEqual(q(put({ 'stage.deductibleAmount': 'not applicable' })), []);
  assert.deepEqual(sig(q(put({ 'stage.deductibleAmount': '$650.00' }))), ['deductible-misapplied@part-d-eob.stage.deductibleAmount']);
  assert.deepEqual(sig(q(put({ 'stage.threshold': '$2,000.00', 'stage.current.whatHappensNext': MODEL.next2.replace('{amount}', ((2000 - base[`${T}.oop.stageTable`])).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')) }))), ['benefit-phase-error@part-d-eob.stage.threshold']);
  // the counts notes: both present is right; both absent beside a discount row is not; a month with no other payer needs none
  assert.deepEqual(sig(q(put({ 'countsNote.chart1': null, 'countsNote.chart2Ytd': null }))), ['missing-required-section@part-d-eob.countsNote']);
  const plain = FS(gen('stage-1-after-deductible', 'neg')); assert.ok(plain[`${T}.countsNote.chart1`] === null);
  // the notice date: the last day of the following month is on time, the day after is not
  const claims = base[`${T}.claimsFor`]; const m = new Date(`${claims.split(' ')[0]} 1, 2026 UTC`).getUTCMonth() + 1;
  const last = new Date(Date.UTC(2026, m + 1, 0)); const mdy = (d) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
  assert.deepEqual(q(put({ noticeDate: mdy(last) })), []);
  assert.deepEqual(sig(q(put({ noticeDate: mdy(new Date(last.getTime() + 86400000)) }))), ['late-notice@part-d-eob.noticeDate']);
  // a row that sums, even in whole dollars, is not keyed; one that does not is
  assert.deepEqual(sig(q(put({ 'chart1.rows[0].planPaid': base[`${T}.chart1.rows[0].planPaid`] + 3, 'chart1.totals.planPaid': base[`${T}.chart1.totals.planPaid`] + 3, 'chart2.month.planPaid': base[`${T}.chart1.totals.planPaid`] + 3, 'chart2.ytd.planPaid': base[`${T}.chart2.ytd.planPaid`] + 3, 'chart2.ytd.totalDrugCosts': base[`${T}.chart2.ytd.totalDrugCosts`] + 3 }))), ['math-error@part-d-eob.chart1.rows[0]']);
  // the Extra Help member: a copay of $5.10 is right, one above $12.65 is not
  const eh = FS(gen('extra-help', 'neg'));
  assert.deepEqual(q(put({ 'stage.current.column': eh[`${T}.stage.current.column`] }, eh)).filter((x) => x.kind === 'lis-copay-not-applied').length, 1, 'E12-c at its row');
  // the deductible sentence intact on a Stage 1 EOB, or a finding
  const s1 = FS(gen('deductible-stage-decoys', 'neg'));
  assert.ok(!q(s1).some((x) => x.fieldRef.endsWith('stage.deductibleText')));
  assert.deepEqual(q(put({ 'stage.deductibleText': TEXT.alteredDeductibleSentence }, s1)).filter((x) => x.fieldRef.endsWith('stage.deductibleText')).map((x) => x.kind), ['deductible-misapplied']);
  // page numbers and the footer
  assert.deepEqual(sig(q(put({ pageNumbers: null }))), ['missing-required-section@part-d-eob.pageNumbers']);
  assert.deepEqual(sig(q(put({ footer: null }))), ['missing-required-section@part-d-eob.footer']);
});

test('the generator refuses an item off its host, an unknown argument, and items the table keeps apart', () => {
  const base = (name, over) => ({ ...loadScenario(T, name), ...over });
  const refused = (sc, why) => assert.throws(() => checkPartDScenario(sc), /part-d-eob:/, why);
  refused(base('baseline-clean', { month: 12 }), 'January to November');
  refused(base('baseline-clean', { stage: 4 }));
  refused(base('baseline-clean', { mutations: [{ op: 'E99' }] }));
  refused(base('baseline-clean', { mutations: [{ op: 'E6-b' }] }), 'a row item names its row');
  refused(base('baseline-clean', { mutations: [{ op: 'E6-b', args: { row: 0 } }] }), 'E6-b on an insulin row');
  refused(base('baseline-clean', { mutations: [{ op: 'E13', args: { row: 0 } }] }), 'only a row item names a row');
  refused(base('baseline-clean', { mutations: [{ op: 'E6-a', args: { row: 1 } }] }), 'E6-a in Stage 1');
  refused(base('baseline-clean', { mutations: [{ op: 'E12-b' }] }), 'E12-b for the Extra Help member');
  refused(base('baseline-clean', { decoys: [{ op: 'D9', args: { row: 0 } }] }), 'D9 on a TRICARE EOB');
  refused(base('tricare-not-counted', { decoys: [{ op: 'D9', args: { row: 1 } }] }), 'D9 names a TRICARE row');
  refused(base('baseline-clean', { mutations: [{ op: 'E2-s2' }] }), 'E2-s2 in Stage 1');
  refused(base('stage-2-below-deductible', { fills: [{ drug: 'generic' }, { drug: 'flu' }, { drug: 'vaccine' }] }), 'E2-s2 needs no discount row');
  refused(base('baseline-clean', { mutations: [{ op: 'E2-s3' }, { op: 'E6-b', args: { row: 1 } }] }), 'no Out-of-Pocket change beside a stage label');
  refused(base('baseline-clean', { mutations: [{ op: 'E2-s3' }, { op: 'N2' }] }), 'one stage label');
  refused(base('tricare-counted', { decoys: [{ op: 'D9', args: { row: 0 } }] }), 'E11 and D9');
  refused(base('deductible-stage-errors', { decoys: [{ op: 'D1', args: { row: 0 } }, { op: 'D12', args: { row: 0 } }] }), 'one item per row');
  refused(base('stage-2-below-deductible', { mutations: [{ op: 'E9-row', args: { row: 0 } }, { op: 'E9-tot' }] }), 'E9-row and E9-tot');
  refused(base('chart3-out-of-step', { fills: [{ drug: 'vaccine' }, { drug: 'generic' }] }), 'E10-m needs a discount row besides E7\'s');
  refused(base('extra-help', { fills: [{ drug: 'generic' }, { drug: 'generic' }, { drug: 'insulin', days: 30 }] }), 'generics only for the Extra Help member');
  refused(base('catastrophic-cost-sharing', { fills: [{ drug: 'insulin' }, { drug: 'generic' }, { drug: 'generic' }] }), 'no applicable drug in Stage 3');
  refused(base('baseline-clean', { fills: [{ drug: 'generic', tricare: true }, { drug: 'insulin', days: 30 }] }), 'TRICARE on a TRICARE member\'s EOB');
  refused(base('deductible-stage-decoys', { decoys: [{ op: 'D4', args: { row: 1 } }], fills: [{ drug: 'generic' }, { drug: 'insulin', days: 30 }, { drug: 'vaccine' }] }), 'D4 is a 90-day fill');
  refused(base('catastrophic-reached-this-month', { landsOnThreshold: false }), 'the landing fill');
  refused(base('stage-1-after-deductible', { mutations: [{ op: 'E10-m' }] }), 'E10-m needs a discount row');
  const refusedFor = (sc, re) => assert.throws(() => checkPartDScenario(sc), re);
  refusedFor(base('stage-2-below-deductible', { mutations: [{ op: 'E2-s2' }, { op: 'E9-row', args: { row: 0 } }] }), /a Part B vaccine row is E8's/);
  refusedFor(base('stage-1-after-deductible', { mutations: [{ op: 'N2' }, { op: 'E2-next' }] }), /E2-next and N2/);
  refusedFor(base('stage-3-below-threshold', { mutations: [{ op: 'E2-s3' }, { op: 'E8', args: { row: 1 } }, { op: 'E2-next' }] }), /E2-next and E2-s3/);
  refusedFor(base('deductible-stage-errors', { fills: [{ drug: 'generic' }, { drug: 'generic' }], mutations: [{ op: 'E16' }, { op: 'E2-s2' }], decoys: [] }), /E16 and E2-s2/);
  refusedFor(base('tricare-not-counted', { mutations: [{ op: 'E10-t' }, { op: 'E1-b' }], decoys: [] }), /E10-t and E1-b/);
  refusedFor(base('tricare-counted', { mutations: [{ op: 'E10-t' }, { op: 'E11' }] }), /E10-t and E11/);
  refusedFor(base('chart3-out-of-step', { mutations: [{ op: 'E10-m' }, { op: 'E1-b' }] }), /E10-m and E1-b/);
  refusedFor(base('baseline-clean', { mutations: [{ op: 'E10-m' }, { op: 'E1-b' }] }), /E10-m and E1-b/);
  refusedFor(base('deductible-stage-decoys', { fills: [{ drug: 'insulin', days: 90 }, { drug: 'vaccine' }], mutations: [], decoys: [{ op: 'D5', args: { row: 1 } }] }), /D5 sits beside a full-price row/);
  // each item off its stage or member
  refusedFor(base('stage-3-below-threshold', { mutations: [{ op: 'E8', args: { row: 1 } }, { op: 'E5', args: { row: 0 } }] }), /E5 is not on this EOB/);
  refusedFor(base('catastrophic-reached-this-month', { mutations: [{ op: 'E5', args: { row: 1 } }] }), /E5 is not on this EOB/);
  refusedFor(base('deductible-stage-errors', { mutations: [{ op: 'N1' }] }), /N1 is not on this EOB/);
  refusedFor(base('extra-help', { mutations: [{ op: 'N1' }] }), /N1 is not on this EOB/);
  refusedFor(base('baseline-clean', { mutations: [{ op: 'E3-t' }] }), /E3-t is not on this EOB/);
  refusedFor(base('baseline-clean', { month: 11, mutations: [{ op: 'E13' }] }), /E13 is not on this EOB/);
  refusedFor(base('baseline-clean', { mutations: [{ op: 'E16' }] }), /E16 is not on this EOB/);
  refusedFor(base('baseline-clean', { month: 1, decoys: [{ op: 'D1', args: { row: 0 } }] }), /D1 is not on this EOB/);
  refusedFor(base('extra-help', { decoys: [{ op: 'D1', args: { row: 0 } }] }), /D1 is not on this EOB/);
  refusedFor(base('baseline-clean', { decoys: [{ op: 'D2', args: { row: 0 } }] }), /D2 is not on this EOB/);
  refusedFor(base('baseline-clean', { fills: [{ drug: 'generic' }, { drug: 'vaccine' }], decoys: [{ op: 'D5', args: { row: 1 } }] }), /D5 is not on this EOB/);
  refusedFor(base('baseline-clean', { decoys: [{ op: 'D11' }] }), /D11 is not on this EOB/);
  assert.equal(gen('baseline-clean', 'x', { mutations: [{ op: 'E10-m' }] }).groundTruth.errors[0].fieldRef, `${T}.countsNote`, 'E10-m beside a Stage 2 insulin fill');
});

test('the reference values: the 2026 parameters and the catalog, verified, with no brand or labeler name', () => {
  for (const [k, v] of Object.entries(params)) assert.ok(v.source && v.checked && v.verified === true && typeof v.value === 'number', k);
  assert.deepEqual([params.deductible.value, params.outOfPocketThreshold.value, params.lisCategory1Generic.value, params.lisCategory1Other.value], [615, 2100, 5.1, 12.65]);
  assert.equal(GENERICS.length, 15);
  for (const [k, p] of Object.entries(CATALOG.products)) {
    assert.ok(p.verified === true && p.source && p.checked && /^(A\d{6}|BLA\d{6})$/.test(p.application) && /^\d+$/.test(p.rxcui) && p.selected === false, k);
    assert.equal(p.applicable, p.kind !== 'generic', k); assert.ok(TEXT.drugNames[k], k);
  }
  assert.deepEqual(findBrands(JSON.stringify(CATALOG) + JSON.stringify(TEXT)), []);
  assert.deepEqual(Object.keys(TEXT.partBVaccines).sort(), [...CATALOG.partBVaccines.categories].sort());
});
