// renderGenerated renders a notice's companions beside it, on fixtures until a notice type exists: a fixture main (an
// MSN scenario with an error and a decoy, its key re-versioned to 1.8 naming a statement; this key only supplies the
// leak tokens) and a self-pay statement as its companion. Both files are written and linked both ways, the companion's
// key is a valid 1.8 companion key, and rendered blind neither PDF, nor any file name, gives the main's scenario away.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path'; import crypto from 'crypto';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { generateData, launchBrowser, findChrome, finalizePdf } from '../src/index.js';
import { renderGenerated } from '../src/render-generated.js';
import { assembleSelfPayStatement, selfPayKey } from '../src/generate/self-pay-statement.js';
import { makeRng } from '../src/generate/rng.js';
import { blindSeed, blindId, blindCompanionId } from '../src/blind.js';
import { leaksIn, tokensOf, filesUnder } from './leak-check.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const validate = (() => { const a = new Ajv2020({ allErrors: true, strict: false }); addFormats(a); return a.compile(JSON.parse(fs.readFileSync(path.join(here, '../../../schemas/ground-truth.schema.json'), 'utf-8'))); })();
const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
const SCENARIO = 'duplicate-beside-repeat-visit'; const SALT = 'c'.repeat(32);
let browser; let dir;
before(async () => { if (!skip) { browser = await launchBrowser(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-rcomp-')); } });
after(async () => { if (browser) await browser.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

function fixture(seed) {
  const main = generateData({ type: 'msn', scenario: SCENARIO, seed });
  assert.ok(main.groundTruth.errors.length && main.groundTruth.decoys.length, 'the fixture main plants an error and a decoy');
  const key = { ...main.groundTruth, schemaVersion: '1.8', companions: [{ role: 'bill', with: null }] };
  const claim = { patient: { name: 'Fixture Q. Patient', dob: '1958-07-01' }, provider: { name: 'Fixture Practice', npi: '9000000003', tin: '00-0000000', addressLines: ['1 Fixture Way', 'Tucson, AZ 85701'], phone: '520-555-0102' },
    accountNumber: '9900000002', dateOfService: '2026-03-10', lines: [{ code: '99213', description: 'visit', units: 1, charge: 160 }] };
  const sdata = assembleSelfPayStatement({ rng: makeRng(seed, 'self-pay-statement'), claim });
  const skey = selfPayKey({ data: sdata, claim, seed, scenario: `msn.${SCENARIO}`, sources: [{ what: 'w', source: 's' }] });
  return { data: main.data, groundTruth: key, companions: [{ role: 'bill', type: 'self-pay-statement', data: sdata, groundTruth: skey }] };
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('a companion is rendered with its own renderer, written as <base>.<role>, and linked to its notice both ways', { skip, timeout: 300000 }, async () => {
  const seed = 'rc-1'; const out = path.join(dir, 'plain');
  const r = await renderGenerated({ type: 'msn', scenario: SCENARIO, seed, generated: fixture(seed), outDir: out, browser });
  const base = `msn_${SCENARIO}_${seed}`;
  assert.deepEqual(fs.readdirSync(out).sort(), [`${base}.bill.ground-truth.json`, `${base}.bill.pdf`, `${base}.ground-truth.json`, `${base}.pdf`]);
  assert.equal(r.companions.length, 1); const c = r.companions[0];
  assert.deepEqual([c.role, c.type, c.pdf, c.answerKey], ['bill', 'self-pay-statement', path.join(out, `${base}.bill.pdf`), path.join(out, `${base}.bill.ground-truth.json`)]);
  const mainKey = JSON.parse(fs.readFileSync(path.join(out, `${base}.ground-truth.json`), 'utf-8'));
  const cKey = JSON.parse(fs.readFileSync(c.answerKey, 'utf-8'));
  assert.deepEqual(mainKey.companions, [{ role: 'bill', with: `${base}.bill` }]);
  assert.deepEqual(cKey.companions, [{ role: 'notice', with: base }]);
  assert.ok(validate(cKey), JSON.stringify(validate.errors));
  const bytes = fs.readFileSync(c.pdf);
  assert.equal(cKey.documents[0].sha256, sha(bytes)); assert.equal(cKey.documents[0].pages, 1); assert.equal(cKey.documents[0].fields['metadata.pageCount'], 1);
  assert.equal(mainKey.documents[0].sha256, sha(fs.readFileSync(path.join(out, `${base}.pdf`))));
  // the main's own document and key are what a render of the scenario gives, apart from the version and the link
  const plain = generateData({ type: 'msn', scenario: SCENARIO, seed }).groundTruth;
  assert.deepEqual(mainKey.errors, plain.errors); assert.deepEqual(mainKey.decoys, plain.decoys);
  // in memory, without an output folder: the same links, no files
  const mem = await renderGenerated({ type: 'msn', scenario: SCENARIO, seed, generated: fixture(seed), browser });
  assert.equal(mem.companions[0].pdf, null); assert.deepEqual(mem.groundTruth.companions, [{ role: 'bill', with: `${base}.bill` }]);
});

test('rendered blind: both documents named by their own ids, keys apart, and nothing gives the scenario away', { skip, timeout: 300000 }, async () => {
  const seed = 'rc-2'; const out = path.join(dir, 'blind'); const keys = path.join(dir, 'blind-keys');
  const job = { type: 'msn', scenario: SCENARIO, seed, layoutVariant: null };
  const b = { salt: SALT, job, seed: blindSeed(SALT, job), id: blindId(SALT, job) };
  const generated = fixture(b.seed); const tokens = tokensOf(generated.groundTruth, [seed]);
  assert.ok(tokens.includes(SCENARIO) && tokens.length >= 4, 'tokens to look for');
  const r = await renderGenerated({ type: 'msn', scenario: SCENARIO, seed, generated, b, outDir: out, keysDir: keys, browser });
  const cid = blindCompanionId(SALT, b.id, 'bill');
  assert.deepEqual(fs.readdirSync(out).sort(), [`${b.id}.pdf`, `${cid}.pdf`].sort());
  assert.deepEqual(fs.readdirSync(keys).sort(), [`${b.id}.ground-truth.json`, `${cid}.ground-truth.json`].sort());
  const mainKey = JSON.parse(fs.readFileSync(path.join(keys, `${b.id}.ground-truth.json`), 'utf-8'));
  const cKey = JSON.parse(fs.readFileSync(path.join(keys, `${cid}.ground-truth.json`), 'utf-8'));
  assert.equal(mainKey.schemaVersion, '1.8', 'a 1.8 key stays 1.8 when blind');
  assert.deepEqual(mainKey.companions, [{ role: 'bill', with: cid }]); assert.deepEqual(cKey.companions, [{ role: 'notice', with: b.id }]);
  assert.equal(cKey.blind.id, cid); assert.equal(r.companions[0].id, cid);
  assert.ok(validate(cKey), JSON.stringify(validate.errors));
  assert.deepEqual(leaksIn({ files: filesUnder(out) }, tokens), [], 'the PDFs and their names');
  // a companion whose band named the scenario would be caught
  const planted = path.join(dir, 'planted.pdf'); fs.copyFileSync(path.join(out, `${cid}.pdf`), planted);
  await finalizePdf(planted, { band: `self-pay-statement / ${SCENARIO} / seed ${seed}`, title: 'claimseed specimen' });
  assert.ok(leaksIn({ files: [planted] }, tokens).some((l) => / text$/.test(l.where)), 'a planted band');
});

test('renderGenerated is not part of the package: render, which checks every caller value, is the only way in', async () => {
  const core = await import('@claimseed/core');
  assert.equal(typeof core.render, 'function'); assert.ok(!('renderGenerated' in core));
  await assert.rejects(import('@claimseed/core/src/render-generated.js'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
  await assert.rejects(core.render({ type: 'msn', scenario: SCENARIO, seed: '../../escaped' }), /invalid type, scenario or seed/);
});
