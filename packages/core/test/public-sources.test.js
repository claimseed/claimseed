// The public-source snapshots (data/public-sources/): every file is listed in the README, every listed file exists,
// and every snapshot added from 0.9.0 on names its https source and the sha256 of the downloaded original in its first
// line (or says plainly that there was none). The four 0.8.0 snapshots carry no recorded sha256.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/public-sources');
const OLD = ['cms-healthcare-gov-language-resources.txt', 'cms-medicare-gov-talk-to-someone.txt', 'cms-sample-part-b-msn-hhs.txt', 'hhs-1557-appendices-and-sample-policy.txt'];

test('every snapshot is listed in the README, and every listed file exists', () => {
  const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf-8');
  const listed = [...readme.matchAll(/^\| ([a-z0-9.-]+\.txt) \|/gm)].map((m) => m[1]).sort();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort();
  assert.deepEqual(listed, files);
});

test('each snapshot since 0.9.0 names its https source and the original\'s sha256 (or that there was none)', () => {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.txt') && !OLD.includes(x))) {
    const first = fs.readFileSync(path.join(dir, f), 'utf-8').split('\n')[0];
    assert.match(first, /Source: https:\/\//, f);
    assert.ok(/sha256 [0-9a-f]{64}/.test(first) || /sha256 not recorded|no sha256 is recorded/.test(first), `${f}: no sha256 and no statement that there is none`);
  }
});
