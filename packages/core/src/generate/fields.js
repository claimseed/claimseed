// fields.js — a document's printed values as the answer key's flat field paths (documents[0].fields).
// Internal keys that are not printed and so never appear in fields.
const INTERNAL_TOP_LEVEL = new Set(['carrier', 'scenario', 'hasDenial']);
export function flattenFields(data, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(data)) {
    if (k.startsWith('_') || (!prefix && INTERNAL_TOP_LEVEL.has(k))) continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === 'object' && x !== null ? flattenFields(x, `${key}[${i}]`, out) : (out[`${key}[${i}]`] = x)));
    else if (v && typeof v === 'object') flattenFields(v, key, out);
    else out[key] = v;
  }
  return out;
}
