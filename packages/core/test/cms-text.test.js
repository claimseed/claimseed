// CMS text a stock file prints as CMS prints it: every string under a stock file's `cms.<snapshot>` occurs verbatim
// in data/public-sources/<snapshot>.txt, whitespace collapsed and nothing else changed, except that a {placeholder}
// may stand where the snapshot has its blank ($______) or an insert for the sender to fill ({...} or [...], as a
// standardized form marks one). A change of one character is not CMS's text. The form's short labels (under three
// words, `cmsShort.<snapshot>`) are each a whole line of the snapshot or the whole of one of its inserts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(here, '../data'); const PS = path.join(DATA, 'public-sources');
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BLANK = '(?:\\$?_{3,}|\\{[^{}]*\\}|\\[[^[\\]]*\\])';
// the stock string as a pattern over the snapshot: a placeholder matches the snapshot's blank, and the string's own
// words (three at least) place it there
function inSnapshot(snapshot, text) {
  if ((text.replace(/\{[A-Za-z]+\}/g, ' ').match(/[A-Za-z]+/g) || []).length < 3) return false;
  const pattern = squash(text).split(/(\{[A-Za-z]+\})/).map((p, i) => (i % 2 ? BLANK : esc(p))).join('');
  return new RegExp(pattern).test(snapshot);
}
function cmsGroups(key = 'cms') {
  const out = [];
  for (const t of fs.readdirSync(DATA)) {
    const p = path.join(DATA, t, 'stock-content.json'); if (!fs.existsSync(p)) continue;
    const cms = JSON.parse(fs.readFileSync(p, 'utf-8'))[key]; if (!cms) continue;
    for (const [snap, group] of Object.entries(cms)) out.push({ file: `data/${t}/stock-content.json`, snap, group });
  }
  return out;
}
// a short label: a whole line of the snapshot (or a line's whole insert), or the whole of one of its inserts
function shortInSnapshot(raw, text) {
  const pattern = new RegExp(`^${text.split(/(\{[A-Za-z]+\})/).map((p, i) => (i % 2 ? BLANK : esc(p))).join('')}$`);
  const lines = raw.split('\n').map((l) => l.trim());
  const inserts = (squash(raw).match(/\{[^{}]*\}|\[[^[\]]*\]/g) || []).map((x) => x.slice(1, -1).trim());
  return [...lines, ...lines.map((l) => l.replace(/^[{[]|[}\]]$/g, '').trim()), ...inserts].some((l) => pattern.test(l));
}

test('every CMS text in a stock file is in its snapshot, verbatim', () => {
  const groups = cmsGroups();
  assert.ok(groups.length >= 2, 'the MSN stock\'s two snapshots at least');
  for (const { file, snap, group } of groups) {
    const p = path.join(PS, `${snap}.txt`); assert.ok(fs.existsSync(p), `${file}: no snapshot ${snap}`);
    const s = squash(fs.readFileSync(p, 'utf-8'));
    for (const [k, v] of Object.entries(group)) {
      assert.equal(typeof v, 'string', `${file} cms.${snap}.${k}`);
      assert.ok(inSnapshot(s, v), `${file} cms.${snap}.${k} is not the snapshot's text`);
    }
  }
});

test('every short CMS label in a stock file is a whole line or insert of its snapshot', () => {
  const groups = cmsGroups('cmsShort'); assert.ok(groups.length >= 1, 'the IDN stock\'s labels');
  for (const { file, snap, group } of groups) {
    const raw = fs.readFileSync(path.join(PS, `${snap}.txt`), 'utf-8').split('\n').slice(1).join('\n');
    for (const [k, v] of Object.entries(group)) assert.ok(typeof v === 'string' && shortInSnapshot(raw, v), `${file} cmsShort.${snap}.${k} is not the snapshot's line`);
  }
  const raw = fs.readFileSync(path.join(PS, 'cms-10003-ndmcp.txt'), 'utf-8').split('\n').slice(1).join('\n');
  assert.ok(shortInSnapshot(raw, 'Member number:')); assert.ok(shortInSnapshot(raw, 'payment of'), 'the whole of an insert');
  assert.ok(shortInSnapshot(raw, '{planName}:'), 'the plan\'s name for the insert, and the form\'s colon');
  assert.ok(!shortInSnapshot(raw, 'Member number'), 'part of a line'); assert.ok(!shortInSnapshot(raw, 'Member Number:'), 'a changed letter');
  assert.ok(!shortInSnapshot(raw, 'payment'), 'part of an insert'); assert.ok(!shortInSnapshot(raw, '{x} number:'), 'a placeholder where the form prints a word');
});

test('a one-character change, a placeholder where the snapshot prints text, or a placeholder alone is refused', () => {
  const s = squash(fs.readFileSync(path.join(PS, 'cms-msn-messages-2026-07-30.txt'), 'utf-8'));
  assert.ok(inSnapshot(s, 'This approved amount has been applied toward your deductible.'));
  assert.ok(!inSnapshot(s, 'This approved amount has been applied towards your deductible.'), 'a changed word');
  assert.ok(!inSnapshot(s, 'This approved amount has been applied toward your deductible!'), 'a changed mark');
  assert.ok(!inSnapshot(s, 'If the provider knew Medicare would not pay for this item, and didn\'t tell you'), 'a straight apostrophe for CMS\'s curly one');
  assert.ok(inSnapshot(s, '({amount}) of this approved amount has been applied toward your deductible.'), 'the blank filled');
  assert.ok(!inSnapshot(s, 'This approved {amount} has been applied toward your deductible.'), 'a placeholder where CMS prints a word');
  assert.ok(!inSnapshot(s, '{amount}'), 'a placeholder alone');
  assert.ok(!inSnapshot(s, '({amount}) of'), 'a placeholder with too few words of CMS\'s to place it');
  // a form's inserts: a placeholder stands for {…} or […], never for the form's own words
  const idn = squash(fs.readFileSync(path.join(PS, 'cms-10003-ndmcp.txt'), 'utf-8'));
  assert.ok(inSnapshot(idn, 'Why was coverage {term}?'), 'the insert filled');
  assert.ok(inSnapshot(idn, 'If {planName} denies your appeal request, you can ask for a State Fair Hearing.'), 'a bracketed insert filled');
  assert.ok(!inSnapshot(idn, 'Why was {term} denied?'), 'a placeholder where the form prints a word');
  assert.ok(!inSnapshot(idn, 'Why was coverage denied?'), 'the insert\'s text is not the form\'s own text');
});
