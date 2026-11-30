// A blind document and the documents beside it (here an estimate's companion bill) are saved to the workspace together:
// both fit and are written, or the call is refused and neither is; making room deletes only files of earlier results,
// never one of the result being saved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { findChrome } from '@claimseed/core';
import { createClaimseedServer } from '../src/server.js';

const skip = !findChrome() && !process.env.CI && 'no Chrome (set CLAIMSEED_CHROME); never skipped in CI';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-mcp-pair-save-'));
const ARGS = { type: 'gfe', scenario: 'bill-over-estimate', seed: 'pair-save', preview: 'none' };
const outputs = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.pdf')).sort();

async function serve(opts) {
  const s = createClaimseedServer({ timeoutMs: 120000, log: () => {}, ...opts });
  const client = new Client({ name: 'claimseed-test', version: '0.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await s.server.connect(st); await client.connect(ct);
  return { client, close: async () => { await client.close(); await s.close(); } };
}
const blind = (c) => c.callTool({ name: 'render_blind', arguments: ARGS }, undefined, { timeout: 180000 });
const said = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');

let sizes;
before(async () => {
  if (skip) return;
  const dir = tmp(); const s = await serve({ workspace: dir });
  try {
    const r = await blind(s.client); assert.ok(!r.isError, said(r));
    const [comp] = r.structuredContent.companions;
    sizes = { notice: r.structuredContent.bytes, bill: comp.bytes };
    assert.ok(fs.existsSync(r.structuredContent.pdf) && fs.existsSync(comp.pdf));
  } finally { await s.close(); }
});

test('a pair larger than the workspace quota is refused whole: neither file is written', { skip, timeout: 600000 }, async () => {
  // each fits alone, the two together do not
  const dir = tmp(); const s = await serve({ workspace: dir, quotaMB: (Math.max(sizes.notice, sizes.bill) + 4096) / 2 ** 20 });
  try {
    const r = await blind(s.client);
    assert.equal(r.isError, true, 'the pair was accepted');
    assert.match(said(r), /larger than the workspace quota/);
    assert.deepEqual(outputs(dir), [], 'a file of the refused pair was left');
  } finally { await s.close(); }
});

test('a workspace that may hold one file refuses a pair rather than returning a path it deleted', { skip, timeout: 600000 }, async () => {
  const dir = tmp(); const s = await serve({ workspace: dir, maxFiles: 1 });
  try {
    const r = await blind(s.client);
    assert.equal(r.isError, true, 'the pair was accepted');
    assert.deepEqual(outputs(dir), []);
  } finally { await s.close(); }
});

test('making room for a pair deletes the earlier result\'s files, never the pair\'s own', { skip, timeout: 600000 }, async () => {
  // room for one pair, not two
  const dir = tmp(); const s = await serve({ workspace: dir, quotaMB: (sizes.notice + sizes.bill + 4096) / 2 ** 20 });
  try {
    const first = await blind(s.client); assert.ok(!first.isError, said(first));
    const second = await blind(s.client); assert.ok(!second.isError, said(second));
    const r = second.structuredContent; const [comp] = r.companions;
    assert.ok(fs.existsSync(r.pdf), 'the notice of the second pair is missing');
    assert.ok(fs.existsSync(comp.pdf), 'the companion of the second pair is missing');
    assert.ok(!fs.existsSync(first.structuredContent.pdf) && !fs.existsSync(first.structuredContent.companions[0].pdf), 'the first pair was kept');
    assert.deepEqual(outputs(dir), [path.basename(r.pdf), path.basename(comp.pdf)].sort());
  } finally { await s.close(); }
});
