// The companion plumbing: partBDocument builds an existing type's document from claims already drawn, exactly as
// generateDocument does (so a notice's MSN or MA EOB can come from the notice's claim); asCompanion turns that type's
// own key into a 1.8 companion key naming its notice; the roles table agrees with the answer key's; a scenario names
// only its type's roles; a companion's stream, blind id and file suffix are its own; batch parts and pairs lines are
// inert for types without companions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { generateDocument, partBDocument, loadScenario } from '../src/generate/index.js';
import { makeRng } from '../src/generate/rng.js';
import { makePlace, makeBeneficiary } from '../src/generate/entities.js';
import { makeEncounters } from '../src/generate/encounter.js';
import { asCompanion, COMPANION_ROLES, rolesOf, companionType, scenarioRoles, companionRng, expandParts, pairsLine, NOTICE_ROLE } from '../src/companions.js';
import { blindCompanionId, blindId } from '../src/blind.js';
import { seedSuffixes, listScenarios, RENDERERS } from '../src/index.js';
import { variantIds } from '../src/variants.js';
import { PRESETS } from '../src/presets.js';
import { PAIRED_TYPES } from '../src/generate/provider-statement.js';
import { KINDS, COMPANION_TYPE, NOTICE_TYPES } from './fixtures/new-type-keys.js';
import { spawnSync } from 'child_process';
import os from 'os';

const here = path.dirname(fileURLToPath(import.meta.url));
const validate = (() => { const a = new Ajv2020({ allErrors: true, strict: false }); addFormats(a); return a.compile(JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'))); })();

test('partBDocument from the same draws gives generateDocument\'s document and key', () => {
  for (const [type, scenario] of [['msn', 'baseline-clean'], ['msn', 'duplicate-beside-repeat-visit'], ['hmo-eob', 'baseline-clean'], ['itemized-bill', 'baseline-clean']]) {
    const seed = `seam-${type}`; const sc = loadScenario(type, scenario);
    const rng = makeRng(seed, type, scenario); const place = makePlace(rng);
    const beneficiary = makeBeneficiary(rng, place, { referenceSurname: !!sc.referenceSurname });
    const claims = makeEncounters(rng, place, { claimCount: sc.claimCount, claimShapes: sc.claimShapes, periodStart: sc.period.start, periodEnd: sc.period.end });
    const a = partBDocument({ type, scenario, sc, seed, rng, beneficiary, claims });
    const b = generateDocument({ type, scenario, seed });
    assert.deepEqual(a.groundTruth, b.groundTruth, `${type}/${scenario}`); assert.deepEqual(JSON.stringify(a.data), JSON.stringify(b.data));
  }
  assert.throws(() => partBDocument({ type: 'msn', scenario: 'x', sc: { claimCount: 0 }, seed: 's', rng: makeRng('s'), beneficiary: {}, claims: [] }), /claims/, 'the scenario is checked here too');
});

test('asCompanion: the type\'s own key at 1.8, naming a notice, and nothing else changed', () => {
  for (const type of ['msn', 'hmo-eob', 'commercial-eob']) {
    const own = generateDocument({ type, scenario: 'baseline-clean', seed: 'comp' }).groundTruth;
    const c = asCompanion(own);
    assert.equal(c.schemaVersion, '1.8'); assert.deepEqual(c.companions, [{ role: 'notice', with: null }]);
    const { schemaVersion, companions, ...rest } = c; const { schemaVersion: v0, ...rest0 } = own;
    assert.deepEqual(rest, rest0, type); assert.ok(!('companions' in own), 'the original key is untouched');
    assert.ok(validate(c), `${type}: ${JSON.stringify(validate.errors)}`);
    assert.throws(() => asCompanion(c), { code: 'COMPANION' });
  }
  assert.throws(() => asCompanion({ pair: { role: 'eob' } }), { code: 'COMPANION' });
});

test('the roles table: each notice type\'s role and companion type, as the answer key and the schema have them', () => {
  assert.deepEqual(Object.keys(COMPANION_ROLES).sort(), [...NOTICE_TYPES].sort());
  for (const type of NOTICE_TYPES) {
    const roles = [...new Set(Object.values(KINDS[type]).filter(Boolean))];
    assert.deepEqual(rolesOf(type), roles, type);
    for (const r of roles) assert.equal(companionType(type, r), COMPANION_TYPE[type], `${type} ${r}`);
  }
  for (const type of Object.keys(RENDERERS).filter((t) => !NOTICE_TYPES.includes(t))) { assert.deepEqual(rolesOf(type), [], type); assert.equal(companionType(type, 'eob'), null); }
  assert.deepEqual(rolesOf('constructor'), []); assert.equal(companionType('abn', 'constructor'), null); assert.equal(NOTICE_ROLE, 'notice');
});

test('a scenario names only its type\'s roles, each once; loadScenario refuses any other', () => {
  assert.deepEqual(scenarioRoles('abn', { companions: ['msn'] }), ['msn']);
  assert.deepEqual(scenarioRoles('abn', {}), []);
  for (const [type, c] of [['abn', ['eob']], ['abn', ['msn', 'msn']], ['abn', 'msn'], ['part-d-eob', ['eob']], ['msn', ['bill']], ['gfe', [{}]], ['hmo-eob', ['notice']]])
    assert.throws(() => scenarioRoles(type, { companions: c }), /companion role/, `${type} ${JSON.stringify(c)}`);
  for (const type of Object.keys(RENDERERS)) for (const sc of listScenarios(type)) loadScenario(type, sc);   // every published scenario still loads
  // a scratch copy of the package with an MSN scenario that names a companion: loadScenario refuses it
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-roles-'));
  try {
    for (const d of ['src', 'scenarios', 'data', 'reference-data']) fs.cpSync(path.join(here, '..', d), path.join(dir, d), { recursive: true });
    fs.copyFileSync(path.join(here, '../package.json'), path.join(dir, 'package.json')); fs.symlinkSync(path.join(here, '../../../node_modules'), path.join(dir, 'node_modules'));
    const sc = JSON.parse(fs.readFileSync(path.join(dir, 'scenarios/msn/baseline-clean.json'), 'utf-8')); sc.companions = ['bill'];
    fs.writeFileSync(path.join(dir, 'scenarios/msn/x-companion.json'), JSON.stringify(sc));
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(path.join(dir, 'src/generate/index.js'))}); try { m.loadScenario('msn', 'x-companion'); console.log('loaded'); } catch (e) { console.log('refused: ' + e.message); }`], { encoding: 'utf-8' });
    assert.match(r.stdout, /refused: .*companion role/, r.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a companion\'s stream, blind id and file suffix are its own; batch parts and pairs lines are inert without roles', () => {
  const a = companionRng('s', 'abn', 'x', 'msn'); const b = companionRng('s', 'abn', 'x', 'msn'); const main = makeRng('s', 'abn', 'x');
  const draws = (r) => Array.from({ length: 5 }, () => r());
  const da = draws(a); assert.deepEqual(da, draws(b)); assert.notDeepEqual(da, draws(main)); assert.notDeepEqual(da, draws(companionRng('s', 'abn', 'x', 'bill')));
  const salt = '0'.repeat(32); const id = blindId(salt, { type: 'abn', scenario: 'x', seed: 's' }); const id2 = blindId(salt, { type: 'abn', scenario: 'y', seed: 's' });
  const c = blindCompanionId(salt, id, 'msn');
  assert.match(c, /^doc-[0-9a-f]{16}$/); assert.equal(c, blindCompanionId(salt, id, 'msn'));
  assert.notEqual(c, blindCompanionId(salt, id, 'bill')); assert.notEqual(c, blindCompanionId(salt, id2, 'msn')); assert.notEqual(c, id);
  assert.notEqual(c, blindCompanionId('1'.repeat(32), id, 'msn'));
  // the suffixes an existing type had are unchanged; a notice type adds .<role>
  for (const type of Object.keys(RENDERERS).filter((t) => !NOTICE_TYPES.includes(t))) assert.deepEqual(seedSuffixes(type), [...PRESETS.map((p) => `_${p}`), ...(PAIRED_TYPES.includes(type) ? ['.bill'] : []), ...(type === 'commercial-eob' ? ['.a', '.b'] : []), ...variantIds(type).map((v) => `.${v}`.toLowerCase())], type);
  assert.ok(seedSuffixes('commercial-denial').includes('.eob') && seedSuffixes('ma-denial').includes('.eob') && seedSuffixes('abn').includes('.msn'));
  assert.ok(seedSuffixes('abn').includes('.msn') && seedSuffixes('gfe').includes('.bill') && !seedSuffixes('part-d-eob').some((x) => x.startsWith('.')));
  assert.ok(!seedSuffixes('msn').includes('.msn'), 'x.msn stays a seed for the MSN itself');
  const jobs = [{ type: 'msn', scenario: 'a', seed: '1' }, { type: 'abn', scenario: 'b', seed: '2' }];
  assert.deepEqual(expandParts(jobs.slice(0, 1), () => []), jobs.slice(0, 1));
  assert.deepEqual(expandParts(jobs, (j) => (j.type === 'abn' ? ['msn'] : [])), [jobs[0], jobs[1], { ...jobs[1], companion: 'msn' }]);
  assert.equal(pairsLine('n', null, null), null); assert.deepEqual(pairsLine('doc-a', 'msn', 'doc-b'), { notice: 'doc-a', msn: 'doc-b' });
});

test('the examples: one per published notice scenario, each with exactly the companions its scenario names, written as <name>.<role>.pdf', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(here, '../../../examples/manifest.json'), 'utf-8'));
  for (const type of Object.keys(COMPANION_ROLES)) {
    const ex = manifest.examples.filter((e) => e.type === type);
    assert.deepEqual(ex.map((e) => e.scenario).sort(), listScenarios(type).sort(), type);
    for (const e of ex) {
      const roles = scenarioRoles(type, loadScenario(type, e.scenario));
      assert.deepEqual((e.companions || []).map((c) => [c.role, c.type, c.file]), roles.map((r) => [r, companionType(type, r), `${type}_${e.scenario}_example.${r}.pdf`]), `${type} ${e.scenario}`);
      for (const c of e.companions || []) assert.ok(c.pages >= 1 && /^[0-9a-f]{64}$/.test(c.textSha256) && /^[0-9a-f]{64}$/.test(c.groundTruthSha256), `${type} ${e.scenario} ${c.role}`);
    }
  }
});
