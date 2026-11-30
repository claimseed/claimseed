// The companion plumbing on a real notice type (commercial-denial post-service, always with its commercial EOB): a
// batch counts and writes the companion as a part of its own, with its manifest line and a pairs.jsonl line linking
// the two; blind, both are named by their ids and the companion gives away nothing of the notice's scenario; a
// degraded copy of the notice comes with a copy of its companion, linked; the command line prints the companion; a set
// expands parts after counting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { planBatch, renderBatch, readManifest, MAX_BATCH } from '../src/batch.js';
import { renderDegraded } from '../src/degrade.js';
import { readMarkers } from './markers-read.js';
import { BAND_TEXT } from '../src/render.js';
import { loadSet, planWithCounts } from '../src/set.js';
import { launchBrowser } from '../src/browser.js';
import { leaksIn, tokensOf } from './leak-check.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '../src/cli.js');
const T = 'commercial-denial';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('a batch counts a companion as a document against the limit and plans it right after its notice', () => {
  const jobs = planBatch({ types: [T], scenarios: ['post-clean', 'pre-clean'], seeds: 2 });
  assert.deepEqual(jobs.map((j) => `${j.scenario}/${j.seed}${j.companion ? `.${j.companion}` : ''}`), ['post-clean/batch-1', 'post-clean/batch-1.eob', 'post-clean/batch-2', 'post-clean/batch-2.eob', 'pre-clean/batch-1', 'pre-clean/batch-2']);
  // eleven scenarios, four with a companion: 15 documents a seed
  const perSeed = 15; const over = Math.floor(MAX_BATCH / perSeed) + 1;
  assert.throws(() => planBatch({ types: [T], seeds: over }), new RegExp(`${over * perSeed} documents is over the limit`));
  assert.equal(planBatch({ types: [T], seeds: over - 1 }).length, (over - 1) * perSeed);
  assert.ok((over * 11) < MAX_BATCH, 'the jobs alone would pass: the parts are what is counted');
});

test('a batch writes the notice and its companion, each with its manifest line, and pairs.jsonl links them (plain and blind)', async () => {
  const browser = await launchBrowser();
  try {
    const out = tmp('cs-cp-'); fs.rmSync(out, { recursive: true });
    await renderBatch({ types: [T], scenarios: ['post-clean', 'pre-clean'], seeds: 1, outDir: out, browser });
    const m = readManifest(path.join(out, 'manifest.jsonl'));
    assert.deepEqual(m.map((l) => [l.type, l.scenario, l.role ?? null, l.pairOf ?? null]), [[T, 'post-clean', null, null], ['commercial-eob', 'post-clean', 'eob', `${T}_post-clean_batch-1`], [T, 'pre-clean', null, null]]);
    assert.equal(m[1].pdf, `${T}_post-clean_batch-1.eob.pdf`);
    assert.equal(fs.readFileSync(path.join(out, 'pairs.jsonl'), 'utf-8'), `${JSON.stringify({ notice: `${T}_post-clean_batch-1`, eob: `${T}_post-clean_batch-1.eob` })}\n`);
    const nk = JSON.parse(fs.readFileSync(path.join(out, m[0].groundTruth), 'utf-8')); const ck = JSON.parse(fs.readFileSync(path.join(out, m[1].groundTruth), 'utf-8'));
    assert.deepEqual(nk.companions, [{ role: 'eob', with: `${T}_post-clean_batch-1.eob` }]); assert.deepEqual(ck.companions, [{ role: 'notice', with: `${T}_post-clean_batch-1` }]);
    for (const l of m) assert.ok(fs.statSync(path.join(out, l.pdf)).size > 1000, l.pdf);

    const bout = tmp('cs-cpb-'); const keys = tmp('cs-cpk-'); fs.rmSync(bout, { recursive: true }); fs.rmSync(keys, { recursive: true });
    await renderBatch({ types: [T], scenarios: ['post-extension-mismatch'], seeds: 1, outDir: bout, keysDir: keys, blind: { salt: 'ab'.repeat(16) }, browser });
    const bm = readManifest(path.join(keys, 'manifest.jsonl')).sort((a, b) => (a.role ? 1 : 0) - (b.role ? 1 : 0));   // written in an order drawn from the salt
    assert.equal(bm.length, 2); assert.equal(bm[1].role, 'eob'); assert.equal(bm[1].pairOf, bm[0].id); assert.match(bm[1].id, /^doc-[0-9a-f]{16}$/); assert.notEqual(bm[1].id, bm[0].id);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(bout, 'pairs.jsonl'), 'utf-8')), { notice: bm[0].id, eob: bm[1].id });
    assert.deepEqual(fs.readdirSync(bout).sort(), [`${bm[0].id}.pdf`, `${bm[1].id}.pdf`, 'pairs.jsonl'].sort(), 'no key or scenario name beside the PDFs');
    const notice = JSON.parse(fs.readFileSync(path.join(keys, `${bm[0].id}.ground-truth.json`), 'utf-8'));
    const tokens = tokensOf(notice); assert.ok(tokens.includes('post-extension-mismatch'));
    assert.deepEqual(leaksIn({ files: [path.join(bout, `${bm[0].id}.pdf`), path.join(bout, `${bm[1].id}.pdf`)] }, tokens), [], 'neither PDF names the scenario, a kind or an id of the key');
  } finally { await browser.close(); }
});

test('a degraded copy of a notice comes with a copy of its companion, the same preset, the copies linked (library, batch, plain and blind)', async () => {
  const browser = await launchBrowser();
  const key = (f) => JSON.parse(fs.readFileSync(f, 'utf-8'));
  const linked = (n, c, nName, cName, preset, at) => {
    assert.deepEqual(n.companions, [{ role: 'eob', with: cName }], `${at}: the notice names the companion's copy`);
    assert.deepEqual(c.companions, [{ role: 'notice', with: nName }], `${at}: the companion names the notice's copy`);
    for (const k of [n, c]) assert.equal(k.documents[0].degradation, preset, at);
    assert.equal(n.documents[0].type, T, at); assert.equal(c.documents[0].type, 'commercial-eob', at);
  };
  try {
    const a = tmp('cs-cpd-');
    const r = await renderDegraded({ type: T, scenario: 'post-clean', seed: 'd1', preset: 'scan', outDir: a, browser });
    const stem = path.join(a, `${T}_post-clean_d1`);
    for (const f of ['_scan.pdf', '_scan.ground-truth.json', '_scan_p1.jpg', '.eob_scan.pdf', '.eob_scan.ground-truth.json', '.eob_scan_p1.jpg']) assert.ok(fs.existsSync(stem + f), f);
    linked(key(`${stem}_scan.ground-truth.json`), key(`${stem}.eob_scan.ground-truth.json`), `${T}_post-clean_d1_scan`, `${T}_post-clean_d1.eob_scan`, 'scan', 'library');
    assert.equal(r.companions.length, 1); assert.equal(r.companions[0].pdf, `${stem}.eob_scan.pdf`); assert.ok(r.companions[0].images.length >= 1);
    assert.equal(readMarkers(r.companions[0].images[0].mimeType, r.companions[0].images[0].data.toString('base64')).description, BAND_TEXT);
    // a notice with no companion is copied alone
    const pre = await renderDegraded({ type: T, scenario: 'pre-clean', seed: 'd2', preset: 'fax', browser });
    assert.equal(pre.companions, undefined); assert.deepEqual(pre.groundTruth.companions, []);

    const out = tmp('cs-cpdb-'); fs.rmSync(out, { recursive: true });
    await renderBatch({ types: [T], scenarios: ['post-clean'], seeds: 1, degrade: 'fax', outDir: out, browser });
    const m = readManifest(path.join(out, 'manifest.jsonl'));
    assert.deepEqual(m.map((l) => [l.pdf, l.degradation, l.role ?? null, l.pairOf ?? null]), [[`${T}_post-clean_batch-1_fax.pdf`, 'fax', null, null], [`${T}_post-clean_batch-1.eob_fax.pdf`, 'fax', 'eob', `${T}_post-clean_batch-1_fax`]]);
    assert.equal(fs.readFileSync(path.join(out, 'pairs.jsonl'), 'utf-8'), `${JSON.stringify({ notice: `${T}_post-clean_batch-1_fax`, eob: `${T}_post-clean_batch-1.eob_fax` })}\n`);
    linked(key(path.join(out, m[0].groundTruth)), key(path.join(out, m[1].groundTruth)), `${T}_post-clean_batch-1_fax`, `${T}_post-clean_batch-1.eob_fax`, 'fax', 'batch');

    const bout = tmp('cs-cpdbb-'); const keys = tmp('cs-cpdbk-'); fs.rmSync(bout, { recursive: true }); fs.rmSync(keys, { recursive: true });
    const salt = 'cd'.repeat(16);
    await renderBatch({ types: [T], scenarios: ['post-clean'], seeds: 1, degrade: 'photo', outDir: bout, keysDir: keys, blind: { salt }, browser });
    const bm = readManifest(path.join(keys, 'manifest.jsonl')).sort((x, y) => (x.role ? 1 : 0) - (y.role ? 1 : 0));
    assert.equal(bm.length, 2); assert.equal(bm[1].pairOf, bm[0].id);
    linked(key(path.join(keys, `${bm[0].id}.ground-truth.json`)), key(path.join(keys, `${bm[1].id}.ground-truth.json`)), bm[0].id, bm[1].id, 'photo', 'blind batch');
    // each copy has its own id, not the clean document's
    const clean = tmp('cs-cpdbc-'); const ck = tmp('cs-cpdbck-'); fs.rmSync(clean, { recursive: true }); fs.rmSync(ck, { recursive: true });
    await renderBatch({ types: [T], scenarios: ['post-clean'], seeds: 1, outDir: clean, keysDir: ck, blind: { salt }, browser });
    const cm = readManifest(path.join(ck, 'manifest.jsonl'));
    for (const l of bm) assert.ok(!cm.some((x) => x.id === l.id), 'a copy is not named as its clean document');
    assert.ok(!fs.readdirSync(bout).some((f) => /commercial|post-clean|batch-1|eob/.test(f)), 'blind file names carry no type, scenario, seed or role');
  } finally { await browser.close(); }
});

test('the command line prints the companion it wrote, and generate prints it in its JSON', () => {
  const out = tmp('cs-cpc-');
  const r = spawnSync(process.execPath, [CLI, 'render', T, 'post-clean', '--seed', 'cli1', '--out', out], { encoding: 'utf-8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n').filter((l) => l.startsWith('wrote '));
  assert.equal(lines.length, 2); assert.match(lines[1], new RegExp(`${T}_post-clean_cli1\\.eob\\.pdf \\(\\d+ bytes\\) and ground truth`));
  const g = spawnSync(process.execPath, [CLI, 'generate', T, 'post-clean', '--seed', 'cli1'], { encoding: 'utf-8', maxBuffer: 64 * 2 ** 20 });
  assert.equal(g.status, 0, g.stderr);
  const j = JSON.parse(g.stdout); assert.equal(j.companions.length, 1); assert.equal(j.companions[0].role, 'eob'); assert.equal(j.companions[0].type, 'commercial-eob');
  const d = spawnSync(process.execPath, [CLI, 'render', T, 'post-clean', '--seed', 'cli2', '--out', out, '--degrade', 'fax'], { encoding: 'utf-8' });
  assert.equal(d.status, 0, d.stderr);
  const dl = d.stdout.split('\n').filter((l) => l.startsWith('wrote '));
  assert.equal(dl.length, 2); assert.match(dl[1], new RegExp(`${T}_post-clean_cli2\\.eob_fax\\.pdf \\(\\d+ bytes\\), its ground truth and \\d+ page image`));
});

test('a set expands a notice\'s companion parts after counting', () => {
  const std = loadSet('standard');
  const { statements: _s, floors: _f, ...rest } = std;
  const spec = { ...rest, types: [{ type: T, seeds: 2 }], remittance: false };
  const { jobs, counts } = planWithCounts(spec);
  assert.equal(counts, null);
  assert.equal(jobs.length, 11 * 2 + 4 * 2);
  for (const j of jobs.filter((x) => x.companion)) assert.ok(jobs.indexOf(j) > 0 && jobs[jobs.indexOf(j) - 1].scenario === j.scenario && !jobs[jobs.indexOf(j) - 1].companion);
});
