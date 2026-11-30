// The five notice types through the MCP tools, as an agent would use them: listed and described (no claim count, the
// expected findings each scenario's key holds); generate_data with the companion; render_document saving the companion
// beside its notice, the two keys naming each other's files, or embedding it without a workspace; degrade_document
// copying the companion with the same preset; render_blind giving the companion its own id, its key kept for
// get_answer_key; verify_document scoring a companion by its role; a notice without a companion returning none.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { fileURLToPath } from 'url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { generateData, findChrome, listScenarios, BAND_TEXT, COMPANION_TEXT } from '@claimseed/core';
import { readMarkers } from '../../core/test/markers-read.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(here, '../src/cli.js');
const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const NOTICES = { 'commercial-denial': 11, 'ma-denial': 11, abn: 12, gfe: 12, 'part-d-eob': 12 };

async function connect(env = {}) {
  const workspace = env.CLAIMSEED_WORKSPACE ?? tmp('claimseed-mcp-nws-');
  const transport = new StdioClientTransport({ command: process.execPath, args: [CLI], env: { ...process.env, CLAIMSEED_WORKSPACE: workspace, ...env }, stderr: 'pipe' });
  const client = new Client({ name: 'claimseed-test', version: '0.0.0' });
  await client.connect(transport); await client.listTools();
  return { client, workspace, close: () => client.close() };
}
const call = (c, name, args = {}) => c.callTool({ name, arguments: args });
const key = (f) => JSON.parse(fs.readFileSync(f, 'utf-8'));
// a line of the result's text: the clean side's sentence with its placeholders as wildcards
const lineLike = (tpl) => new RegExp(tpl.split(/\{[a-z]+\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+'));

let s; let inline;
before(async () => { s = await connect(); inline = await connect({ CLAIMSEED_WORKSPACE: '' }); });
after(async () => { await s.close(); await inline.close(); });

test('the notice types are listed and described: no claim count, and each scenario\'s expected findings and decoys from its key', async () => {
  const types = (await call(s.client, 'list_document_types')).structuredContent.types;
  for (const [t, n] of Object.entries(NOTICES)) {
    const e = types.find((x) => x.type === t); assert.ok(e && e.title && e.description && e.orientation, t); assert.equal(e.scenarios.length, n, t);
    const d = (await call(s.client, 'describe_document_type', { type: t })).structuredContent;
    assert.deepEqual(d.layoutVariants, [], t);
    for (const x of d.scenarios) {
      const k = generateData({ type: t, scenario: x.scenario, seed: 'describe' }).groundTruth;
      assert.equal(x.claimCount, null, `${t} ${x.scenario}`); assert.equal(x.status, 'published', `${t} ${x.scenario}`);
      assert.deepEqual(x.injectedErrors.map((y) => y.kind).sort(), [...new Set(k.errors.map((y) => y.kind))].sort(), `${t} ${x.scenario}`);
      assert.deepEqual(x.decoys.map((y) => y.kind).sort(), [...new Set(k.decoys.map((y) => y.kind))].sort(), `${t} ${x.scenario}`);
    }
  }
  assert.equal(listScenarios('gfe').length, NOTICES.gfe);
});

test('generate_data returns the notice and its companion as the library does', async () => {
  const r = await call(s.client, 'generate_data', { type: 'abn', scenario: 'baseline-clean', seed: 'mcp-n1' });
  assert.ok(!r.isError, r.content?.[0]?.text);
  assert.deepEqual(r.structuredContent, JSON.parse(JSON.stringify(generateData({ type: 'abn', scenario: 'baseline-clean', seed: 'mcp-n1' }))));
  assert.equal(r.structuredContent.companions.length, 1); assert.equal(r.structuredContent.companions[0].type, 'msn');
});

test('render_document saves the companion beside its notice, the keys naming each other\'s files; without a workspace it is embedded', { skip, timeout: 300000 }, async () => {
  const r = await call(s.client, 'render_document', { type: 'commercial-denial', scenario: 'post-clean', seed: 'mcp-n2', preview: 'none' });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const out = r.structuredContent; const c = out.companions[0];
  assert.deepEqual([c.role, c.type, c.embedded], ['eob', 'commercial-eob', false]);
  assert.equal(path.basename(c.pdf), path.basename(out.pdf).replace(/\.pdf$/, '.eob.pdf')); assert.ok(fs.existsSync(c.pdf) && fs.existsSync(c.groundTruthFile));
  const nk = key(out.groundTruthFile); const ck = key(c.groundTruthFile);
  assert.deepEqual(nk.companions, [{ role: 'eob', with: path.basename(c.pdf, '.pdf') }]); assert.deepEqual(ck.companions, [{ role: 'notice', with: path.basename(out.pdf, '.pdf') }]);
  assert.deepEqual(out.groundTruth.companions, nk.companions); assert.deepEqual(c.groundTruth, ck);
  assert.match(r.content[0].text, lineLike(COMPANION_TEXT.mcp.saved));
  assert.equal(r.content.filter((x) => x.type === 'resource_link').length, 4, 'the notice\'s PDF and key, the companion\'s PDF and key');

  const i = await call(inline.client, 'render_document', { type: 'abn', scenario: 'baseline-clean', seed: 'mcp-n3', preview: 'first' });
  assert.ok(!i.isError, i.content?.[0]?.text);
  const io = i.structuredContent; const ic = io.companions[0];
  assert.deepEqual([ic.role, ic.type, ic.embedded, ic.pdf, ic.groundTruthFile], ['msn', 'msn', true, null, null]);
  assert.deepEqual(io.groundTruth.companions, [{ role: 'msn', with: null }]); assert.deepEqual(ic.groundTruth.companions, [{ role: 'notice', with: null }]);
  const blobs = i.content.filter((x) => x.type === 'resource' && x.resource.mimeType === 'application/pdf');
  assert.equal(blobs.length, 1); assert.match(blobs[0].resource.uri, /\.msn\.pdf$/);
  assert.match(i.content[0].text, lineLike(COMPANION_TEXT.mcp.embedded));
  for (const img of i.content.filter((x) => x.type === 'image')) assert.equal(readMarkers(img.mimeType, img.data).description, BAND_TEXT);
});

test('without a workspace a companion\'s PDF counts toward the limit for one result: embedded when it fits, else left out and said so', { skip, timeout: 300000 }, async () => {
  const size = (r) => r.content.reduce((n, c) => n + (c.type === 'image' ? c.data.length : c.type === 'resource' && c.resource.blob ? c.resource.blob.length : 0), 0);
  const d = await call(inline.client, 'degrade_document', { type: 'abn', scenario: 'baseline-clean', seed: 'mcp-n8', preset: 'scan' });
  assert.ok(!d.isError, d.content?.[0]?.text);
  const c = d.structuredContent.companions[0];
  assert.ok(size(d) <= 800 * 1024, `${size(d)} bytes of images and PDFs in one result`);
  assert.equal(c.embedded, d.content.some((x) => x.type === 'resource' && /\.msn\.pdf$/.test(x.resource.uri)));
  assert.equal(c.embedded, false, 'a degraded MSN copy does not fit beside the pages'); assert.match(d.content[0].text, lineLike(COMPANION_TEXT.mcp.leftOut));
  const b = await call(inline.client, 'render_blind', { type: 'abn', scenario: 'baseline-clean', seed: 'mcp-n9', preset: 'scan', preview: 'none' });
  assert.ok(!b.isError, b.content?.[0]?.text); assert.ok(size(b) <= 800 * 1024, `${size(b)} bytes in one blind result`);
  const bc = b.structuredContent.companions[0];
  assert.equal(bc.embedded, false); assert.match(b.content[0].text, lineLike(COMPANION_TEXT.mcp.blindLeftOut));
  assert.ok(!b.content[0].text.includes('baseline-clean'), 'the blind result names no scenario');
});

test('degrade_document copies the companion with the same preset, the copies\' keys linked', { skip, timeout: 300000 }, async () => {
  const r = await call(s.client, 'degrade_document', { type: 'gfe', scenario: 'decoys-only', seed: 'mcp-n4', preset: 'fax', preview: 'none' });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const out = r.structuredContent; const c = out.companions[0];
  assert.deepEqual([c.role, c.type], ['bill', 'self-pay-statement']);
  const nk = key(out.groundTruthFile); const ck = key(c.groundTruthFile);
  assert.equal(nk.documents[0].degradation, 'fax'); assert.equal(ck.documents[0].degradation, 'fax');
  assert.deepEqual(nk.companions, [{ role: 'bill', with: path.basename(c.pdf, '.pdf') }]); assert.deepEqual(ck.companions, [{ role: 'notice', with: path.basename(out.pdf, '.pdf') }]);
  assert.match(path.basename(c.pdf), /^gfe_decoys-only_mcp-n4_fax_[0-9a-f]{12}\.bill\.pdf$/);
});

test('render_blind gives the companion its own id, its key kept for get_answer_key, and names nothing of the scenario', { skip, timeout: 300000 }, async () => {
  const r = await call(s.client, 'render_blind', { type: 'ma-denial', scenario: 'payment-clean', seed: 'mcp-n5', preview: 'none' });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const out = r.structuredContent; const c = out.companions[0];
  assert.match(c.id, /^doc-[0-9a-f]{16}$/); assert.notEqual(c.id, out.id); assert.equal(c.role, 'eob'); assert.equal(c.type, undefined);
  assert.ok(!JSON.stringify(out).includes('payment-clean') && !r.content[0].text.includes('payment-clean'), 'the result names no scenario');
  assert.match(r.content[0].text, lineLike(COMPANION_TEXT.mcp.blind));
  const nk = (await call(s.client, 'get_answer_key', { id: out.id })).structuredContent.groundTruth;
  const ck = (await call(s.client, 'get_answer_key', { id: c.id })).structuredContent.groundTruth;
  assert.deepEqual(nk.companions, [{ role: 'eob', with: c.id }]); assert.deepEqual(ck.companions, [{ role: 'notice', with: out.id }]);
  assert.equal(ck.documents[0].type, 'hmo-eob');
  // a blind copy: each copy its own id, the copies linked
  const d = await call(s.client, 'render_blind', { type: 'ma-denial', scenario: 'payment-clean', seed: 'mcp-n5', preset: 'scan', preview: 'none' });
  const dc = d.structuredContent.companions[0];
  assert.notEqual(dc.id, c.id); assert.notEqual(d.structuredContent.id, out.id);
  const dk = (await call(s.client, 'get_answer_key', { id: dc.id })).structuredContent.groundTruth;
  assert.deepEqual(dk.companions, [{ role: 'notice', with: d.structuredContent.id }]); assert.equal(dk.documents[0].degradation, 'scan');
});

test('verify_document scores a companion by its role; a notice without a companion returns none', { skip, timeout: 300000 }, async () => {
  const k = generateData({ type: 'abn', scenario: 'baseline-clean', seed: 'mcp-n6' }).companions[0].groundTruth;
  const v = await call(s.client, 'verify_document', { type: 'abn', scenario: 'baseline-clean', seed: 'mcp-n6', document: 'msn', output: { fields: k.documents[0].fields, errors: [] } });
  assert.ok(!v.isError, v.content?.[0]?.text); assert.equal(v.structuredContent.fields.wrong, 0); assert.equal(v.structuredContent.fields.missing, 0);
  const p = await call(s.client, 'render_document', { type: 'part-d-eob', scenario: 'baseline-clean', seed: 'mcp-n7', preview: 'none' });
  assert.ok(!p.isError, p.content?.[0]?.text); assert.equal(p.structuredContent.companions, undefined); assert.deepEqual(p.structuredContent.groundTruth.companions, []);
});
