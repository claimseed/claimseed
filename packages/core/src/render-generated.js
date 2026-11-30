// The rendering half of render (src/index.js), from the generated document onward. Not part of the package's
// entry: render checks every caller value before it calls this, and only render calls it.
import fs from 'fs'; import path from 'path'; import os from 'os'; import crypto from 'crypto';
import { RENDERERS, COMPANION_RENDERERS } from './layouts.js';
import { DATA_DIR, renderStatement } from './render.js';
import { blindRecord, BLIND_SCHEMA_VERSION, blindCompanionId } from './blind.js';
import { NOTICE_ROLE } from './companions.js';
import { COMMERCIAL_TYPE } from './generate/commercial-eob.js';
import { PAIR_STRINGS, STATEMENT_TYPE } from './generate/provider-statement.js';
import { buildRemittance } from './x12/remittance.js';
// the statement's id beside a blind EOB: drawn from the salt, the EOB's id, the variant and its amounts (two statements of
// one EOB never share an id), so it says nothing of the scenario
function blindPairId(salt, eobId, variant, params) {
  const amounts = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join(',');
  return `doc-${crypto.createHmac('sha256', Buffer.from(salt, 'hex')).update(['pair-bill', eobId, variant, amounts].join('\u0000')).digest('hex').slice(0, 16)}`;
}
// The rendering half of render, from the generated document onward: the document, its 835 and statement when asked,
// and each companion a notice renders with (generated.companions: [{ role, type, data, groundTruth }], the companion's
// key already a 1.8 companion key), each with its own renderer, stock and marks, linked to the notice both ways and
// written as <base>.<role> (blind: its own id, its key in keysDir).
export async function renderGenerated({ type, scenario, seed, generated, statement = null, list = [], b = null, ins = null, outDir = null, keysDir = null, browser = null, genSeed = seed }) {
  const fn = RENDERERS[type]; const { data, groundTruth } = generated;
  if (b && outDir) { const { keysApart } = await import('./index.js'); keysApart(outDir, keysDir, 'render'); }
  // a blind commercial EOB keeps answer key 1.7, and a notice 1.8, which allow the blind object
  if (b) { if (type !== COMMERCIAL_TYPE && groundTruth.schemaVersion !== '1.8') groundTruth.schemaVersion = BLIND_SCHEMA_VERSION; groundTruth.blind = blindRecord(b.salt, b.job, b.id); }
  const variant = data._variant || null;   // a layout variant names the file, the band and the title (0.5.0)
  const label = variant ? variant.layout : type;
  // a blind document's band and title name its id only
  const marks = b ? { title: `claimseed specimen - ${b.id}`, band: b.id } : { title: `claimseed specimen - ${label} ${scenario} seed=${seed}`, band: `${label} / ${scenario} / seed ${seed}` };
  const stock = JSON.parse(fs.readFileSync(path.join(DATA_DIR, type, 'stock-content.json'), 'utf-8'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-'));
  let bytes;
  try {
    const pdfPath = await fn(data, stock, work, { ...marks, browser });
    bytes = fs.readFileSync(pdfPath);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  const doc = groundTruth.documents[0];
  doc.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  doc.pages = (await (await import('pdf-lib')).PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
  doc.fields['metadata.pageCount'] = doc.pages;
  let remittance = null;
  if (list.includes('835')) {
    const r = buildRemittance({ type, scenario, seed: genSeed, generated });
    remittance = r.text; groundTruth.documents.push(r.document); groundTruth.errors.forEach((e, i) => { e.x12Ref = r.x12Refs[i]; });
  }
  // a named insurer (commercial EOB) names the files as a layout variant does
  const name = b ? b.id : `${type}_${scenario}_${seed}${variant ? `.${variant.id}` : ''}${ins ? `.${ins}` : ''}`;
  let billOut = null;
  const companions = [];
  for (const c of generated.companions || []) {
    const cId = b ? blindCompanionId(b.salt, b.id, c.role) : null; const cName = b ? cId : `${name}.${c.role}`;
    const cMarks = b ? { title: `claimseed specimen - ${cId}`, band: cId } : { title: `claimseed specimen - ${c.type} ${scenario} seed=${seed}`, band: `${c.type} / ${scenario} / seed ${seed}` };
    const cStock = JSON.parse(fs.readFileSync(path.join(DATA_DIR, c.type, 'stock-content.json'), 'utf-8'));
    const cWork = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-'));
    let cBytes;
    try { cBytes = fs.readFileSync(await COMPANION_RENDERERS[c.type](c.data, cStock, cWork, { ...cMarks, browser })); }
    finally { fs.rmSync(cWork, { recursive: true, force: true }); }
    const k = c.groundTruth; const d = k.documents[0];
    d.sha256 = crypto.createHash('sha256').update(cBytes).digest('hex');
    d.pages = (await (await import('pdf-lib')).PDFDocument.load(cBytes, { updateMetadata: false })).getPageCount();
    d.fields['metadata.pageCount'] = d.pages;
    k.companions = [{ role: NOTICE_ROLE, with: name }];
    if (b) k.blind = blindRecord(b.salt, b.job, cId);
    companions.push({ role: c.role, type: c.type, groundTruth: k, bytes: cBytes, name: cName, ...(b ? { id: cId } : {}) });
  }
  // the notice names each companion it renders with
  if (companions.length) groundTruth.companions = companions.map((c) => ({ role: c.role, with: c.name }));
  if (statement) {
    const st = statement.groundTruth; const stId = b ? blindPairId(b.salt, b.id, st.pair.variant, st.pair.params) : null; const stName = b ? stId : `${name}.bill`;
    const stMarks = b ? { title: `claimseed specimen - ${stId}`, band: stId } : { title: `claimseed specimen - ${STATEMENT_TYPE} ${scenario} seed=${seed}`, band: `${STATEMENT_TYPE} / ${scenario} / seed ${seed}` };
    const billStock = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'itemized-bill', 'stock-content.json'), 'utf-8'));
    const stWork = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-'));
    let stBytes;
    try { stBytes = fs.readFileSync(await renderStatement(statement.data, billStock, PAIR_STRINGS.labels, stWork, { ...stMarks, browser })); }
    finally { fs.rmSync(stWork, { recursive: true, force: true }); }
    st.documents[0].sha256 = crypto.createHash('sha256').update(stBytes).digest('hex');
    st.documents[0].pages = (await (await import('pdf-lib')).PDFDocument.load(stBytes, { updateMetadata: false })).getPageCount();
    st.documents[0].fields['metadata.pageCount'] = st.documents[0].pages;
    st.pair.with = name;
    if (type !== COMMERCIAL_TYPE) groundTruth.schemaVersion = '1.6';   // a commercial EOB's key is 1.7, which allows the pair
    groundTruth.pair = { role: 'eob', with: stName, claim: st.pair.claim, variant: st.pair.variant, params: st.pair.params };
    if (b) st.blind = { ...blindRecord(b.salt, b.job, stId) };
    billOut = { pdf: null, groundTruth: st, bytes: stBytes, ...(b ? { id: stId } : {}), stName };
  }
  let pdf = null; let answerKey = null;
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const base = path.join(outDir, name);
    answerKey = b ? path.join(keysDir, `${b.id}.ground-truth.json`) : base + '.ground-truth.json';
    fs.writeFileSync(base + '.pdf', bytes); fs.writeFileSync(answerKey, JSON.stringify(groundTruth, null, 2));
    if (remittance !== null) fs.writeFileSync(base + '.835', remittance);
    pdf = base + '.pdf';
    if (billOut) {
      billOut.pdf = path.join(outDir, `${billOut.stName}.pdf`);
      billOut.answerKey = b ? path.join(keysDir, `${billOut.stName}.ground-truth.json`) : path.join(outDir, `${billOut.stName}.ground-truth.json`);
      fs.writeFileSync(billOut.pdf, billOut.bytes); fs.writeFileSync(billOut.answerKey, JSON.stringify(billOut.groundTruth, null, 2));
    }
  }
  for (const c of companions) {
    if (!outDir) { c.pdf = null; c.answerKey = null; continue; }
    c.pdf = path.join(outDir, `${c.name}.pdf`);
    c.answerKey = b ? path.join(keysDir, `${c.name}.ground-truth.json`) : path.join(outDir, `${c.name}.ground-truth.json`);
    fs.writeFileSync(c.pdf, c.bytes); fs.writeFileSync(c.answerKey, JSON.stringify(c.groundTruth, null, 2));
  }
  for (const c of companions) delete c.name;
  if (billOut) delete billOut.stName;
  return { pdf, groundTruth, bytes, remittance, ...(b ? { id: b.id, answerKey } : {}), ...(billOut ? { bill: billOut } : {}), ...(companions.length ? { companions } : {}) };
}
