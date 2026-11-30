// The integrated denial notice (ma-denial): every scenario of the 0.9.0 denial table, generated over many seeds,
// keys exactly what the independent checker (scripts/lib/ma-denial-checker.js) finds on the printed elements and
// nothing else; the scenarios match the fixture specs; the generator refuses an item off its host or beside an item
// the table keeps apart; a payment notice agrees with its HMO EOB; the dates hold the table's rules; the form's text
// is printed as the form prints it, with only the plan's inserts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js'; import addFormats from 'ajv-formats';
import { generateData, listScenarios, loadScenario } from '../src/generate/index.js';
import { TEXT, CMS, SHORT, PLAN, REDUCTION_COURSES, checkMaDenialScenario, formText } from '../src/generate/ma-denial.js';
import { checkMaDenialNotice } from '../scripts/lib/ma-denial-checker.js';
import { collisionProblems } from './lib/collisions.js';
import { SPECS } from './fixtures/new-type-keys.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'));
const ajv = new Ajv2020({ allErrors: true, strict: false }); addFormats(ajv); const validate = ajv.compile(schema);
const T = 'ma-denial'; const SEEDS = Array.from({ length: 20 }, (_, i) => `md-${i + 1}`);
const gen = (scenario, seed, overrides) => generateData({ type: T, scenario, seed, ...(overrides ? { overrides } : {}) });
const F = (g, k) => g.groundTruth.documents[0].fields[`${T}.${k}`];
const iso = (mdy) => { const [m, d, y] = mdy.split('/'); return `${y}-${m}-${d}`; };
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const sig = (xs) => xs.map((x) => `${x.kind}@${x.fieldRef}`).sort();
const received = (g) => iso(/(\d{2}\/\d{2}\/\d{4})/.exec(F(g, 'requestReceived'))[1]);
const longIso = (s) => new Date(`${s} UTC`).toISOString().slice(0, 10);

test('every scenario and seed: a valid key, no collision, and the checker finds exactly the keyed errors', () => {
  const scenarios = listScenarios(T); assert.equal(scenarios.length, 11);
  for (const s of scenarios) for (const seed of SEEDS) {
    const g = gen(s, seed); const at = `${s} ${seed}`;
    assert.ok(validate(g.groundTruth), `${at}: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    assert.deepEqual(collisionProblems(g.groundTruth), [], at);
    for (const c of g.companions || []) assert.ok(validate(c.groundTruth), `${at} companion: ${JSON.stringify(validate.errors?.slice(0, 2))}`);
    assert.deepEqual(sig(checkMaDenialNotice(g.groundTruth.documents[0].fields, TEXT)), sig(g.groundTruth.errors), at);
    for (const v of Object.values(g.groundTruth.documents[0].fields)) assert.ok(v === null || typeof v === 'number' || v.length <= 1000, `${at}: a field over the cap`);
  }
});

test('the clean notices (S1, S7, S10, S11) carry no error, and every notice keys the standing decoys of its kind', () => {
  for (const s of ['service-standard-clean', 'payment-clean', 'reduction-clean', 'expedited-clean']) for (const seed of SEEDS) assert.deepEqual(gen(s, seed).groundTruth.errors, [], `${s} ${seed}`);
  for (const s of listScenarios(T)) {
    const k = gen(s, 'standing').groundTruth; const kinds = k.decoys.map((d) => d.kind); const errs = new Set(k.errors.map((e) => e.fieldRef));
    assert.ok(kinds.includes('plan-branding'), s);
    assert.equal(kinds.includes('sixty-five-day-window'), !errs.has(`${T}.appealWindow`), s);
    assert.equal(kinds.includes('medicaid-text-deleted'), !errs.has(`${T}.stateFairHearing`), s);
    assert.equal(kinds.includes('cms-help-line-as-printed'), !errs.has(`${T}.getHelp`), s);
    for (const x of ['optional-header-fields', 'fast-appeal-section-on-payment']) assert.equal(kinds.includes(x), k.notice.kind === 'payment', `${s} ${x}`);
    assert.equal(k.notice.medicareOnly, true); assert.equal(k.notice.plan, PLAN.planName);
  }
});

test('S4, S7 and S8 as generated match the fixture specs transcribed from the table', () => {
  for (const [id, spec] of Object.entries(SPECS[T])) {
    for (const seed of ['spec-a', 'spec-b']) {
      const g = gen(spec.scenario, seed); const k = g.groundTruth; const at = `${id} ${seed}`;
      assert.equal(k.notice.kind, spec.notice.kind, at);
      if (spec.notice.expedited !== undefined) assert.equal(k.notice.expedited, spec.notice.expedited, at);
      const shape = (x) => ({ kind: x.kind, fieldRef: `${T}.${x.fieldRef}`, ...(x.relatedFieldRef ? { relatedFieldRef: `${T}.${x.relatedFieldRef}` } : {}), settled: x.settled });
      const mine = (x) => ({ kind: x.kind, fieldRef: x.fieldRef, ...(x.relatedFieldRef ? { relatedFieldRef: x.relatedFieldRef } : {}), settled: x.settled });
      assert.deepEqual(k.errors.map(mine), spec.errors.map(shape), `${at} errors`);
      assert.deepEqual(k.decoys.map(mine), spec.decoys.map(shape), `${at} decoys`);
      for (const n of spec.nulls) assert.equal(F(g, n), null, `${at} ${n} is not printed`);
      assert.equal(!!g.companions, spec.notice.kind === 'payment', at);
    }
  }
});

test('a payment notice agrees with its HMO EOB: the enrollee, member number, plan and denied line, dated after the EOB', () => {
  for (const s of ['payment-clean', 'payment-appeal-misstated', 'payment-review-misstated']) for (const seed of [...SEEDS, ...Array.from({ length: 100 }, (_, i) => `p-${i}`)]) {
    const g = gen(s, seed); const c = g.companions[0]; const e = c.groundTruth.documents[0].fields; const at = `${s} ${seed}`;
    assert.equal(c.type, 'hmo-eob'); assert.equal(c.groundTruth.schemaVersion, '1.8'); assert.deepEqual(c.groundTruth.companions, [{ role: 'notice', with: null }]);
    assert.deepEqual(g.groundTruth.companions, [{ role: 'eob', with: null }]); assert.equal(c.groundTruth.scenario, `${T}.${s}`);
    assert.deepEqual(c.groundTruth.errors.map((x) => [x.kind, x.severity, x.fieldRef]), [['coverage-denial', 'info', 'claims[0].lineItems[0]']], `${at}: the EOB is clean (its denial at info only)`);
    assert.equal(F(g, 'memberNumber'), e['metadata.memberId']); assert.equal(F(g, 'enrolleeName').replace('.', '').toUpperCase(), e['metadata.memberName']);
    assert.equal(e['metadata.planName'], PLAN.planName); assert.ok(F(g, 'planName').startsWith(PLAN.planName));
    const k = c.groundTruth.claims[0];
    assert.equal(e['claims[0].lineItems[0].maxYouMayBeBilled'], e['claims[0].lineItems[0].providersCharged'], `${at}: the member is liable for the whole charge`);
    assert.equal(e[Object.keys(e).find((x) => /^notes\[\d+\]\.text$/.test(x) && e[x] === TEXT.eobNote.text)], TEXT.eobNote.text, `${at}: the EOB prints the note`);
    const line = F(g, 'decision').split('\n')[2];
    assert.equal(line, TEXT.payment.line.replace('{service}', e['claims[0].lineItems[0].description']).replace('{dateOfService}', `${k.dateOfService.slice(5, 7)}/${k.dateOfService.slice(8)}/${k.dateOfService.slice(0, 4)}`).replace('{provider}', k.provider));
    const eobDate = longIso(e['metadata.dateOfNotice']); const notice = iso(F(g, 'date'));
    assert.ok(days(eobDate, notice) >= 0 && days(eobDate, notice) <= 3, `${at}: the notice follows the EOB`);
    assert.ok(received(g) > k.dateOfService && received(g) < eobDate, `${at}: received after the service, before the EOB`);
    assert.ok(received(g) <= longIso(e['metadata.processingPeriod.end']), `${at}: received within the month the EOB covers`);
    assert.ok(days(received(g), notice) <= 60, at);
    assert.equal(g.groundTruth.documents[0].entities.providers[0].name, k.provider);
  }
});

test('dates: each kind within its time, the timing items at theirs, every printed date in 2026', () => {
  for (const s of listScenarios(T)) for (const seed of SEEDS) {
    const g = gen(s, seed); const n = g.groundTruth.notice; const at = `${s} ${seed}`;
    const notice = iso(F(g, 'date')); assert.equal(notice.slice(0, 4), '2026', at);
    const ids = new Set([...g.groundTruth.errors, ...g.groundTruth.decoys].map((x) => x.kind));
    if (n.kind === 'reduction') {
      assert.equal(F(g, 'requestReceived'), null); assert.equal(F(g, 'requestType'), null);
      if (F(g, 'effectiveDate') !== null) { const eff = iso(/(\d{2}\/\d{2}\/\d{4})/.exec(F(g, 'effectiveDate'))[1]); assert.ok(days(notice, eff) >= 10 && days(notice, eff) <= 20 && eff.startsWith('2026'), at); }
      continue;
    }
    const took = days(received(g), notice); assert.equal(received(g).slice(0, 4), '2026', at);
    if (n.kind === 'payment') continue;
    if (n.expedited && n.request === 'part-b-drug') assert.ok(ids.has('late-notice') ? took >= 5 && took <= 8 : took <= 1, at);
    else if (n.expedited) assert.ok(took >= 0 && took <= 3, at);
    else if (n.priorAuthorization) {
      if (ids.has('late-notice')) assert.ok(took >= 22 && took <= 28, at);
      else if (ids.has('pa-extension-day-21')) {
        assert.equal(took, 21, at);
        const x = /^On (\d{2}\/\d{2}\/\d{4}), we told you in writing that we were taking up to 14 more days to decide, because (.+)\.$/.exec(F(g, 'extension'));
        assert.ok(x && days(received(g), iso(x[1])) >= 5 && days(received(g), iso(x[1])) <= 7 && TEXT.requestFacts.extensionGrounds.includes(x[2]), at);
      } else assert.ok(took >= 2 && took <= 7, at);
    } else if (ids.has('standard-day-14-no-pa')) assert.equal(took, 14, at);
    else assert.ok(took >= 2 && took <= 13, at);
    if (!ids.has('pa-extension-day-21')) assert.equal(F(g, 'extension'), null, at);
  }
  // a standard notice without prior authorization and without DM1 is decided within 13 days
  for (const seed of SEEDS) { const g = gen('service-standard-clean', seed, { decoys: [] }); const took = days(received(g), iso(F(g, 'date'))); assert.ok(took >= 2 && took <= 13, seed); }
});

test('the form prints as the form prints it: its fixed text, the help block with CMS\'s unclosed parenthesis, the footer, no Medicaid text', () => {
  for (const s of listScenarios(T)) {
    const g = gen(s, 'form'); const k = g.groundTruth; const errs = new Set(k.errors.map((e) => e.fieldRef.split('.')[1])); const pay = k.notice.kind === 'payment';
    assert.equal(F(g, 'title'), pay ? 'Notice of Denial of Payment' : CMS.title, s);
    assert.equal(F(g, 'doctorCopy'), formText(CMS.doctorCopy, { provider: '' }));
    assert.equal(F(g, 'continuingServices'), null); assert.equal(F(g, 'copySentTo'), null); assert.equal(F(g, 'dateOfService'), null); assert.equal(F(g, 'provider'), null);
    if (!errs.has('getHelp')) {
      const help = F(g, 'getHelp').split('\n');
      assert.equal(help[0], CMS.helpHeading); assert.ok(help.includes('Medicare: 1-800-MEDICARE (1-800-633-4227. TTY users call: 1-877-486-2048'), s);
      assert.ok(help.includes(CMS.helpElder) && help.includes(CMS.helpShip) && help.includes(CMS.helpRights), s);
    }
    if (!errs.has('footer')) assert.equal(F(g, 'footer'), 'Form CMS 10003-NDMCP\nOMB Approval 0938-0829 (Expires: 11/30/2027)', s);
    if (!errs.has('appealWindow')) assert.ok(F(g, 'appealWindow').includes(CMS.appealWindow.replace('{planName}', PLAN.planName)), s);
    if (!errs.has('whatHappensNext')) assert.equal(F(g, 'whatHappensNext').split('\n')[1], formText(CMS.nextText, { paymentOf: pay ? SHORT.paymentOf : '', item: k.notice.request === 'part-b-drug' ? 'Medicare Part B drug' : 'medical service/item' }), s);
    const all = Object.values(k.documents[0].fields).filter((v) => typeof v === 'string').join('\n');
    assert.ok(!/Medicaid/.test(all.replace(errs.has('stateFairHearing') ? F(g, 'stateFairHearing') : '', '')), `${s}: no Medicaid text`);
    assert.ok(!/[[\]{}]/.test(all), `${s}: no insert or bracket left in the printed text`);
    assert.ok(!/independent review entity|\bIRE\b/i.test(all), `${s}: no reviewing entity named`);
    assert.equal(F(g, 'standardAppealTime').includes(CMS.serviceExtension), k.notice.request !== 'part-b-drug', `${s}: the extension sentence on service and item requests only`);
  }
  // the reduction settings: a physician-office injection course or a DME rental, never a setting with its own notice
  assert.deepEqual(REDUCTION_COURSES, ['injections', 'rental']);
  for (const c of Object.values(TEXT.reductions)) assert.ok(!/hospital|skilled nursing|SNF|home health|CORF|hospice|rehabilitation|physical therapy/i.test(`${c.course} ${c.change}`), c.course);
});

test('the checker reports the late dates the generator never makes: day 14 with prior authorization, day 21 without the extension', () => {
  const rf = TEXT.requestFacts;
  for (const seed of SEEDS.slice(0, 5)) {
    const dm1 = gen('service-standard-clean', seed).groundTruth.documents[0].fields;
    assert.deepEqual(checkMaDenialNotice({ ...dm1, [`${T}.priorAuthorization`]: rf.priorAuthorization }, TEXT), [{ kind: 'late-notice', fieldRef: `${T}.date` }], seed);
    const dm2 = gen('service-pa-extension', seed).groundTruth.documents[0].fields;
    assert.deepEqual(checkMaDenialNotice({ ...dm2, [`${T}.extension`]: null }, TEXT).filter((x) => x.fieldRef === `${T}.date`), [{ kind: 'late-notice', fieldRef: `${T}.date` }], seed);
    assert.deepEqual(checkMaDenialNotice(dm2, TEXT).filter((x) => x.fieldRef === `${T}.date`), [], `${seed}: with its extension, on time`);
  }
});

test('the generator refuses an item off its host, an unknown argument, and items the table keeps apart', () => {
  const base = (name, over) => ({ ...loadScenario(T, name), ...over });
  const refused = (sc) => assert.throws(() => checkMaDenialScenario(sc), /ma-denial:/);
  refused(base('payment-clean', { mutations: [{ op: 'M-2' }] }));                       // no absence error beside the EOB
  refused(base('payment-clean', { mutations: [{ op: 'M-9' }] }));
  refused(base('payment-clean', { mutations: [{ op: 'M-14' }] }));
  refused(base('service-standard-clean', { mutations: [{ op: 'M-5' }] }));              // M-5 is a payment notice's
  refused(base('service-standard-clean', { mutations: [{ op: 'M-7' }], decoys: [] }));  // late only with prior authorization
  refused(base('expedited-clean', { mutations: [{ op: 'M-8' }] }));                     // M-8 is the expedited Part B drug's
  refused(base('service-pa-extension', { mutations: [{ op: 'M-7' }] }));                // M-7 beside DM2
  refused(base('payment-appeal-misstated', { mutations: [{ op: 'M-5' }, { op: 'M-18' }] }));
  refused(base('reduction-vague-no-date', { mutations: [{ op: 'M-9' }, { op: 'M-13' }] }));          // M-13 needs a reason citing a rule
  refused(base('service-standard-clean', { decoys: [{ op: 'DM2' }] }));                 // DM2 needs prior authorization
  refused(base('service-pa-extension', { decoys: [{ op: 'DM1' }] }));
  refused(base('service-form-altered', { mutations: [{ op: 'M-4', args: { days: 30 } }] }));   // 30 days is right for a service
  refused(base('expedited-drug-late', { mutations: [{ op: 'M-4', args: { days: 7 } }] }));      // and 7 for a Part B drug
  refused(base('service-form-altered', { mutations: [{ op: 'M-4', args: { color: 'red' } }] }));
  refused(base('service-form-altered', { mutations: [{ op: 'M-2' }, { op: 'M-2' }] }));
  refused(base('service-form-altered', { mutations: [{ op: 'X1' }] }));
  refused(base('payment-clean', { companions: undefined }));
  refused(base('service-standard-clean', { companions: ['eob'] }));
  refused(base('payment-clean', { request: 'service' }));
  refused(base('reduction-clean', { expedited: true }));
  refused(base('service-standard-clean', { request: 'part-b-drug' }));                  // no standard Part B drug sentence
  refused(base('expedited-clean', { request: 'item' }));
  refused(base('expedited-clean', { priorAuthorization: true }));
  refused(base('service-standard-clean', { priorAuthorization: undefined }));
  refused(base('service-standard-clean', { kind: 'final' }));
  assert.throws(() => gen('payment-clean', 'x', { companions: undefined }), /ma-denial:/);
});
