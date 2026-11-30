// Answer key 1.8: the five notice types and their companions. The fixture keys of every type validate; the schema
// holds each type to its named fields, its notice kinds and their companions, and a located, graded entry for every
// error and decoy; a companion's own key names its notice; no value passes the 1,000-character cap; versions before
// 1.8 are not loosened. Every long fixed text the tables print from a CMS snapshot fits the cap, whole or in parts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { generateData } from '../src/generate/index.js';
import { LIMITS } from '../src/verify.js';
import { FIELD_CAP, sentences, splitParts, partFields, listFields } from '../src/generate/fixed-parts.js';
import { FIELDS, KINDS, SPECS, NOTICE_TYPES, COMPANION_TYPES, fixtureKey, companionKey, abnDisclosure } from './fixtures/new-type-keys.js';
import { collisionProblems } from './lib/collisions.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'));
const ajv = new Ajv2020({ allErrors: true, strict: false }); addFormats(ajv);
const validate = ajv.compile(schema);
const ok = (k) => validate(k);
const edit = (k, f) => { const c = structuredClone(k); f(c); return c; };
// the notices' lists whose rows the schema holds whole (cells every row has; the most rows the type writes)
const ROWS = {
  abn: { list: 'abn.items', cells: ['item', 'reason', 'cost'], rows: 3 },
  gfe: { list: 'gfe.lines', cells: ['description', 'diagnosisCode', 'expectedCharge', 'quantity', 'serviceCode'], rows: 3 },
  'part-d-eob': { list: 'part-d-eob.chart1.rows', cells: ['drug', 'drugPrice', 'fillDate', 'lowerCostAlternative', 'otherPayer', 'otherPayments', 'pharmacy', 'planPaid', 'priceChange', 'rxNumber', 'supply', 'youPaid'], rows: 4 },
};
const every = () => NOTICE_TYPES.flatMap((type) => Object.keys(SPECS[type]).map((id) => [type, id]));
const paired = () => every().filter(([type, id]) => KINDS[type][SPECS[type][id].notice.kind]);

test('every fixture key of the five types validates, and so does each companion\'s own key', () => {
  for (const [type, id] of every()) assert.ok(ok(fixtureKey(type, id)), `${type} ${id}: ${JSON.stringify(validate.errors)}`);
  assert.equal(paired().length, 7, 'the paired fixtures');
  for (const [type, id] of paired()) {
    const c = companionKey(type, id);
    assert.ok(ok(c), `${type} ${id} companion: ${JSON.stringify(validate.errors)}`);
    assert.deepEqual(c.companions, [{ role: 'notice', with: fixtureKey(type, id).documents[0].id }]);
    assert.deepEqual(fixtureKey(type, id).companions, [{ role: KINDS[type][SPECS[type][id].notice.kind], with: c.documents[0].id }]);
  }
});

test('both copies of the schema describe 1.8 in the reviewed words of data/notice-schema.json', () => {
  const W = JSON.parse(fs.readFileSync(path.join(here, '../data/notice-schema.json'), 'utf-8')).schema;
  for (const file of ['../../../schemas/ground-truth.schema.json', '../../mcp/resources/ground-truth.schema.json']) {
    const p = JSON.parse(fs.readFileSync(path.join(here, file), 'utf-8')).properties;
    assert.ok(p.schemaVersion.description.endsWith(` ${W.schema18}`), file);
    assert.equal(p.companions.description, W.companions, file);
    assert.equal(p.companions.items.properties.role.description, W.companionsRole, file);
    assert.equal(p.companions.items.properties.with.description, W.companionsWith, file);
    assert.equal(p.notice.description, W.notice, file); assert.equal(p.notice.properties.kind.description, W.noticeKind, file);
    assert.equal(p.errors.items.properties.settled.description, W.settled, file); assert.equal(p.decoys.items.properties.settled.description, W.settled, file);
    assert.ok(p.documents.items.properties.type.description.endsWith(` ${W.documentTypes18}`), file);
  }
});

test('each type\'s required fields in the schema are the fixture\'s named fields', () => {
  for (const type of NOTICE_TYPES) {
    const rule = schema.allOf.find((r) => r.if?.allOf?.some((x) => x.properties?.documents?.prefixItems?.[0]?.properties?.type?.const === type));
    const f = rule.then.properties.documents.prefixItems[0].properties.fields;
    const F = FIELDS[type];
    const L = ROWS[type];
    assert.deepEqual(f.required, [...F.fields.filter((x) => !F.parts.includes(x)).map((x) => `${type}.${x}`), ...(L ? L.cells.map((c) => `${L.list}[0].${c}`) : [])], type);
    // a list's row: the first always, and a row with one cell has all of them, up to the most rows the type writes
    const want = L ? Object.fromEntries(Array.from({ length: L.rows }, (_, i) => L.cells.map((c) => [`${L.list}[${i}].${c}`, L.cells.filter((o) => o !== c).map((o) => `${L.list}[${i}].${o}`)])).flat()) : undefined;
    assert.deepEqual(f.dependentRequired, want, type);
    assert.deepEqual(rule.then.properties.notice.properties.kind.enum, Object.keys(KINDS[type]), type);
  }
  assert.equal(FIELD_CAP, LIMITS.valueLength, 'the field cap is verify.js\'s value cap');
});

test('a new type\'s error or decoy needs a location, a grade and (errors) a rule; no document-level entries', () => {
  const k = fixtureKey('commercial-denial', 'C6');
  for (const part of ['errors', 'decoys']) {
    assert.ok(!ok(edit(k, (c) => { c[part][0].fieldRef = null; })), `${part}: no location`);
    assert.ok(!ok(edit(k, (c) => { delete c[part][0].fieldRef; })), `${part}: no fieldRef`);
    assert.ok(!ok(edit(k, (c) => { delete c[part][0].settled; })), `${part}: no grade`);
    assert.ok(!ok(edit(k, (c) => { c[part][0].settled = 'guidance'; })), `${part}: an unknown grade`);
    assert.ok(ok(edit(k, (c) => { c[part][0].lineRef = 'claims[0]'; c[part][0].fieldRef = null; })), `${part}: a lineRef alone locates it`);
  }
  assert.ok(!ok(edit(k, (c) => { delete c.errors[0].rule; })), 'an error without its rule');
  assert.ok(!ok(edit(k, (c) => { delete c.decoys[0].rule; })), 'a decoy without its rule');
});

test('a new type\'s fields: its own namespace, every named field, the long ones in parts under the cap', () => {
  const k = fixtureKey('abn', 3);
  const f = k.documents[0].fields;
  assert.ok(Object.keys(f).filter((x) => x.startsWith('abn.text.disclosure[')).length >= 2, 'the PRA statement in parts');
  assert.equal(Object.keys(f).filter((x) => x.startsWith('abn.text.disclosure[')).map((x) => f[x]).join(' '), abnDisclosure(), 'the parts join to the statement');
  for (const [x, v] of Object.entries(f)) if (x.startsWith('abn.text.disclosure[')) assert.equal(sentences(v).join(' '), v, 'whole sentences');
  const whole = edit(k, (c) => { const g = c.documents[0].fields; for (const x of Object.keys(g)) if (x.startsWith('abn.text.disclosure[')) delete g[x]; g['abn.text.disclosure'] = abnDisclosure(); });
  assert.ok(abnDisclosure().length > FIELD_CAP);
  assert.ok(!ok(whole), 'the whole PRA statement in one field');
  assert.ok(!ok(edit(k, (c) => { const g = c.documents[0].fields; for (const x of Object.keys(g)) if (x.startsWith('abn.text.disclosure')) delete g[x]; })), 'the statement neither whole nor in parts');
  assert.ok(ok(edit(k, (c) => { const g = c.documents[0].fields; for (const x of Object.keys(g)) if (x.startsWith('abn.text.disclosure')) delete g[x]; g['abn.text.disclosure'] = null; })), 'the statement left out (null)');
  assert.ok(!ok(edit(k, (c) => { c.documents[0].fields['gfe.patientName'] = 'x'; })), 'another type\'s field');
  assert.ok(!ok(edit(k, (c) => { c.documents[0].fields.patientName = 'x'; })), 'a field outside any namespace');
  assert.ok(!ok(edit(k, (c) => { delete c.documents[0].fields['abn.patientName']; })), 'a named field missing');
  assert.ok(!ok(edit(k, (c) => { c.documents[0].fields['abn.additionalInformation'] = 'x'.repeat(FIELD_CAP + 1); })), 'a value over the cap');
  assert.ok(ok(edit(k, (c) => { c.documents[0].fields['abn.additionalInformation'] = 'x'.repeat(FIELD_CAP); })), 'a value at the cap');
  const gfe = fixtureKey('gfe', 10);
  assert.ok(!ok(edit(gfe, (c) => { delete c.documents[0].fields['gfe.separatelyScheduled.howToObtain']; })), 'half a block');
  assert.ok(ok(fixtureKey('gfe', 9)), 'a block left out (null)');
  assert.throws(() => splitParts(`${'word '.repeat(250)}end.`), { code: 'FIELD_CAP' });
  assert.deepEqual(partFields('t.x', null), { 't.x': null });
  assert.deepEqual(listFields('t.l', ['a', 'b']), { 't.l[0]': 'a', 't.l[1]': 'b' });
  assert.deepEqual(sentences('Call the U.S. Department of Labor. Then wait.'), ['Call the U.S. Department of Labor.', 'Then wait.']);
});

test('the notice: a kind of its type, and the companion that kind always renders with, and no other', () => {
  const post = fixtureKey('commercial-denial', 'C1'); const pre = fixtureKey('commercial-denial', 'C6');
  assert.ok(!ok(edit(post, (c) => { delete c.notice; })), 'no notice');
  assert.ok(!ok(edit(post, (c) => { c.notice.kind = 'payment'; })), 'another type\'s kind');
  assert.ok(!ok(edit(post, (c) => { c.notice.facts = { a: 1 }; })), 'a fact that is no scalar');
  assert.ok(!ok(edit(post, (c) => { c.companions = []; })), 'post-service without its EOB');
  assert.ok(!ok(edit(post, (c) => { c.companions[0].role = 'bill'; })), 'post-service with another role');
  assert.ok(!ok(edit(post, (c) => { c.companions.push({ role: 'eob', with: null }); })), 'two companions');
  assert.ok(!ok(edit(post, (c) => { delete c.companions; })), 'no companions list');
  assert.ok(!ok(edit(pre, (c) => { c.companions = [{ role: 'eob', with: null }]; })), 'a standalone kind with a companion');
  assert.ok(!ok(edit(fixtureKey('part-d-eob', 1), (c) => { c.companions = [{ role: 'eob', with: null }]; })), 'the Part D EOB with a companion');
  assert.ok(!ok(edit(fixtureKey('abn', 9), (c) => { c.companions[0].role = 'eob'; })), 'a professional ABN with an EOB');
  assert.ok(!ok(edit(fixtureKey('gfe', 1), (c) => { c.notice.kind = 'requested'; })), 'a requested GFE with a statement');
  assert.ok(!ok(edit(post, (c) => { c.pair = { role: 'eob', with: null, claim: 0, variant: 'x', params: {} }; })), 'pair at 1.8');
});

test('a companion\'s key at 1.8 names its notice, follows its own type\'s rules and is no notice itself', () => {
  const msn = companionKey('abn', 9); const com = companionKey('commercial-denial', 'C1'); const hmo = companionKey('ma-denial', 'S7'); const bill = companionKey('gfe', 1);
  assert.ok(!ok(edit(msn, (c) => { delete c.companions; })), 'an MSN at 1.8 without companions');
  for (const role of ['eob', 'msn', 'bill']) assert.ok(!ok(edit(msn, (c) => { c.companions[0].role = role; })), `an MSN at 1.8 naming a ${role}`);
  assert.ok(!ok(edit(msn, (c) => { c.companions = []; })), 'an MSN at 1.8 naming nothing');
  assert.ok(!ok(edit(msn, (c) => { c.notice = { kind: 'professional' }; })), 'a companion with a notice');
  assert.ok(!ok(edit(bill, (c) => { c.companions[0].role = 'bill'; })), 'a statement naming a bill');
  assert.ok(!ok(edit(com, (c) => { delete c.plan; })), 'a commercial EOB at 1.8 without its plan');
  assert.ok(!ok(edit(com, (c) => { delete c.claims[0].lines[0].network; })), 'a commercial EOB at 1.8 without a line fact');
  assert.ok(!ok(edit(msn, (c) => { c.plan = com.plan; })), 'a plan on an MSN at 1.8');
  assert.ok(!ok(edit(hmo, (c) => { delete c.deductibleMetBefore; })), 'an MA EOB at 1.8 without deductibleMetBefore');
  assert.ok(!ok(edit(hmo, (c) => { delete c.claims[0].lines[0].copay; })), 'an MA EOB at 1.8 without a line\'s share');
  assert.ok(ok(edit(msn, (c) => { c.errors.push({ kind: 'coverage-denial', documentId: c.documents[0].id, lineRef: null, fieldRef: null, severity: 'info', rule: 'r' }); })), 'a companion entry needs no grade or location');
  const itemized = generateData({ type: 'itemized-bill', scenario: 'baseline-clean', seed: 'v18' }).groundTruth;
  assert.ok(!ok(edit(itemized, (c) => { c.schemaVersion = '1.8'; c.companions = [{ role: 'notice', with: null }]; })), 'an itemized bill at 1.8');
  assert.ok(!ok(edit(bill, (c) => { c.documents[0].type = 'provider-statement'; })), 'the paired statement type at 1.8');
  assert.deepEqual(COMPANION_TYPES, ['commercial-eob', 'hmo-eob', 'msn', 'self-pay-statement']);
});

test('versions before 1.8 are not loosened: no companions, notice or grade, and the 1.7 rules stand', () => {
  const msn = generateData({ type: 'msn', scenario: 'baseline-clean', seed: 'v18' }).groundTruth;
  const ppo = generateData({ type: 'ppo-eob', scenario: 'baseline-clean', seed: 'v18' }).groundTruth;
  const com = generateData({ type: 'commercial-eob', scenario: 'baseline-clean', seed: 'v18' }).groundTruth;
  const decoyKey = generateData({ type: 'msn', scenario: 'duplicate-beside-repeat-visit', seed: 'v18' }).groundTruth;
  for (const k of [msn, ppo, com, decoyKey]) assert.ok(ok(k), JSON.stringify(validate.errors));
  for (const ver of ['1.3', '1.4', '1.5', '1.6', '1.7']) {
    assert.ok(!ok(edit(msn, (c) => { c.schemaVersion = ver; c.companions = []; })), `${ver} with companions`);
    assert.ok(!ok(edit(msn, (c) => { c.schemaVersion = ver; c.notice = { kind: 'monthly' }; })), `${ver} with a notice`);
    assert.ok(!ok(edit(decoyKey, (c) => { c.schemaVersion = ver; c.decoys[0].settled = 'regulation'; })), `${ver} with a graded decoy`);
    assert.ok(!ok(edit(decoyKey, (c) => { c.schemaVersion = ver; c.errors[0].settled = 'regulation'; })), `${ver} with a graded error`);
  }
  const added = { kind: 'math-error', documentId: 'x', severity: 'low' };
  assert.ok(ok(edit(ppo, (c) => { c.errors.push(added); })), 'an error added to a 1.3 key');
  assert.ok(!ok(edit(ppo, (c) => { c.errors.push({ ...added, settled: 'model' }); })), 'a graded error on a 1.3 key');
  assert.ok(!ok(edit(com, (c) => { delete c.plan; })), 'a 1.7 commercial key without plan');
  assert.ok(!ok(edit(com, (c) => { c.schemaVersion = '1.6'; })), 'a commercial EOB at 1.6');
  assert.ok(!ok(edit(msn, (c) => { c.schemaVersion = '1.7'; })), 'a 1.7 key that is no commercial EOB');
  assert.ok(!ok(edit(msn, (c) => { c.schemaVersion = '1.8'; })), 'an MSN at 1.8 without companions');
  assert.ok(!ok(edit(fixtureKey('abn', 1), (c) => { c.schemaVersion = '1.7'; })), 'a notice key at 1.7');
  assert.ok(!ok(edit(fixtureKey('abn', 1), (c) => { c.schemaVersion = '1.9'; })), 'an unknown version');
});

test('the fixture specs pass the collision check, and planted collisions are refused', () => {
  for (const [type, id] of every()) assert.deepEqual(collisionProblems(fixtureKey(type, id)), [], `${type} ${id}`);
  // a decoy whose related location contains an error's related location (Part D's D11 keyed at the whole group)
  const pd = edit(fixtureKey('part-d-eob', 11), (c) => { c.decoys.find((d) => d.kind === 'lis-no-deductible-stage').relatedFieldRef = 'part-d-eob.stage.current'; });
  assert.equal(collisionProblems(pd).length, 1, 'decoy containing an error location');
  // an error's related location equal to a decoy's location (M-5 keyed beside the Fast Appeal decoy)
  const ma = edit(fixtureKey('ma-denial', 'S8'), (c) => { c.errors.find((e) => e.kind === 'misstated-rights').relatedFieldRef = 'ma-denial.fastAppeal'; });
  assert.equal(collisionProblems(ma).length, 1, 'error at a decoy location');
  // an error whose location contains a decoy's (the whole dispute disclaimer missing beside its window decoy)
  const gfe = edit(fixtureKey('gfe', 10), (c) => { c.decoys.push({ id: 'decoy-9', kind: 'dispute-window-from-bill-date', documentId: c.documents[0].id, fieldRef: 'gfe.disclaimer.dispute.window', lineRef: null, settled: 'model', rule: 'r' }); });
  assert.equal(collisionProblems(gfe).length, 1, 'error containing a decoy location');
  // two errors of one kind on one row
  const lines = edit(fixtureKey('gfe', 9), (c) => { c.errors.push({ ...c.errors[0], fieldRef: 'gfe.lines[0]' }, { ...c.errors[0], fieldRef: 'gfe.lines[0].serviceCode' }); });
  assert.equal(collisionProblems(lines).length, 1, 'two errors of one kind, nested');
  assert.deepEqual(collisionProblems(edit(fixtureKey('gfe', 9), (c) => { c.errors.push({ ...c.errors[0], kind: 'misstated-rights' }); })), [], 'two kinds at one field');
});

// Every long fixed text the tables print from a CMS snapshot, cut from the snapshot as the form prints it (Medicaid
// square-bracket text left out of the IDN; the Part D model's bracketed instructions kept, which only adds length;
// page footers dropped). Raw text up to 800 characters may be one field (200 left for the plan's inserts); a longer
// text is kept in parts, and then every sentence must be at most 800 characters.
const PS = path.join(here, '../data/public-sources');
const FOOT = /^(Form CMS 10003-NDMCP|OMB Approval 0938-0829 \(Expires: 11\/30\/2027\))\s*$/;
function cut(file, from, o = {}) {
  const lines = fs.readFileSync(path.join(PS, file), 'utf-8').split('\n');
  const after = o.after ? lines.findIndex((l) => l.trim().startsWith(o.after)) : 0;
  let n = o.nth || 1; const start = lines.findIndex((l, i) => i > after && l.trim().startsWith(from) && --n === 0);
  assert.ok(start > 0, `${file}: ${from}`);
  let end;
  if (o.through) end = lines.findIndex((l, i) => i >= start && l.includes(o.through)) + 1;
  else { end = o.to ? lines.findIndex((l, i) => i > start && l.trim().startsWith(o.to)) : lines.length; }
  assert.ok(end > start, `${file}: end of ${from}`);
  let t = lines.slice(start, end).filter((l) => !FOOT.test(l)).join(' ');
  if (o.dropBrackets) t = t.replace(/\[[^[\]]*\]/g, ' ');
  if (o.drop) t = t.replace(o.drop, ' ');
  return t.replace(/\s+/g, ' ').trim();
}
const R131 = 'cms-r-131-2026.txt'; const IDN = 'cms-10003-ndmcp.txt'; const PD = 'cms-partd-eob-model-2026.txt';
const RIGHTS = { after: 'Important things to know about your drug coverage and your rights' };
const BLOCKS = [
  ['abn', 'text.title', () => cut(R131, 'Advance Beneficiary Notice of Non-coverage (ABN)', { through: '(ABN)' })],
  ['abn', 'text.opening', () => cut(R131, 'Medicare doesn’t pay for everything', { through: 'you may have to pay.' })],
  ['abn', 'text.tableHeadings', () => cut(R131, 'Item, test, service or care', { through: 'Estimated cost' })],
  ['abn', 'text.whatToDoNow', () => cut(R131, 'What to do now', { through: 'Choose one option below to let us know' })],
  ['abn', 'text.chooseOne', () => cut(R131, 'Choose ONE option below.', { through: 'choose for you.' })],
  ['abn', 'text.otherInsurance', () => cut(R131, 'If you choose Option 1 or 2', { through: 'require us to do this.' })],
  ['abn', 'text.option1', () => cut(R131, 'o Option 1:', { through: 'deductibles.' })],
  ['abn', 'text.option2', () => cut(R131, 'o Option 2:', { through: 'since Medicare isn’t billed.' })],
  ['abn', 'text.option3', () => cut(R131, 'o Option 3:', { through: 'if Medicare would pay.' })],
  ['abn', 'text.closing', () => cut(R131, 'This notice gives our opinion', { through: 'You can ask to get a copy.' })],
  ['abn', 'text.accessibility', () => cut(R131, 'You have the right to get Medicare information', { through: 'nondiscrimination-notice.' })],
  ['abn', 'text.disclosure', () => cut(R131, 'PRA Disclosure Statement', { through: '21244-1850.' })],
  ['ma-denial', 'title', () => cut(IDN, 'Notice of Denial of Medical Coverage', { through: 'Coverage' })],
  ['ma-denial', 'appealWindow', () => cut(IDN, 'You have the right to appeal our decision', { through: 'the next page.', dropBrackets: true })],
  ['ma-denial', 'doctorCopy', () => cut(IDN, 'Share a copy of this decision', { through: 'copy of this denial notice.' })],
  ['ma-denial', 'representative', () => cut(IDN, 'If you want someone else to act for you', { through: 'TTY users call {number}.' })],
  ['ma-denial', 'fastAppeal', () => cut(IDN, 'Fast Appeal (only available', { to: 'How to ask for an appeal with', dropBrackets: true })],
  ['ma-denial', 'howToAppeal', () => cut(IDN, 'How to ask for an appeal with', { to: 'What happens next?', dropBrackets: true })],
  ['ma-denial', 'whatHappensNext', () => cut(IDN, 'What happens next?', { to: 'How to ask for a Medicaid State Fair Hearing', dropBrackets: true })],
  ['ma-denial', 'getHelp', () => cut(IDN, 'Get help & more information', { to: '{May insert instructions', dropBrackets: true })],
  ['ma-denial', 'otherFormat', () => cut(IDN, '{May insert instructions', { dropBrackets: true })],
  ['commercial-denial', 'adrStatement', () => cut('ecfr-29cfr2560-503-1-j5iii.txt', '(iii)', { through: 'regulatory agency.' }).replace(/^.*?"|"$/g, '')],
  ['part-d-eob', 'coverBullets.notABill', () => cut(PD, 'Your EOB is not a bill.', { through: 'Your EOB is not a bill.' })],
  ['part-d-eob', 'coverBullets.notEveryMonth', () => cut(PD, 'You may not get an EOB every month.', { through: 'You may not get an EOB every month.' })],
  ['part-d-eob', 'coverBullets.mistakes', () => cut(PD, 'Take a minute to look over your EOB.', { through: 'Take a minute to look over your EOB.' })],
  ['part-d-eob', 'chart2.oopIncludes', () => cut(PD, 'Out-of-Pocket Costs include:', { to: 'Out-of-Pocket Costs DON’T include' })],
  ['part-d-eob', 'chart2.oopExcludes', () => cut(PD, 'Out-of-Pocket Costs DON’T include', { to: 'Learn more' })],
  ...[1, 2, 3, 4, 5].map((nth) => ['part-d-eob', 'stage.about', () => cut(PD, 'About Coverage Stages', { nth, to: nth < 5 ? '[Use this version of CHART 3' : 'CHART 4' })]),
  ['part-d-eob', 'chart4', () => `${cut(PD, 'CHART 4', { to: '[Use this section' })} ${cut(PD, 'If there are no formulary updates', { through: 'If there are no formulary updates', drop: /^If there are no formulary updates, insert:/ })}`],
  ['part-d-eob', 'rights.mistakes', () => cut(PD, 'See mistakes or have questions?', { ...RIGHTS, through: 'You can also call your State Health Insurance' })],
  ['part-d-eob', 'rights.options', () => cut(PD, 'Get help with your options', { ...RIGHTS, to: 'Get help paying for your drug coverage' })],
  ['part-d-eob', 'rights.extraHelp', () => cut(PD, '“Extra Help” from Medicare.', { ...RIGHTS, through: '“Extra Help” from Medicare.' })],
  ['part-d-eob', 'rights.spap', () => cut(PD, 'Help from your State Pharmaceutical Assistance Program.', { ...RIGHTS, through: 'Help from your State Pharmaceutical' })],
  ['part-d-eob', 'rights.mppp', () => cut(PD, 'Medicare Prescription Payment Plan', { ...RIGHTS, to: 'Get help with drug coverage or payment problems' })],
  ['part-d-eob', 'rights.problems', () => cut(PD, 'Get help with drug coverage or payment problems', { ...RIGHTS, to: 'Get more details in the Evidence of Coverage' })],
  ['part-d-eob', 'rights.eoc', () => cut(PD, 'Get more details in the Evidence of Coverage', { ...RIGHTS, to: 'Your right to appeal' })],
  ['part-d-eob', 'rights.appeal', () => cut(PD, 'Your right to appeal', { ...RIGHTS, to: '=== CY 2026 EOB Exhibit A' })],
];
const RAW = 800;
test('every long fixed text fits the cap: whole when its raw text leaves room for inserts, else in parts of whole sentences', () => {
  const split = new Set();
  for (const [type, field, get] of BLOCKS) {
    assert.ok(FIELDS[type].fields.includes(field), `${type}.${field} is a named field`);
    const t = get(); assert.ok(t.length > 0, `${type}.${field}: cut`);
    const parts = FIELDS[type].parts.includes(field);
    if (t.length > RAW) {
      assert.ok(parts, `${type}.${field}: ${t.length} characters raw, so it is kept in parts`); split.add(`${type}.${field}`);
      for (const s of sentences(t)) assert.ok(s.length <= RAW, `${type}.${field}: a sentence of ${s.length} characters`);
      const p = splitParts(t); assert.equal(p.join(' '), t); assert.ok(p.every((x) => x.length <= FIELD_CAP));
    } else if (!parts) assert.ok(t.length <= RAW);
  }
  // the texts the tables name as long: the ABN's PRA statement, the IDN's appeal steps and its format and PRA block,
  // and Part D's "About Coverage Stages" (with its instructions)
  assert.deepEqual([...split].sort(), ['abn.text.disclosure', 'ma-denial.howToAppeal', 'ma-denial.otherFormat', 'part-d-eob.stage.about']);
  for (const type of NOTICE_TYPES) for (const f of FIELDS[type].parts) assert.ok(split.has(`${type}.${f}`) || f === 'stage.labels', `${type}.${f} kept in parts without need`);
});

test('a notice key with a list row cut short, or its first row taken out, fails the schema; every key the types write passes', () => {
  const dir = path.join(here, '../scenarios');
  for (const [type, L] of Object.entries(ROWS)) {
    let rowsSeen = 0; const files = fs.readdirSync(path.join(dir, type)).filter((x) => x.endsWith('.json'));
    for (const f of files) {
      const gt = generateData({ type, scenario: f.replace(/\.json$/, ''), seed: 'rows-1' }).groundTruth;
      assert.ok(ok(gt), `${type}/${f}: ${JSON.stringify(validate.errors)}`);
      const fields = gt.documents[0].fields;
      const rows = new Set(Object.keys(fields).filter((n) => n.startsWith(`${L.list}[`)).map((n) => +n.slice(L.list.length + 1).split(']')[0]));
      assert.ok(rows.size >= 1 && rows.size <= L.rows, `${type}/${f}: ${rows.size} rows`);
      for (const r of rows) for (const c of L.cells) assert.ok(`${L.list}[${r}].${c}` in fields, `${type}/${f}: row ${r} has no ${c}`);
      rowsSeen = Math.max(rowsSeen, rows.size);
      if (f === files[0]) {
        // the first row taken out whole, and one cell of it
        assert.ok(!ok(edit(gt, (c) => { for (const n of Object.keys(c.documents[0].fields)) if (n.startsWith(`${L.list}[0].`)) delete c.documents[0].fields[n]; })), `${type}: no first row`);
        for (const cell of L.cells) assert.ok(!ok(edit(gt, (c) => { delete c.documents[0].fields[`${L.list}[0].${cell}`]; })), `${type}: row 0 without ${cell}`);
      }
      // a later row cut short
      if (rows.size > 1) for (const cell of L.cells) assert.ok(!ok(edit(gt, (c) => { delete c.documents[0].fields[`${L.list}[${rows.size - 1}].${cell}`]; })), `${type}/${f}: the last row without ${cell}`);
    }
    assert.ok(rowsSeen > 1, `${type}: no scenario writes more than one row`);
  }
});
