// Long fixed text in an answer key: a value longer than verify.js's cap (LIMITS.valueLength) could never be reported
// back, so a field that holds one is kept in parts, `<field>[0]`, `<field>[1]`, ..., each at most FIELD_CAP characters,
// cut at sentence boundaries. The parts joined with single spaces give the text with its whitespace collapsed.
// FIELD_CAP equals LIMITS.valueLength (a test holds them equal; verify.js imports the generators, so no import here).
export const FIELD_CAP = 1000;

// A word ends a sentence when it ends in . ? or ! (a closing quote, bracket or brace may follow) and the next word
// starts like a sentence. Initials and the usual abbreviations ("U.S.", "e.g.") end none.
const CLOSERS = /["”’)\]}]+$/;
const ABBREV = /^(?:(?:[A-Za-z]\.){2,}|e\.g\.|i\.e\.|etc\.|vs\.|No\.|St\.|Dr\.|Mr\.|Mrs\.|Ms\.)$/;
export function sentences(text) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const out = []; let cur = [];
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    const ends = /[.?!]["”’)\]}]*$/.test(w) && !ABBREV.test(w.replace(CLOSERS, ''));
    if (next === undefined || (ends && /^["“‘([{•A-Z0-9]/.test(next))) { out.push(cur.join(' ')); cur = []; }
  });
  return out;
}

// Whole sentences packed in order into parts of at most `cap` characters. A sentence longer than the cap is refused.
export function splitParts(text, cap = FIELD_CAP) {
  const parts = [];
  for (const s of sentences(text)) {
    if (s.length > cap) throw Object.assign(new Error(`sentence over the cap: ${s.length}`), { code: 'FIELD_CAP' });
    const last = parts.length - 1;
    if (last >= 0 && parts[last].length + 1 + s.length <= cap) parts[last] += ` ${s}`;
    else parts.push(s);
  }
  return parts;
}

// The fields of one long fixed text: `<name>[i]` for each part, or `<name>: null` when the document leaves it out.
export function partFields(name, text) {
  if (text === null || text === undefined) return { [name]: null };
  return Object.fromEntries(splitParts(text).map((p, i) => [`${name}[${i}]`, p]));
}

// The fields of a list printed as separate elements (labels, bullets): `<name>[i]` for each.
export const listFields = (name, items) => Object.fromEntries(items.map((v, i) => [`${name}[${i}]`, v]));
