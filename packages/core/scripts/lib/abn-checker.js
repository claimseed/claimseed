// abn-checker.js — a reader of the Advance Beneficiary Notice's printed fields alone (the answer key's `abn.*`
// fields, the PRA statement's parts joined) and, on a professional notice, the MSN's, that applies ten rules of the
// CMS-R-131 instructions and the Medicare Claims Processing Manual, chapter 30 (numbered below), as a careful reviewer
// would. It reads public lists as data: the form's snapshot (data/public-sources/cms-r-131-2026.txt), the notifier
// stock's reason classes, no-estimate phrase and reduction forms (data/abn/stock-content.json) and the service
// catalog's plain-language names. It never reports the identification number, the patient's name, the size of an
// estimate, a second entity, an annotation, a modifier, the font or the look of a mark. The decidability test runs it
// over every scenario: it must find exactly the planted errors, no decoy, and nothing on a clean notice.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const squash = (s) => String(s).replace(/\s+/g, ' ').trim();
const pattern = (t) => new RegExp(`^${String(t).split(/\{[A-Za-z]+\}/).map(esc).join('(.+?)')}$`);
const iso = (mdy) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(mdy || ''); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
const AMOUNT = /^\$\d{1,3}(?:,\d{3})*\.\d{2}$/;
const FIXED = ['text.title', 'text.opening', 'text.tableHeadings', 'text.whatToDoNow', 'text.chooseOne', 'text.otherInsurance', 'text.option1',
  'text.option2', 'text.option3', 'text.closing', 'text.accessibility', 'text.disclosure', 'footer.formNumber', 'footer.ombNumber'];

// The form's printed lines, as a reader sees the CMS file: its text without the source line, the bullet and circle
// glyphs, and a stray mark the PDF's text layer carries; each line trimmed, blank lines dropped.
function formLines(snapshot) {
  return snapshot.split('\n').slice(1).map((l) => l.trim()).filter((l) => l && l !== '•' && l !== '0B').map((l) => l.replace(/^o (?=Option \d:)/, ''));
}
// a printed block is the form's when it is a run of whole lines of it, words and marks unchanged
function isFormRun(lines, v) {
  const want = squash(v);
  for (let i = 0; i < lines.length; i++) {
    if (!want.startsWith(squash(lines[i]))) continue;
    let acc = '';
    for (let j = i; j < lines.length; j++) { acc = squash(`${acc} ${lines[j]}`); if (acc === want) return true; if (!want.startsWith(acc)) break; }
  }
  return false;
}

/** fields: the notice's key fields; text: data/abn/stock-content.json; snapshot: the form's snapshot text; lay: the
 * catalog's plain-language service names; msn: the MSN's key fields on a professional notice, else null.
 * Returns [{ kind, fieldRef }]. */
export function checkAbnNotice(fields, { text, snapshot, lay, msn = null }) {
  const f = (k) => {
    if (fields[`abn.${k}`] !== undefined) return fields[`abn.${k}`];
    const parts = Object.keys(fields).filter((x) => x.startsWith(`abn.${k}[`)).sort((a, b) => Number(a.match(/\[(\d+)\]$/)[1]) - Number(b.match(/\[(\d+)\]$/)[1]));
    return parts.length ? parts.map((x) => fields[x]).join(' ') : null;
  };
  const out = []; const flag = (kind, k) => { if (!out.some((x) => x.kind === kind && x.fieldRef === `abn.${k}`)) out.push({ kind, fieldRef: `abn.${k}` }); };
  const rows = []; for (let i = 0; fields[`abn.items[${i}].item`] !== undefined; i++) rows.push({ i, item: f(`items[${i}].item`), reason: f(`items[${i}].reason`), cost: f(`items[${i}].cost`) });
  const R = text.reasons;
  const inList = (v, xs) => xs.some((x) => squash(x) === squash(v || ''));
  const never = R.neverCovered; const bare = R.bare;
  const named = (item) => lay.some((l) => String(item || '').includes(l));

  // 1. use: voluntary when every reason says Medicare never covers the item; then rules 2 to 9 are off
  const voluntary = rows.length > 0 && rows.every((r) => inList(r.reason, never));
  const selected = f('options.selected') ? String(f('options.selected')).split(', ') : [];
  if (!voluntary) {
    // 2. one option only
    if (selected.length > 1) flag('abn-option-error', 'options.selected');
    for (const r of rows) {
      // 3. a reason that only says the item is medically unnecessary
      if (inList(r.reason, bare)) flag('missing-clinical-rationale', `items[${r.i}].reason`);
      // 4. a row that names no specific item, test or service
      if (!named(r.item)) flag('routine-abn-prohibited', `items[${r.i}]`);
      // 5. an estimate: an amount, or the notifier's statement that none is available
      if (r.cost === null || !(AMOUNT.test(r.cost) || squash(r.cost) === squash(text.noEstimate))) flag('missing-required-section', `items[${r.i}].cost`);
      // 8. a reduction that does not say how often before and after
      if (pattern(text.reductionForms.bare).test(squash(r.item || '')) && !pattern(text.reductionForms.full).test(squash(r.item || ''))) flag('unspecified-reduction', `items[${r.i}].item`);
    }
    // 6. the notifier's name, address and phone
    for (const k of ['name', 'address', 'phone']) if (f(`notifier.${k}`) === null) flag('missing-required-section', `notifier.${k}`);
    // 7. the form's fixed text, as the form prints it
    const lines = formLines(snapshot);
    for (const k of FIXED) { const v = f(k); if (v === null || !isFormRun(lines, v)) flag('altered-standard-form', k); }
  }
  if (msn) {
    // the MSN's lines of the listed items (a line's name is the catalog name the row starts with)
    const lineList = [];
    for (let c = 0; msn[`claims[${c}].lineItems[0].description`] !== undefined; c++) for (let l = 0; msn[`claims[${c}].lineItems[${l}].description`] !== undefined; l++) {
      const p = `claims[${c}].lineItems[${l}]`; const name = String(msn[`${p}.description`]).replace(/ \(\d+ units\)$/, '');
      if (rows.some((r) => String(r.item || '').startsWith(name))) lineList.push({ date: iso(msn[`${p}.dateOfService`]), billed: msn[`${p}.maxYouMayBeBilled`], charged: msn[`${p}.amountProviderCharged`] });
    }
    // 9. the patient held liable for a listed item given before the notice was signed
    const signed = iso(f('signature.date'));
    if (!voluntary && signed && lineList.some((x) => x.date < signed && x.billed > 0 && x.billed === x.charged)) flag('liability-without-valid-notice', 'signature.date');
    // 10. Option 2 (do not bill Medicare) alone, yet the MSN shows a listed item billed
    if (selected.length === 1 && selected[0] === 'Option 2' && lineList.length) flag('abn-option-error', 'options.selected');
  }
  return out;
}
