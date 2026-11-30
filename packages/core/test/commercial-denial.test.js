// The ERISA denial letter (commercial-denial): every scenario of the 0.9.0 denial table, generated over many
// seeds, keys exactly what the independent checker (scripts/lib/commercial-denial-checker.js) finds on the printed
// elements and nothing else; the scenarios match the fixture specs; the generator refuses an item off its host or
// beside an item the table keeps apart; a post-service letter agrees with its EOB; the dates hold the table's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js'; import addFormats from 'ajv-formats';
import { generateData, listScenarios, loadScenario } from '../src/generate/index.js';
import { TEXT, EOB_TEXT, checkDenialScenario, fifthMonthDeadline } from '../src/generate/commercial-denial.js';
import { DESIGNS, SERVICES } from '../src/generate/commercial/adjudicate.js';
import { SHAPES } from '../src/generate/commercial/encounters.js';
import { scoreExtraction } from '../src/verify.js';
import { checkVariantOption } from '../src/variants.js';
import { checkDenialLetter, externalReviewFloor } from '../scripts/lib/commercial-denial-checker.js';
import { collisionProblems } from './lib/collisions.js';
import { SPECS } from './fixtures/new-type-keys.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'));
const ajv = new Ajv2020({ allErrors: true, strict: false }); addFormats(ajv); const validate = ajv.compile(schema);
const T = 'commercial-denial'; const SEEDS = Array.from({ length: 20 }, (_, i) => `cd-${i + 1}`);
const gen = (scenario, seed, overrides) => generateData({ type: T, scenario, seed, ...(overrides ? { overrides } : {}) });
const F = (g, k) => g.groundTruth.documents[0].fields[`${T}.${k}`];
const iso = (mdy) => { const [m, d, y] = mdy.split('/'); return `${y}-${m}-${d}`; };
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const sig = (xs) => xs.map((x) => `${x.kind}@${x.fieldRef}`).sort();

test('every scenario and seed: a valid key, no collision, and the checker finds exactly the keyed errors', () => {
  const scenarios = listScenarios(T); assert.equal(scenarios.length, 11);
  for (const s of scenarios) for (const seed of SEEDS) {
    const g = gen(s, seed); const at = `${s} ${seed}`;
    assert.ok(validate(g.groundTruth), `${at}: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    assert.deepEqual(collisionProblems(g.groundTruth), [], at);
    for (const c of g.companions || []) assert.ok(validate(c.groundTruth), `${at} companion: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    const eob = g.companions ? g.companions[0].groundTruth.documents[0].fields : null;
    assert.deepEqual(sig(checkDenialLetter(g.groundTruth.documents[0].fields, TEXT, EOB_TEXT, eob)), sig(g.groundTruth.errors), at);
    for (const v of Object.values(g.groundTruth.documents[0].fields)) assert.ok(v === null || typeof v === 'number' || v.length <= 1000, `${at}: a field over the cap`);
  }
});

test('the clean letters (C1, C10, C11) carry no error, and every scenario keys the standing decoys of its kind', () => {
  for (const s of ['post-clean', 'final-pre-clean', 'pre-clean']) for (const seed of SEEDS) assert.deepEqual(gen(s, seed).groundTruth.errors, [], `${s} ${seed}`);
  for (const s of listScenarios(T)) {
    const k = gen(s, 'standing').groundTruth; const kinds = k.decoys.map((d) => d.kind);
    assert.ok(kinds.includes('ebsa-not-state'), s);
    assert.equal(kinds.includes('codes-on-request-only'), s !== 'pre-missing-content', s);
    assert.equal(kinds.includes('no-amount-pre-service'), k.notice.claimType === 'pre-service', s);
  }
});

test('C1, C3 and C6 as generated match the fixture specs transcribed from the table', () => {
  for (const [id, spec] of Object.entries(SPECS[T])) {
    for (const seed of ['spec-a', 'spec-b']) {
      const g = gen(spec.scenario, seed); const k = g.groundTruth; const at = `${id} ${seed}`;
      assert.equal(k.notice.kind, spec.notice.kind, at);
      const shape = (x) => ({ kind: x.kind, fieldRef: `${T}.${x.fieldRef}`, ...(x.relatedFieldRef ? { relatedFieldRef: `${T}.${x.relatedFieldRef}` } : {}), ...(x.relatedDocumentFieldRef ? { relatedDocumentFieldRef: x.relatedDocumentFieldRef } : {}), settled: x.settled });
      const mine = (x) => ({ kind: x.kind, fieldRef: x.fieldRef, ...(x.relatedFieldRef ? { relatedFieldRef: x.relatedFieldRef } : {}), ...(x.relatedDocumentFieldRef ? { relatedDocumentFieldRef: x.relatedDocumentFieldRef } : {}), settled: x.settled });
      assert.deepEqual(k.errors.map(mine), spec.errors.map(shape), `${at} errors`);
      assert.deepEqual(k.decoys.map(mine), spec.decoys.map(shape), `${at} decoys`);
      for (const n of spec.nulls) assert.equal(F(g, n), null, `${at} ${n} is not printed`);
      assert.equal(!!g.companions, spec.notice.kind === 'post-service', at);
    }
  }
});

test('a post-service letter agrees with its EOB: same claim, its printed values, the letter dated the day the EOB was processed', () => {
  for (const s of ['post-clean', 'post-extension-mismatch', 'post-levels-mismatch', 'post-appeal-misstated']) for (const seed of SEEDS.slice(0, 8)) {
    const g = gen(s, seed); const c = g.companions[0]; const e = c.groundTruth.documents[0].fields; const at = `${s} ${seed}`;
    assert.equal(c.type, 'commercial-eob'); assert.equal(c.groundTruth.schemaVersion, '1.8'); assert.deepEqual(c.groundTruth.companions, [{ role: 'notice', with: null }]);
    assert.deepEqual(c.groundTruth.errors.map((x) => x.kind), c.groundTruth.errors.map(() => 'coverage-denial'), `${at}: the EOB is clean (its own denials at info only)`);
    assert.equal(F(g, 'date'), e.processed, at);
    const k = Object.keys(e).find((x) => /^claims\[\d+\]\.claimNumber$/.test(x) && e[x] === F(g, 'claimNumber')).match(/\d+/)[0];
    const mismatched = new Set(g.groundTruth.errors.filter((x) => x.kind === 'notice-vs-eob-mismatch').map((x) => x.fieldRef.split('.')[1]));
    const j = Object.keys(e).filter((x) => x.startsWith(`claims[${k}].lineItems[`) && x.endsWith('.remark')).map((x) => x.match(/lineItems\[(\d+)\]/)[1]).find((i) => ['PI', 'PO', 'VL'].includes(e[`claims[${k}].lineItems[${i}].remark`]));
    const eobValue = { dateOfService: e[`claims[${k}].lineItems[${j}].date`], provider: e[`claims[${k}].provider`], denialCode: e[`claims[${k}].lineItems[${j}].remark`] };
    for (const [x, v] of Object.entries(eobValue)) assert.equal(F(g, x) === v, !mismatched.has(x), `${at} ${x}`);
    assert.equal(F(g, 'claimAmount') === `$${e[`claims[${k}].totals.billed`].toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`, !mismatched.has('claimAmount'), `${at} claimAmount`);
    assert.equal(F(g, 'denialCodeMeaning'), EOB_TEXT.remarks.find((r) => r.code === F(g, 'denialCode')).meaning, `${at}: the code's meaning is the EOB's`);
    assert.equal(F(g, 'reason'), F(g, 'denialCode') === 'VL' ? TEXT.reasons.VL : TEXT.reasons.priorApproval, `${at}: the letter agrees with itself (a mismatch is with the EOB only)`);
    assert.ok(iso(F(g, 'dateOfService')) < iso(F(g, 'received')), `${at}: the service came before the claim`);
    assert.equal(F(g, 'rightToSue'), EOB_TEXT.appeal.civilAction); assert.equal(F(g, 'externalReview'), EOB_TEXT.appeal.externalReview);
  }
});

test('dates: initial notices in time (or after a noticed extension), final notices after an appeal within 180 days, DE4 pinned', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS) {
    const g = gen(s, seed); const k = g.groundTruth.notice.kind; const at = `${s} ${seed}`;
    const took = days(iso(F(g, 'received')), iso(F(g, 'date')));
    for (const x of ['date', 'received', 'dateOfService']) if (F(g, x) !== null) assert.equal(iso(F(g, x)).slice(0, 4), '2026', `${at} ${x} in 2026`);
    for (const c of g.companions || []) for (const [k, v] of Object.entries(c.groundTruth.documents[0].fields)) if (/lineItems\[\d+\]\.date$/.test(k)) assert.ok(v.endsWith('/2026'), `${at}: the EOB's service in 2026`);
    if (g.groundTruth.notice.claimType === 'pre-service') assert.ok(iso(F(g, 'dateOfService')) > iso(F(g, 'date')), `${at}: the planned service comes after the letter`);
    if (s === 'pre-late-rights') assert.ok(took >= 31 && took <= 40, at);
    else if (k === 'pre-service') assert.ok(took >= 3 && took <= 15, at);
    else if (s === 'post-extension-mismatch') {
      assert.ok(took >= 31 && took <= 45, at);
      const m = new RegExp(`^${TEXT.extension.notice.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{[a-z]+\\\}/gi, '(.+?)')}$`).exec(F(g, 'extensionNotice'));
      const sent = days(iso(F(g, 'received')), iso(m[1])); const expected = days(iso(F(g, 'received')), iso(m[3]));
      assert.ok(sent >= 20 && sent <= 29, `${at}: the extension notice on day ${sent}`); assert.ok(expected <= 45 && took <= expected, at);
      assert.ok(TEXT.extension.circumstances.includes(m[2]), at);
    } else if (k === 'post-service') assert.ok(took >= 1 && took <= 30, at);
    else assert.ok(took >= 5 && took <= 14, at);
    if (k !== 'post-service' || s !== 'post-extension-mismatch') assert.equal(F(g, 'extensionNotice'), null, at);
  }
  const g = gen('final-pre-clean', 'pinned');
  assert.equal(F(g, 'date'), '10/30/2026');
  assert.equal(F(g, 'externalReviewDeadline'), `${TEXT.externalReviewDeadline.clean} ${TEXT.externalReviewDeadline.dated.replace('{noticeDate}', '10/30/2026').replace('{date}', '03/01/2027')}`);
  assert.equal(fifthMonthDeadline('2026-10-30'), '2027-03-01'); assert.equal(externalReviewFloor('2026-10-30'), '2027-03-01');
  assert.equal(fifthMonthDeadline('2026-03-15'), '2026-07-15'); assert.equal(fifthMonthDeadline('2026-10-31'), '2027-03-01');
  assert.equal(externalReviewFloor('2026-03-04'), '2026-07-06', '4 July 2026 is a Saturday: past it and the Sunday to Monday 6 July');
});

test('the generator refuses an item off its host, an unknown argument, and items the table keeps apart', () => {
  const base = (name, over) => ({ ...loadScenario(T, name), ...over });
  const refused = (sc) => assert.throws(() => checkDenialScenario(sc), /commercial-denial:/);
  refused(base('post-clean', { mutations: [{ op: 'E2' }] }));                      // no absence error beside the EOB
  refused(base('pre-clean', { mutations: [{ op: 'X1', args: { field: 'provider' } }], decoys: [] }));   // no pair on a standalone letter
  refused(base('pre-clean', { mutations: [{ op: 'E15a' }], decoys: [] }));        // the external review deadline is on final notices
  refused(base('post-clean', { decoys: [{ op: 'DE13' }] }));                       // the EOB prints 180 days
  refused(base('post-clean', { mutations: [{ op: 'E9a' }] }));                     // no external-review item on PI, PO or VL
  refused(base('final-pre-clean', { mutations: [{ op: 'E9a' }] }));                // E9a beside a printed deadline (DE4)
  refused(base('pre-missing-content', { decoys: [{ op: 'DE2' }] }));               // DE2 beside E8
  refused(base('post-appeal-misstated', { mutations: [{ op: 'E17b' }, { op: 'E16' }] }));
  refused(base('final-pre-rights', { decoys: [{ op: 'DE14' }] }));                 // DE14 beside the fee (E17a), and one level
  refused(base('post-clean', { kind: 'pre-service', companions: undefined }));     // PO is not a pre-service basis
  refused(base('pre-clean', { companions: ['eob'] }));
  refused(base('post-clean', { companions: undefined }));
  refused(base('post-appeal-misstated', { mutations: [{ op: 'E1', args: { days: 180 } }] }));
  refused(base('post-appeal-misstated', { mutations: [{ op: 'E1', args: { color: 'red' } }] }));
  refused(base('post-levels-mismatch', { mutations: [{ op: 'X1', args: { field: 'service' } }] }));
  refused(base('final-post-missing', { basis: 'PI' }));
  assert.throws(() => gen('post-clean', 'x', { mutations: [{ op: 'X1', args: { field: 'denialCode' } }], basis: 'VL' }), /PI or PO/);
  // a fact that prints a decoy's fact keys that decoy
  refused(base('post-extension-mismatch', { decoys: [{ op: 'DE7' }] }));            // the extension without DE3
  refused(base('post-extension-mismatch', { decoys: [{ op: 'DE3' }] }));            // two levels without DE7
  refused(base('final-pre-clean', { decoys: [{ op: 'DE14' }] }));                    // the pinned date without DE4
  refused(base('final-post-missing', { decoys: [] }));                               // a voluntary level without DE14 or E17a
  refused(base('pre-clean', { appeal: { levels: 2 } }));
  refused(base('pre-code-review', { mutations: [{ op: 'E6a' }, { op: 'E8' }] }));   // the letter would name no finding anywhere
  refused(base('pre-clean', { mutations: [{ op: 'E6a' }] }));                         // beside DE2's criteria reason
  // a layout variant is refused with the notice types' own message
  const variantMessage = JSON.parse(fs.readFileSync(path.join(here, '../data/layout-variants.json'), 'utf-8')).messages.variantNotice;
  assert.throws(() => checkVariantOption(T, 'seeded'), (e) => e.message === variantMessage);
});

test('the checker: the nearest correct letter is not flagged, and each rule fires on its own', () => {
  const g = gen('pre-clean', 'neg'); const base = g.groundTruth.documents[0].fields;
  const check = (over) => sig(checkDenialLetter({ ...base, ...Object.fromEntries(Object.entries(over).map(([k, v]) => [`${T}.${k}`, v])) }, TEXT, EOB_TEXT));
  assert.deepEqual(check({}), []);
  assert.deepEqual(check({ clinicalRationale: TEXT.rationaleOnRequest }), [], 'the free-on-request statement alone');
  const recv = iso(base[`${T}.received`]); const on = (n) => { const d = new Date(Date.parse(`${recv}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10); return `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`; };
  assert.deepEqual(check({ date: on(15) }), [], 'day 15');
  assert.deepEqual(check({ date: on(16) }), ['late-notice@commercial-denial.date'], 'day 16 with no extension');
  assert.deepEqual(check({ date: on(25), extensionNotice: TEXT.extension.notice.replace('{date}', on(10)).replace('{circumstance}', TEXT.extension.circumstances[0]).replace('{expected}', on(30)) }), [], 'a noticed extension');
  assert.deepEqual(check({ date: on(25), extensionNotice: TEXT.extension.notice.replace('{date}', on(15)).replace('{circumstance}', TEXT.extension.circumstances[0]).replace('{expected}', on(30)) }), ['late-notice@commercial-denial.date'], 'noticed on the last day');
  assert.deepEqual(check({ appealWindow: TEXT.appealWindow.fromReceipt.replace('{days}', '180') }), []);
  assert.deepEqual(check({ appealWindow: TEXT.appealWindow.fromReceipt.replace('{days}', '179') }), ['wrong-appeal-deadline@commercial-denial.appealWindow']);
  assert.deepEqual(check({ appealDecisionTime: TEXT.appealDecisionTime.oneLevel.replace('{days}', '30') }), []);
  assert.deepEqual(check({ appealDecisionTime: TEXT.appealDecisionTime.twoLevels.replace('{days}', '15') }), []);
  assert.deepEqual(check({ appealDecisionTime: TEXT.appealDecisionTime.twoLevels.replace('{days}', '16') }), ['wrong-appeal-deadline@commercial-denial.appealDecisionTime']);
  assert.deepEqual(check({ appealLevels: TEXT.appealLevels['2'] }), []);
  // the external review deadline is a floor: longer is allowed, and a bare date is not read
  const fin = gen('final-pre-clean', 'neg').groundTruth.documents[0].fields;
  const checkF = (over) => sig(checkDenialLetter({ ...fin, ...Object.fromEntries(Object.entries(over).map(([k, v]) => [`${T}.${k}`, v])) }, TEXT, EOB_TEXT));
  assert.deepEqual(checkF({}), []);
  assert.deepEqual(checkF({ externalReviewDeadline: TEXT.externalReviewDeadline.shorter.replace('{days}', '200') }), [], 'longer than four months');
  assert.deepEqual(checkF({ externalReviewDeadline: TEXT.externalReviewDeadline.shorter.replace('{days}', '119') }), ['wrong-appeal-deadline@commercial-denial.externalReviewDeadline']);
  const dated = (last) => `${TEXT.externalReviewDeadline.clean} ${TEXT.externalReviewDeadline.dated.replace('{noticeDate}', '10/30/2026').replace('{date}', last)}`;
  assert.deepEqual(checkF({ externalReviewDeadline: dated('02/28/2027') }), ['wrong-appeal-deadline@commercial-denial.externalReviewDeadline'], 'the last day of February is short');
  assert.deepEqual(checkF({ externalReviewDeadline: dated('03/02/2027') }), [], 'a later date');
  assert.deepEqual(checkF({ expeditedExternalReviewTime: TEXT.expedited.days.replace('{days}', '3') }), []);
  assert.deepEqual(checkF({ expeditedExternalReviewTime: TEXT.expedited.days.replace('{days}', '4') }), ['wrong-appeal-deadline@commercial-denial.expeditedExternalReviewTime']);
  assert.deepEqual(checkF({ voluntaryAppeal: TEXT.voluntaryAppeal.fee.replace('{amount}', '$25.00') }), ['misstated-rights@commercial-denial.voluntaryAppeal']);
});

test('scoring the generated C3 and C6: a decoy\'s field is one false alarm, an error\'s field finds it', () => {
  for (const s of ['post-extension-mismatch', 'pre-late-rights']) {
    const key = gen(s, 'score').groundTruth;
    for (const d of key.decoys) for (const where of [d.fieldRef, d.relatedFieldRef].filter(Boolean)) {
      const r = scoreExtraction(key, { errors: [{ kind: key.errors[0].kind, fieldRef: where }] }).errors;
      assert.equal(r.falseAlarms, 1, `${s} ${d.kind} at ${where}`); assert.deepEqual(r.decoysFlagged, [d.id]); assert.equal(r.found, 0);
    }
    for (const e of key.errors) {
      const r = scoreExtraction(key, { errors: [{ kind: e.kind, fieldRef: e.fieldRef }] }).errors;
      assert.equal(r.found, 1, `${s} ${e.kind} at ${e.fieldRef}`); assert.equal(r.falseAlarms, 0);
    }
  }
});

test('PI, PO and VL letters: elective services only, never mental health or substance use, and a hard visit limit', () => {
  const pa = Object.entries(SERVICES).filter(([, s]) => s.priorAuth).map(([id]) => id).sort();
  const limited = [...new Set(Object.values(DESIGNS.designs).map((d) => d.visitLimit?.service).filter(Boolean))];
  assert.deepEqual([...pa, ...limited].sort(), ['acupuncture', 'knee-surgery-facility', 'knee-surgery-surgeon'], 'review a new prior-authorization or visit-limited service for mental health and substance use before adding it here');
  // the prior-authorization services are billed only on the elective surgery shape, which is never an emergency
  for (const [name, shape] of Object.entries(SHAPES)) {
    const src = shape.toString();
    if (pa.some((id) => src.includes(`'${id}'`))) { assert.equal(name, 'surgery'); assert.ok(!/emergency:\s*true/.test(src), 'surgery is never an emergency claim'); }
  }
  for (const d of Object.values(DESIGNS.designs)) if (d.visitLimit) assert.deepEqual(Object.keys(d.visitLimit).sort(), ['limit', 'rule', 'service', 'visits']);
  assert.match(DESIGNS.designs.ppo.visitLimit.rule, /past the limit it is not covered/); assert.equal(DESIGNS.designs.hsa.visitLimit.rule, 'as the ppo');
});
