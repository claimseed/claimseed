// @claimseed/mcp — an MCP server over claimseed's engine. It lists, generates and renders synthetic specimen
// documents. With a workspace folder, rendered files go into that folder and nowhere else (see workspace.js); without
// one, no file is saved and each document comes back in the tool result (page images, and the PDF on request).
// Nothing here reads files a client names, reaches the network, or needs a key. The renderer reports progress with
// console.log, so a host serving this over stdio must send console output to stderr, as cli.js does.
import fs from 'fs'; import path from 'path'; import crypto from 'crypto';
import { fileURLToPath, pathToFileURL } from 'url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { COMMERCIAL_TEXT, COMPANION_TEXT, INSURER_IDS, checkInsurer, generateData, listScenarios, loadScenario, render, launchBrowser, verifyFromSeed, degradeRendered, DEGRADE_PRESETS, ALSO, RENDERERS, SLUG, SEED, VARIANT_STRINGS, checkVariantOption, variantIds, BLIND_ID, BLIND_STRINGS , PAIR_STRINGS, BILL_VARIANTS, alsoList} from '@claimseed/core';
import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { DOCUMENT_TYPES } from './types.js';
import { openWorkspace } from './workspace.js';
import { createGate, withTimeout, createBrowserPool } from './limits.js';
import { previewPages } from './preview.js';
import { VIEW_URI, VIEW_MIME, VIEW_HTML } from './view.js';
const PAIR_TEXT = PAIR_STRINGS.mcp;
const COMPANION_MCP = COMPANION_TEXT.mcp;
// also: one value, or the two as a list (the library refuses a repeated one with its own message)
const Also = (describe) => z.union([z.enum(ALSO), z.array(z.enum(ALSO)).min(1).max(ALSO.length)]).optional().describe(describe);
const Bill = z.enum(BILL_VARIANTS).optional().describe(PAIR_TEXT.bill);

const here = path.dirname(fileURLToPath(import.meta.url));
const RESOURCES = path.resolve(here, '../resources');
const PKG = JSON.parse(fs.readFileSync(path.resolve(here, '../package.json'), 'utf-8'));
export const VERSION = PKG.version;
export const TYPES = Object.keys(RENDERERS).filter((t) => DOCUMENT_TYPES[t] && listScenarios(t).length);

const json = (o) => JSON.stringify(o, null, 2);
const BLIND_TEXT = BLIND_STRINGS.mcp;
const text = (t) => ({ type: 'text', text: t });

// Scenario facts for listings. The error kinds come from the scenario's own ground truth (generated, no browser),
// so the listing cannot drift from what a render's key holds.
function scenarioFacts(type, slug) {
  const s = loadScenario(type, slug);
  const { groundTruth } = generateData({ type, scenario: slug, seed: 'describe' });
  const kinds = [...new Map(groundTruth.errors.map((e) => [e.kind, { kind: e.kind, severity: e.severity, rule: e.rule }])).values()];
  const decoys = [...new Map((groundTruth.decoys || []).map((d) => [d.kind, { kind: d.kind, rule: d.rule }])).values()];
  return { scenario: slug, status: s.status, description: s.description, period: s.period, claimCount: groundTruth.claims ? groundTruth.claims.length : null, injectedErrors: kinds, decoys,
    cleanControl: !kinds.length && !decoys.length, sources: s.sources };
}
function catalog() {
  return Object.fromEntries(TYPES.map((t) => [t, { ...DOCUMENT_TYPES[t], scenarios: listScenarios(t).map((s) => scenarioFacts(t, s)) }]));
}
function mutationCatalog() {
  const ops = {}; const decoyOps = {};
  for (const t of TYPES) for (const s of listScenarios(t)) {
    const sc = loadScenario(t, s);
    const muts = sc.mutations || [];
    const gt = generateData({ type: t, scenario: s, seed: 'describe' }).groundTruth;
    const kinds = gt.errors.map((e) => e.kind);
    // one recorded error per mutation, in order (on the commercial EOB the plan's own denials follow them)
    const aligned = kinds.length === muts.length || (t === 'commercial-eob' && kinds.length >= muts.length);
    muts.forEach((m, i) => {
      const o = (ops[m.op] ||= { op: m.op, errorKinds: new Set(), usedBy: [] });
      if (aligned) o.errorKinds.add(kinds[i]);
      o.usedBy.push(`${t}/${s}`);
    });
    (sc.decoys || []).forEach((d, i) => {
      const o = (decoyOps[d.op] ||= { op: d.op, decoyKinds: new Set(), usedBy: [] });
      if (gt.decoys[i]) o.decoyKinds.add(gt.decoys[i].kind);
      o.usedBy.push(`${t}/${s}`);
    });
  }
  return { note: 'Mutation ops inject errors into a scenario; decoy ops plant correct lines that look wrong. docs://error-taxonomy describes every error and decoy kind and the rule behind it.',
    ops: Object.values(ops).map((o) => ({ ...o, errorKinds: [...o.errorKinds] })),
    decoyOps: Object.values(decoyOps).map((o) => ({ ...o, decoyKinds: [...o.decoyKinds] })) };
}
const resourceText = (f) => fs.readFileSync(path.join(RESOURCES, f), 'utf-8');
const { $schema: _s, $id: _i, title: _t, ...REPORT_SCHEMA } = JSON.parse(resourceText('extractor-output.schema.json'));
REPORT_SCHEMA.description = `the extractor's report (schema://extractor-output). ${REPORT_SCHEMA.description}`;

const INSTRUCTIONS_BASE = `claimseed generates synthetic U.S. medical-billing specimen documents (Medicare Summary Notices, hospital itemized statements, explanations of benefits, or EOBs, from Medicare Advantage plans, self-funded employer health plans and a Part D drug plan, and notices: employer plan denial letters, Medicare Advantage denial notices, Advance Beneficiary Notices, and good faith estimates for self-pay patients) with a ground truth that lists every deliberately injected error; through the also option, a Medicare Advantage or employer plan EOB can come with the provider's statement for one of its claims and an X12 835 remittance file of the same claims, and a Medicare Summary Notice with the 835. Some notice kinds always come with a companion that has its own answer key: post-service \`commercial-denial\` with \`commercial-eob\`, payment \`ma-denial\` with \`hmo-eob\`, doctor or supplier \`abn\` with \`msn\`, and scheduled-care \`gfe\` with \`self-pay-statement\`. \`render_document\`, \`degrade_document\` and \`render_blind\` return it beside the notice, in \`companions\`, and \`verify_document\` scores it with \`document\` set to its role; the notice types take no \`layout_variant\`. Start with list_document_types; describe_document_type shows the scenarios of one type. generate_data returns the data and ground truth without rendering. verify_document scores what an extractor or bill auditor reported about a document against its answer key: fields read, errors found and missed, and false alarms, including decoys (lines that look wrong but follow the rules). degrade_document renders a scanned-looking copy (scan, fax, phone photo or low-res) with the same answer key, to test reading documents that are not clean PDFs. The itemized-bill, ppo-eob and hmo-eob types can also print the same data in other layouts: pass layout_variant, an id from describe_document_type's list or seeded to pick one from the seed. msn has one layout. commercial-eob takes no layout_variant: its insurer option, a or b, picks the insurer and with it the layout (a is portrait with one claim per page, b is landscape with one table of all claims); it is drawn from the seed when omitted, and render_blind always draws it from the document's own seed. The answer key names the variant used. To test a tool that must not see the answers, render with render_blind: it returns the document under an opaque id, without its answer key, scenario or seed. Then fetch each key with get_answer_key and the id; keys live only in the server's memory (the most recent 1,000), so save each one you need.`;
const INSTRUCTIONS_WORKSPACE = `${INSTRUCTIONS_BASE} render_document writes a PDF and its ground-truth JSON into the
server's workspace folder, returns their paths and shows the first page as an image (preview "all" shows every page).
Every value is synthetic and every page carries specimen markers.`;
const INSTRUCTIONS_INLINE = `${INSTRUCTIONS_BASE} This server has no workspace folder and saves no files: render_document returns the
document's pages as images (shown in the conversation by clients that display images or MCP Apps), its ground truth,
and, with include_pdf, the PDF itself. When a document has more pages than fit in one result, render it again with
from_page to see the rest; the same type, scenario and seed always give the same document. Every value is synthetic
and every page carries specimen markers.`;

// `workspace`: the folder rendered files go to, or null for none (no file is saved; documents come back in the
// result). `previewKB`: the most page-image data, as base64, one render_document result carries (with the PDF when
// include_pdf is set); the first requested page is always included, drawn smaller if it alone would not fit.
export function createClaimseedServer({ workspace = null, quotaMB = 500, maxFiles = 2000, concurrency = 2, maxQueue = 4, timeoutMs = 30000, idleMs = 60000, previewKB = 800, log = (m) => process.stderr.write(`claimseed-mcp: ${m}\n`) } = {}) {
  const ws = workspace ? openWorkspace(workspace, { quotaBytes: Math.round(quotaMB * 2 ** 20), maxFiles, log }) : null;
  const gate = createGate({ concurrency, maxQueue });
  const pool = createBrowserPool({ launch: () => launchBrowser(), idleMs });
  const server = new McpServer({ name: 'claimseed', version: VERSION }, { instructions: ws ? INSTRUCTIONS_WORKSPACE : INSTRUCTIONS_INLINE });
  // Blind documents (render_blind): one salt for the server's life, and their answer keys held here, never written beside
  // them and never in the render result; get_answer_key hands one over by id. The oldest go first past MAX_KEYS.
  const blindSalt = crypto.randomBytes(16).toString('hex');
  const MAX_KEYS = 1000; const blindKeys = new Map();
  const keepKey = (id, groundTruth) => { blindKeys.delete(id); blindKeys.set(id, groundTruth); while (blindKeys.size > MAX_KEYS) blindKeys.delete(blindKeys.keys().next().value); };
  // Strict inputs: the SDK drops arguments a tool does not declare, so a misspelt one would be ignored. Every call is
  // checked against the tool's declared arguments first and an undeclared one refused, with a message that names none.
  const validate = server.validateToolInput.bind(server);
  server.validateToolInput = async (tool, args, name) => {
    const declared = tool.inputSchema?.shape ? Object.keys(tool.inputSchema.shape) : [];
    if (args && typeof args === 'object' && Object.keys(args).some((k) => !declared.includes(k))) throw new McpError(ErrorCode.InvalidParams, VARIANT_STRINGS.messages.unknownArgument);
    return validate(tool, args, name);
  };

  const Type = z.enum(TYPES).describe(`document type: ${TYPES.join(', ')}`);
  const Scenario = z.string().regex(SLUG).describe('scenario slug, e.g. baseline-clean (see describe_document_type)');
  const Seed = z.string().regex(SEED).default('claimseed').describe('any short string (letters, digits, . _ -); the same seed always gives the same document');
  const LayoutVariant = z.string().max(64).optional().describe(VARIANT_STRINGS.developer.mcpLayoutVariant);
  // a layout variant is checked against the type's published ids (seeded allowed, all not); the refusal repeats nothing sent
  const needVariant = (type, value) => (value === undefined ? null : checkVariantOption(type, value));
  const needScenario = (type, scenario) => {
    // the refusal names the type and its scenarios, never the scenario sent
    if (!listScenarios(type).includes(scenario)) throw new Error(VARIANT_STRINGS.messages.unknownScenario.replace('{type}', type).replace('{scenarios}', listScenarios(type).join(', ')));
  };
  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool('list_document_types', {
    title: 'List document types',
    description: 'List the document types claimseed can render, each with a short description and its scenario slugs.',
    inputSchema: {},
    outputSchema: { types: z.array(z.object({ type: z.string(), title: z.string(), description: z.string(), orientation: z.string(), scenarios: z.array(z.string()) })) },
    annotations: readOnly,
  }, async () => {
    const types = TYPES.map((t) => ({ type: t, ...DOCUMENT_TYPES[t], scenarios: listScenarios(t) }));
    return { content: [text(json({ types }))], structuredContent: { types } };
  });

  server.registerTool('describe_document_type', {
    title: 'Describe a document type',
    description: "Describe one document type: every scenario with its description, period (none for a notice type, or for commercial-eob, whose dates come from the seed), number of claims (null for a notice type), its expected findings (kind, severity, rule), its decoys (lines that look wrong but follow the rules) and its public sources. The expected findings are the errors it plants and the correct denials a reviewer should surface (kind coverage-denial, severity info), so a scenario can have expected findings and no planted error. It also lists the type's layout variant ids, which layout_variant accepts besides seeded (an empty list for a notice type, for msn, which has one layout, and for commercial-eob, whose layout comes with its insurer). A scenario with neither expected findings nor decoys is a clean control.",
    inputSchema: { type: Type },
    outputSchema: { type: z.string(), title: z.string(), description: z.string(), orientation: z.string(), groundTruthSchema: z.string(), scenarios: z.array(z.record(z.string(), z.unknown())), layoutVariants: z.array(z.string()) },
    annotations: readOnly,
  }, async ({ type }) => {
    const out = { type, ...DOCUMENT_TYPES[type], groundTruthSchema: 'schema://ground-truth', scenarios: listScenarios(type).map((s) => scenarioFacts(type, s)), layoutVariants: variantIds(type) };
    return { content: [text(json(out))], structuredContent: out };
  });

  const Insurer = z.enum(INSURER_IDS).optional().describe(COMMERCIAL_TEXT.insurerOption);
  server.registerTool('generate_data', {
    title: 'Generate document data',
    description: 'Generate the data and ground truth of one document without rendering it (no file is saved). The same type, scenario and seed always give the same result. Every value is synthetic.',
    inputSchema: { type: Type, scenario: Scenario, seed: Seed, layout_variant: LayoutVariant, insurer: Insurer },
    outputSchema: { data: z.record(z.string(), z.unknown()), groundTruth: z.record(z.string(), z.unknown()), companions: z.array(z.object({ role: z.string(), type: z.string(), data: z.record(z.string(), z.unknown()), groundTruth: z.record(z.string(), z.unknown()) })).optional() },
    annotations: readOnly,
  }, async ({ type, scenario, seed, layout_variant: lv, insurer }) => {
    needScenario(type, scenario);
    const ins = checkInsurer({ type, insurer }, 'generate_data');
    const out = generateData({ type, scenario, seed, layoutVariant: needVariant(type, lv), ...(ins ? { overrides: { insurer: ins } } : {}) });
    return { content: [text(json(out))], structuredContent: out };
  });

  // Render one document (or, with a preset, a degraded copy of it) and deliver it: page images, the PDF on request, the
  // files in the workspace when there is one. Shared by render_document and degrade_document.
  async function deliver({ type, scenario, seed, preset = null, preview = ws ? 'first' : 'all', from_page: fromPage = 1, include_pdf: includePdf = false, also = null, bill = null, layout_variant: lv, insurer = null }, extra, { blind = false } = {}) {
    needScenario(type, scenario); const layoutVariant = needVariant(type, lv);
    // over MCP a degraded copy has no provider's statement (degrade_document takes no also; the library and the command
    // line make the statement's copy beside the EOB's)
    if (preset && alsoList(also, 'render').includes('bill')) throw new Error(PAIR_STRINGS.messages.billDegraded.replace('{who}', 'degrade'));
    const out = await gate.run(async () => {
      const browser = await pool.acquire();
      const gen = pool.generation;
      try {
        return await withTimeout((async () => {
          const r = await render({ type, scenario, seed, browser, also, bill, layoutVariant, blind: blind ? { salt: blindSalt } : false, insurer });
          if (preset) {
            // each companion a notice renders with gets its own copy, same preset, settings from its own type
            const copies = [];
            for (const c of r.companions || []) { const cc = await degradeRendered(browser, { type: c.type, scenario, seed, preset, clean: c, pageImages: false }); copies.push({ role: c.role, type: c.type, bytes: cc.bytes, groundTruth: cc.groundTruth, ...(cc.groundTruth.blind ? { id: cc.groundTruth.blind.id } : {}) }); }
            Object.assign(r, await degradeRendered(browser, { type, scenario, seed, preset, clean: r, pageImages: false }));
            if (copies.length) {
              r.companions = copies;
              if (blind) { r.groundTruth.companions = copies.map((c) => ({ role: c.role, with: c.id })); for (const c of copies) c.groundTruth.companions = [{ role: c.groundTruth.companions[0].role, with: r.groundTruth.blind.id }]; }
            }
          }
          // the PDF, when asked for, counts toward the same limit: it goes in only when it fits, and the pictures then
          // take what room is left (none forced in); a PDF over the limit is left out and the result says so
          r.pdfBase64Bytes = 4 * Math.ceil(r.bytes.length / 3);
          r.embedPdf = includePdf && r.pdfBase64Bytes <= previewKB * 1024;
          let budget = previewKB * 1024 - (r.embedPdf ? r.pdfBase64Bytes : 0);
          // without a workspace, each companion's PDF counts toward the same limit: in when it fits, before the pictures
          if (!ws) for (const c of r.companions || []) { c.base64Bytes = 4 * Math.ceil(c.bytes.length / 3); c.embed = c.base64Bytes <= budget; if (c.embed) budget -= c.base64Bytes; }
          // the document stands without its pictures: if they cannot be drawn, the result says so and carries none
          if (preview !== 'none') {
            const label = blind ? r.groundTruth.blind.id : `${r.groundTruth.documents[0].layout} / ${scenario} / seed ${seed}${preset ? ` / ${preset}` : ''}`;
            try { r.preview = await previewPages(browser, r.bytes, { pages: preview, from: fromPage, budget, forceFirst: !r.embedPdf, label }); }
            catch (e) { r.previewError = String(e.message).split('\n')[0].slice(0, 200); log(`page images failed: ${r.previewError}`); }
          }
          return r;
        })(), timeoutMs, () => pool.kill());
      } catch (e) {
        if (/timed out/.test(e.message)) throw new Error(`${e.message}; the browser was restarted`);
        if (pool.generation !== gen) throw new Error('render stopped: the shared browser was restarted after another render timed out; try again');
        throw e;
      } finally { pool.release(); }
    }, extra?.signal);
    if (extra?.signal?.aborted) throw new Error('request cancelled');
    if (blind) return deliverBlind(out, { preset, preview, fromPage, includePdf });
    const vid = out.groundTruth.documents[0].layoutVariant?.id; const stem = `${seed}${vid ? `.${vid}` : ''}${insurer ? `.${insurer}` : ''}`;   // a variant, and a named insurer, name the files
    let saved = null;
    // the provider's statement (also bill) is saved in the same set as the EOB (<base>.bill.pdf and its key), the two
    // keys naming each other's files, or embedded in the result
    let billSaved = null;
    const comps = out.companions || [];
    if (ws) {
      saved = ws.save(`${type}_${scenario}_${stem}${preset ? `_${preset}` : ''}`, (base) => {
        if (out.bill) { out.groundTruth.pair.with = `${base}.bill`; out.bill.groundTruth.pair.with = base; }
        // each companion beside its notice (<base>.<role>.pdf and its key), the keys naming each other's files
        if (comps.length) out.groundTruth.companions = comps.map((c) => ({ role: c.role, with: `${base}.${c.role}` }));
        for (const c of comps) c.groundTruth.companions = [{ role: c.groundTruth.companions[0].role, with: base }];
        const files = [{ ext: 'pdf', bytes: out.bytes }, { ext: 'ground-truth.json', bytes: Buffer.from(JSON.stringify(out.groundTruth, null, 2)) }];
        if (out.remittance) files.push({ ext: '835', bytes: Buffer.from(out.remittance) });   // byte for byte, as its SHA-256 in the answer key
        if (out.bill) files.push({ ext: 'bill.pdf', bytes: out.bill.bytes }, { ext: 'bill.ground-truth.json', bytes: Buffer.from(JSON.stringify(out.bill.groundTruth, null, 2)) });
        for (const c of comps) {
          files.push({ ext: `${c.role}.pdf`, bytes: c.bytes }, { ext: `${c.role}.ground-truth.json`, bytes: Buffer.from(JSON.stringify(c.groundTruth, null, 2)) });
        }
        return files;
      });
      if (saved.evicted) log(`quota: removed ${saved.evicted} older output file(s)`);
      if (out.bill) billSaved = { paths: { pdf: saved.paths['bill.pdf'], 'ground-truth.json': saved.paths['bill.ground-truth.json'] } };
      for (const c of comps) c.saved = { pdf: saved.paths[`${c.role}.pdf`], key: saved.paths[`${c.role}.ground-truth.json`] };
    } else {
      if (out.bill) { out.groundTruth.pair.with = null; out.bill.groundTruth.pair.with = null; }   // no files: the keys name none
      if (comps.length) { out.groundTruth.companions = comps.map((c) => ({ role: c.role, with: null })); for (const c of comps) c.groundTruth.companions = [{ role: c.groundTruth.companions[0].role, with: null }]; }
    }
    const doc = out.groundTruth.documents[0];
    const images = out.preview?.images || [];
    const shown = images.map((i) => i.page);
    const last = shown.length ? shown[shown.length - 1] : (preview === 'none' ? doc.pages : Math.min(fromPage - 1, doc.pages));
    const omitted = Math.max(0, doc.pages - last);
    const result = { type, scenario, seed, degradation: preset, pdf: saved ? saved.paths.pdf : null, groundTruthFile: saved ? saved.paths['ground-truth.json'] : null,
      sha256: crypto.createHash('sha256').update(out.bytes).digest('hex'), pages: doc.pages, bytes: out.bytes.length, pdfEmbedded: !!out.embedPdf, groundTruth: out.groundTruth,
      preview: { pages: shown, omitted: preview === 'none' || out.previewError ? 0 : omitted, next: preview !== 'none' && !out.previewError && omitted ? last + 1 : null },
      // render_document's result always names its 835 (null without one); degrade_document's schema has no such field
      ...(preset ? {} : { remittance: out.remittance ? { file: saved ? saved.paths['835'] : null, sha256: out.groundTruth.documents[1].sha256, embedded: !saved } : null }),
      ...(preset ? {} : { bill: out.bill ? { pdf: billSaved ? billSaved.paths.pdf : null, groundTruthFile: billSaved ? billSaved.paths['ground-truth.json'] : null, sha256: out.bill.groundTruth.documents[0].sha256,
        pages: out.bill.groundTruth.documents[0].pages, bytes: out.bill.bytes.length, embedded: !billSaved, groundTruth: out.bill.groundTruth } : null }),
      ...(comps.length ? { companions: comps.map((c) => ({ role: c.role, type: c.type, pdf: c.saved ? c.saved.pdf : null, groundTruthFile: c.saved ? c.saved.key : null, sha256: c.groundTruth.documents[0].sha256,
        pages: c.groundTruth.documents[0].pages, bytes: c.bytes.length, embedded: !c.saved && !!c.embed, groundTruth: c.groundTruth })) } : {}) };
    const errs = out.groundTruth.errors.map((e) => e.kind);
    const decoys = (out.groundTruth.decoys || []).length;
    const none = decoys === 1 ? "no expected findings but 1 decoy (not a clean control)" : decoys ? "no expected findings but {n} decoys (not a clean control)".replace('{n}', decoys) : "no expected findings";
    const range = (a) => (a.length > 1 ? `pages ${a[0]}-${a[a.length - 1]}` : `page ${a[0]}`);
    const lines = [`Rendered ${preset ? `a ${preset} copy of ` : ''}${doc.layout} / ${scenario} / seed ${seed}: ${doc.pages} page(s), ${out.bytes.length} bytes, ${errs.length ? "expected findings: {kinds}".replace('{kinds}', errs.join(', ')) : none}.`];
    if (out.previewError) lines.push(`Page images could not be drawn (${out.previewError}); the document itself is unaffected.`);
    else if (preview !== 'none') {
      if (shown.length) lines.push(`Shown below as images: ${range(shown)} of ${doc.pages}.${result.preview.next ? ` ${omitted} more: call ${preset ? 'degrade_document' : 'render_document'} again with from_page ${result.preview.next}.` : ''}`);
      else if (fromPage > doc.pages) lines.push(`No page images: the document has ${doc.pages} page(s) and from_page was ${fromPage}.`);
      else lines.push(`No page images: the embedded PDF left no room within this server's limit for one result; call ${preset ? 'degrade_document' : 'render_document'} again without include_pdf to see the pages.`);
    }
    if (saved) lines.push(`PDF: ${result.pdf}`, `Ground truth: ${result.groundTruthFile}`);
    if (out.remittance) lines.push(saved ? `835 remittance: ${result.remittance.file}` : 'The 835 remittance of the same claims is embedded in this result as text.');
    if (out.bill) lines.push(billSaved ? PAIR_TEXT.statementSaved.replace('{pdf}', result.bill.pdf).replace('{key}', result.bill.groundTruthFile) : PAIR_TEXT.statementEmbedded);
    const leftOut = (t, c) => t.replace('{kb}', Math.ceil(c.base64Bytes / 1024)).replace('{limit}', previewKB);
    for (const c of comps) lines.push((c.saved ? COMPANION_MCP.saved.replace('{pdf}', c.saved.pdf).replace('{key}', c.saved.key) : c.embed ? COMPANION_MCP.embedded : leftOut(COMPANION_MCP.leftOut, c)).replace('{role}', c.role).replace('{type}', c.type));
    if (includePdf && !out.embedPdf) lines.push(pdfLeftOut(out));
    if (!saved) lines.push(out.embedPdf ? 'The PDF is embedded in this result. No file was saved.' : `No file was saved${includePdf ? '' : '; set include_pdf to get the PDF in the result'}.`);
    lines.push('Ground truth (expected findings and field values) is in the structured result.');
    const content = [text(lines.join('\n'))];
    for (const i of images) content.push({ type: 'image', mimeType: i.mimeType, data: i.data });
    if (out.embedPdf) content.push({ type: 'resource', resource: { uri: `claimseed://document/${type}/${scenario}/${stem}${preset ? `-${preset}` : ''}.pdf`, mimeType: 'application/pdf', blob: out.bytes.toString('base64') } });
    if (out.remittance && !saved) content.push({ type: 'resource', resource: { uri: `claimseed://document/${type}/${scenario}/${stem}.835`, mimeType: 'application/edi-x12', text: out.remittance } });
    if (saved) content.push(
      { type: 'resource_link', uri: pathToFileURL(result.pdf).href, name: path.basename(result.pdf), mimeType: 'application/pdf', description: 'synthetic specimen PDF' },
      { type: 'resource_link', uri: pathToFileURL(result.groundTruthFile).href, name: path.basename(result.groundTruthFile), mimeType: 'application/json', description: 'ground truth for the PDF' });
    if (out.remittance && saved) content.push({ type: 'resource_link', uri: pathToFileURL(result.remittance.file).href, name: path.basename(result.remittance.file), mimeType: 'application/edi-x12', description: 'synthetic specimen X12 835 remittance' });
    if (out.bill && !billSaved) content.push({ type: 'resource', resource: { uri: `claimseed://document/${type}/${scenario}/${stem}.bill.pdf`, mimeType: 'application/pdf', blob: out.bill.bytes.toString('base64') } });
    if (billSaved) content.push(
      { type: 'resource_link', uri: pathToFileURL(result.bill.pdf).href, name: path.basename(result.bill.pdf), mimeType: 'application/pdf', description: 'synthetic specimen PDF' },
      { type: 'resource_link', uri: pathToFileURL(result.bill.groundTruthFile).href, name: path.basename(result.bill.groundTruthFile), mimeType: 'application/json', description: 'ground truth for the PDF' });
    for (const c of comps) {
      if (!c.saved) { if (c.embed) content.push({ type: 'resource', resource: { uri: `claimseed://document/${type}/${scenario}/${stem}${preset ? `-${preset}` : ''}.${c.role}.pdf`, mimeType: 'application/pdf', blob: c.bytes.toString('base64') } }); }
      else content.push(
        { type: 'resource_link', uri: pathToFileURL(c.saved.pdf).href, name: path.basename(c.saved.pdf), mimeType: 'application/pdf', description: 'synthetic specimen PDF' },
        { type: 'resource_link', uri: pathToFileURL(c.saved.key).href, name: path.basename(c.saved.key), mimeType: 'application/json', description: 'ground truth for the PDF' });
    }
    return { content, structuredContent: result };
  }

  // the note when include_pdf was asked for and the PDF alone is over the limit for one result
  const pdfLeftOut = (out) => `The PDF (${Math.ceil(out.pdfBase64Bytes / 1024)} KB as base64) is larger than this server's limit for one result (${previewKB} KB, CLAIMSEED_MCP_PREVIEW_KB) and was left out; raise the limit or run the server with a workspace.`;

  // A blind document's result names its id and nothing of its type's scenario, its seed or its answer key: the files
  // in the workspace, the embedded PDF and 835, and the page images carry the id only, and the key is kept for
  // get_answer_key.
  function deliverBlind(out, { preset, preview, fromPage, includePdf }) {
    const id = out.groundTruth.blind.id; keepKey(id, out.groundTruth);
    // the provider's statement (also bill) and each companion: its own id, its key kept like the document's, never in
    // the result
    if (out.bill) keepKey(out.bill.id, out.bill.groundTruth);
    const comps = out.companions || [];
    for (const c of comps) keepKey(c.id, c.groundTruth);
    // the document and the ones beside it are saved together: all of them fit and are written, or none is (saving one
    // never deletes another of the same result to make room)
    let saved = null; let billSaved = null;
    if (ws) {
      const files = [{ ext: 'pdf', bytes: out.bytes }];
      if (out.remittance) files.push({ ext: '835', bytes: Buffer.from(out.remittance) });
      const groups = [{ stem: id, files }];
      if (out.bill) groups.push({ stem: out.bill.id, files: [{ ext: 'pdf', bytes: out.bill.bytes }] });
      for (const c of comps) groups.push({ stem: c.id, files: [{ ext: 'pdf', bytes: c.bytes }] });
      const all = ws.saveAll(groups);
      if (all.evicted) log(`quota: removed ${all.evicted} older output file(s)`);
      saved = all.saved[0];
      if (out.bill) billSaved = all.saved[1];
      comps.forEach((c, i) => { c.saved = all.saved[i + 1 + (out.bill ? 1 : 0)]; });
    }
    const doc = out.groundTruth.documents[0];
    const images = out.preview?.images || [];
    const shown = images.map((i) => i.page);
    const last = shown.length ? shown[shown.length - 1] : (preview === 'none' ? doc.pages : Math.min(fromPage - 1, doc.pages));
    const omitted = Math.max(0, doc.pages - last);
    const result = { id, degradation: preset, pdf: saved ? saved.paths.pdf : null, sha256: crypto.createHash('sha256').update(out.bytes).digest('hex'), pages: doc.pages, bytes: out.bytes.length, pdfEmbedded: !!out.embedPdf,
      preview: { pages: shown, omitted: preview === 'none' || out.previewError ? 0 : omitted, next: preview !== 'none' && !out.previewError && omitted ? last + 1 : null },
      remittance: out.remittance ? { file: saved ? saved.paths['835'] : null, sha256: out.groundTruth.documents[1].sha256, embedded: !saved } : null,
      bill: out.bill ? { id: out.bill.id, pdf: billSaved ? billSaved.paths.pdf : null, sha256: out.bill.groundTruth.documents[0].sha256, pages: out.bill.groundTruth.documents[0].pages, bytes: out.bill.bytes.length, embedded: !billSaved } : null,
      ...(comps.length ? { companions: comps.map((c) => ({ role: c.role, id: c.id, pdf: c.saved ? c.saved.paths.pdf : null, sha256: c.groundTruth.documents[0].sha256, pages: c.groundTruth.documents[0].pages, bytes: c.bytes.length, embedded: !c.saved && !!c.embed })) } : {}) };
    const M = BLIND_TEXT;
    const lines = [M.rendered.replace('{id}', id).replace('{pages}', doc.pages).replace('{bytes}', out.bytes.length)];
    if (out.previewError) lines.push(M.noImages);
    else if (preview !== 'none' && shown.length) { lines.push(M.shown.replace('{first}', shown[0]).replace('{last}', shown.at(-1)).replace('{pages}', doc.pages)); if (result.preview.next) lines.push(M.more.replace('{next}', result.preview.next)); }
    if (saved) lines.push(`PDF: ${result.pdf}`);
    if (out.remittance) lines.push(saved ? `835: ${result.remittance.file}` : M.remittanceInline);
    if (out.bill) lines.push(PAIR_TEXT.statementBlind.replace('{id}', out.bill.id).replace('{bytes}', out.bill.bytes.length));
    if (billSaved) lines.push(`PDF: ${billSaved.paths.pdf}`);
    for (const c of comps) {
      lines.push(COMPANION_MCP.blind.replace('{role}', c.role).replace('{id}', c.id).replace('{bytes}', c.bytes.length));
      if (c.saved) lines.push(`PDF: ${c.saved.paths.pdf}`);
      else if (!c.embed) lines.push(COMPANION_MCP.blindLeftOut.replace('{role}', c.role).replace('{id}', c.id).replace('{kb}', Math.ceil(c.base64Bytes / 1024)).replace('{limit}', previewKB));
    }
    if (includePdf && !out.embedPdf) lines.push(pdfLeftOut(out));   // the same line as render_document's: sizes only
    if (!saved) lines.push(out.embedPdf ? M.pdfEmbedded : includePdf ? 'No file was saved.' : M.nothingSaved);
    lines.push(M.keyHint);
    const content = [text(lines.join('\n'))];
    for (const i of images) content.push({ type: 'image', mimeType: i.mimeType, data: i.data });
    if (out.embedPdf) content.push({ type: 'resource', resource: { uri: `claimseed://blind/${id}.pdf`, mimeType: 'application/pdf', blob: out.bytes.toString('base64') } });
    if (out.remittance && !saved) content.push({ type: 'resource', resource: { uri: `claimseed://blind/${id}.835`, mimeType: 'application/edi-x12', text: out.remittance } });
    if (saved) content.push({ type: 'resource_link', uri: pathToFileURL(result.pdf).href, name: path.basename(result.pdf), mimeType: 'application/pdf', description: 'synthetic specimen PDF' });
    if (out.remittance && saved) content.push({ type: 'resource_link', uri: pathToFileURL(result.remittance.file).href, name: path.basename(result.remittance.file), mimeType: 'application/edi-x12', description: 'synthetic specimen X12 835 remittance' });
    if (out.bill && !billSaved) content.push({ type: 'resource', resource: { uri: `claimseed://blind/${out.bill.id}.pdf`, mimeType: 'application/pdf', blob: out.bill.bytes.toString('base64') } });
    if (billSaved) content.push({ type: 'resource_link', uri: pathToFileURL(billSaved.paths.pdf).href, name: path.basename(billSaved.paths.pdf), mimeType: 'application/pdf', description: 'synthetic specimen PDF' });
    for (const c of comps) {
      if (c.saved) content.push({ type: 'resource_link', uri: pathToFileURL(c.saved.paths.pdf).href, name: path.basename(c.saved.paths.pdf), mimeType: 'application/pdf', description: 'synthetic specimen PDF' });
      else if (c.embed) content.push({ type: 'resource', resource: { uri: `claimseed://blind/${c.id}.pdf`, mimeType: 'application/pdf', blob: c.bytes.toString('base64') } });
    }
    return { content, structuredContent: result };
  }

  const Preview = z.enum(['none', 'first', 'all']).default(ws ? 'first' : 'all')
    .describe(`pages returned as images: none, the first (from from_page), or all from from_page on, as many as fit in one result (default ${ws ? 'first' : 'all'})`);
  const PreviewOut = z.object({ pages: z.array(z.number()), omitted: z.number(), next: z.number().nullable() });
  const RemittanceOut = z.object({ file: z.string().nullable(), sha256: z.string(), embedded: z.boolean() }).nullable();
  const BillOut = z.object({ pdf: z.string().nullable(), groundTruthFile: z.string().nullable(), sha256: z.string(), pages: z.number(), bytes: z.number(), embedded: z.boolean(), groundTruth: z.record(z.string(), z.unknown()) }).nullable();
  const BlindBillOut = z.object({ id: z.string(), pdf: z.string().nullable(), sha256: z.string(), pages: z.number(), bytes: z.number(), embedded: z.boolean() }).nullable();
  const CompanionsOut = z.array(z.object({ role: z.string(), type: z.string(), pdf: z.string().nullable(), groundTruthFile: z.string().nullable(), sha256: z.string(), pages: z.number(), bytes: z.number(), embedded: z.boolean(), groundTruth: z.record(z.string(), z.unknown()) })).optional();
  const BlindCompanionsOut = z.array(z.object({ role: z.string(), id: z.string(), pdf: z.string().nullable(), sha256: z.string(), pages: z.number(), bytes: z.number(), embedded: z.boolean() })).optional();
  server.registerTool('render_document', {
    title: 'Render a document to PDF',
    description: ws
      ? 'Render one document to PDF in the workspace folder, with its ground-truth JSON beside it, and return both paths, the PDF\'s SHA-256 and page count, the ground truth, and page images (the first page by default). The server names the files itself. When the workspace quota is reached it deletes its own oldest outputs from the current run (never any other file, nor outputs of earlier runs). Every page carries specimen markers.'
      : 'Render one document and return it in the result: its pages as images (as many as fit; from_page shows the rest), the ground truth, the PDF\'s SHA-256 and page count, and the PDF itself when include_pdf is set and it fits within the size limit. No file is saved. Every page carries specimen markers.',
    inputSchema: {
      type: Type, scenario: Scenario, seed: Seed, preview: Preview,
      from_page: z.number().int().min(1).max(999).default(1).describe('first page to return as an image (default 1)'),
      include_pdf: z.boolean().default(false).describe('also return the PDF itself, embedded in the result; it counts toward the same size limit as the page images and is left out, with a note, when it alone is over it'),
      also: Also(PAIR_TEXT.alsoRender), bill: Bill,
      layout_variant: LayoutVariant, insurer: Insurer,
    },
    outputSchema: { type: z.string(), scenario: z.string(), seed: z.string(), degradation: z.string().nullable(), pdf: z.string().nullable(), groundTruthFile: z.string().nullable(), sha256: z.string(), pages: z.number(), bytes: z.number(), pdfEmbedded: z.boolean(), groundTruth: z.record(z.string(), z.unknown()), preview: PreviewOut, remittance: RemittanceOut, bill: BillOut.optional(), companions: CompanionsOut },
    annotations: ws ? { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } : { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: VIEW_URI }, 'ui/resourceUri': VIEW_URI },
  }, (args, extra) => deliver(args, extra));

  server.registerTool('degrade_document', {
    title: 'Render a scanned-looking copy of a document',
    description: (ws
      ? 'Render a degraded copy of one document into the workspace folder: '
      : 'Render a degraded copy of one document and return it: ')
      + 'a flatbed scan, a fax, a phone photo or a low-resolution copy (preset), as an image-only PDF with the specimen band and watermark drawn on top of the degraded pages. '
      + 'The settings come from the seed and are recorded in the ground truth (degradation, degradationParams); the fields are those of the clean document. '
      + (ws ? 'Returns the paths, the ground truth and page images (the first page by default). The server names the files itself.' : 'Returns page images (as many as fit), the ground truth, and the PDF itself when include_pdf is set and it fits. No file is saved.'),
    inputSchema: {
      type: Type, scenario: Scenario, seed: Seed,
      preset: z.enum(DEGRADE_PRESETS).describe('scan (flatbed scan), fax (black and white, standard or fine), photo (phone photo of the page on a table) or low-res'),
      preview: Preview,
      from_page: z.number().int().min(1).max(999).default(1).describe('first page to return as an image (default 1)'),
      include_pdf: z.boolean().default(false).describe('also return the degraded PDF itself; it counts toward the same size limit as the page images and is left out, with a note, when it alone is over it'),
      layout_variant: LayoutVariant, insurer: Insurer,
    },
    outputSchema: { type: z.string(), scenario: z.string(), seed: z.string(), degradation: z.string().nullable(), pdf: z.string().nullable(), groundTruthFile: z.string().nullable(), sha256: z.string(), pages: z.number(), bytes: z.number(), pdfEmbedded: z.boolean(), groundTruth: z.record(z.string(), z.unknown()), preview: PreviewOut, companions: CompanionsOut },
    annotations: ws ? { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } : { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: VIEW_URI }, 'ui/resourceUri': VIEW_URI },
  }, (args, extra) => deliver(args, extra));

  server.registerTool('render_blind', {
    title: BLIND_TEXT.tool.title,
    description: ws ? BLIND_TEXT.tool.descriptionWorkspace : BLIND_TEXT.tool.descriptionInline,
    inputSchema: {
      type: Type, scenario: Scenario, seed: Seed,
      preset: z.enum(DEGRADE_PRESETS).optional().describe(BLIND_TEXT.tool.preset),
      preview: Preview,
      from_page: z.number().int().min(1).max(999).default(1).describe('first page to return as an image (default 1)'),
      include_pdf: z.boolean().default(false).describe('also return the PDF itself, embedded in the result; it counts toward the same size limit as the page images and is left out, with a note, when it alone is over it'),
      also: Also(PAIR_TEXT.alsoBlind), bill: Bill,
      layout_variant: LayoutVariant,
    },
    outputSchema: { id: z.string(), degradation: z.string().nullable(), pdf: z.string().nullable(), sha256: z.string(), pages: z.number(), bytes: z.number(), pdfEmbedded: z.boolean(), preview: PreviewOut, remittance: RemittanceOut, bill: BlindBillOut, companions: BlindCompanionsOut },
    annotations: ws ? { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } : { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, (args, extra) => deliver(args, extra, { blind: true }));

  server.registerTool('get_answer_key', {
    title: BLIND_TEXT.keyTool.title,
    description: BLIND_TEXT.keyTool.description,
    inputSchema: { id: z.string().regex(BLIND_ID).describe(BLIND_TEXT.keyTool.id) },
    outputSchema: { id: z.string(), groundTruth: z.record(z.string(), z.unknown()) },
    annotations: readOnly,
  }, async ({ id }) => {
    if (!blindKeys.has(id)) throw new Error(BLIND_TEXT.messages.noKey);
    const out = { id, groundTruth: blindKeys.get(id) };
    return { content: [text(json(out))], structuredContent: out };
  });

  const EXCLUDING_INFO = '; without info entries {found}/{expected} found';
  server.registerTool('verify_document', {
    title: 'Score an extractor against a document',
    description: 'Score what an extractor or bill auditor reported about one document against its answer key, rebuilt from the type, scenario and seed with this version of claimseed. The report uses the answer key\'s vocabulary (schema://extractor-output): `fields` maps field paths of documents[0].fields to the values read; `errors` lists flagged errors as { kind, fieldRef or lineRef }. Returns field accuracy with the paths read wrong or missed, error recall and precision, false alarms, which decoys were flagged, and excludingInfo: error figures without severity info entries, for billing and notice errors alone. The result names only answer-key paths, kinds and decoy ids, never the text sent. Nothing is rendered or written.',
    inputSchema: {
      type: Type, scenario: Scenario, seed: Seed,
      // the report reaches the shared check exactly as the client sent it: an object schema would copy it and silently
      // drop an own "__proto__" key, which the check must see and refuse as the command line does (without echoing it).
      // Clients are shown the extractor-output schema.
      output: z.unknown().meta(REPORT_SCHEMA),
      layout_variant: LayoutVariant,
      document: z.enum(['eob', 'bill', 'notice', 'msn']).optional().describe(PAIR_TEXT.verifyDocument), bill: z.enum(BILL_VARIANTS).optional().describe(PAIR_TEXT.verifyBill),
      insurer: Insurer,
    },
    outputSchema: { answerKey: z.object({ scenario: z.string(), seed: z.string(), schemaVersion: z.string() }), fields: z.record(z.string(), z.unknown()).nullable(), errors: z.record(z.string(), z.unknown()).nullable() },
    annotations: readOnly,
  }, async ({ type, scenario, seed, output, layout_variant: lv, document, bill = 'clean', insurer }) => {
    needScenario(type, scenario);
    const r = verifyFromSeed({ type, scenario, seed, output, layoutVariant: needVariant(type, lv), document, bill, insurer: checkInsurer({ type, insurer }, 'verify_document') });
    const f = r.fields ? `fields ${r.fields.correct}/${r.fields.expected} correct (${r.fields.wrong} wrong, ${r.fields.missing} missing)` : 'fields not scored';
    const e = r.errors ? `errors ${r.errors.found}/${r.errors.expected} found, ${r.errors.falseAlarms} false alarm(s)${r.errors.decoysFlagged.length ? ` incl. ${r.errors.decoysFlagged.length} decoy(s)` : ''}${EXCLUDING_INFO.replace('{found}', String(r.errors.excludingInfo.found)).replace('{expected}', String(r.errors.excludingInfo.expected))}` : 'errors not scored';
    return { content: [text(`${type} / ${scenario} / seed ${seed}: ${f}; ${e}.\n${json(r)}`)], structuredContent: r };
  });

  server.registerResource('ground-truth-schema', 'schema://ground-truth', { title: 'Ground-truth JSON schema', description: 'JSON Schema (2020-12) of every ground-truth file and of the ground truth the tools return', mimeType: 'application/schema+json' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/schema+json', text: resourceText('ground-truth.schema.json') }] }));
  server.registerResource('extractor-output-schema', 'schema://extractor-output', { title: 'Extractor-output JSON schema', description: 'JSON Schema (2020-12) of the report verify_document scores: fields read and errors flagged, in the answer key\'s vocabulary', mimeType: 'application/schema+json' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/schema+json', text: resourceText('extractor-output.schema.json') }] }));
  server.registerResource('scenarios', 'catalog://scenarios', { title: 'Scenario catalog', description: "Every document type and scenario, with each scenario's expected findings and public sources", mimeType: 'application/json' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: json(catalog()) }] }));
  server.registerResource('mutations', 'catalog://mutations', { title: 'Mutation ops', description: 'The error-injection and decoy operations, the kinds they produce and the scenarios that use them', mimeType: 'application/json' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: json(mutationCatalog()) }] }));
  server.registerResource('error-taxonomy', 'docs://error-taxonomy', { title: 'Error taxonomy', description: 'Every error kind, what is wrong, and the public rule it breaks', mimeType: 'text/markdown' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: resourceText('error-taxonomy.md') }] }));
  server.registerResource('synthetic-data-policy', 'policy://synthetic-data', { title: 'Synthetic data policy', description: 'How every value is made synthetic, and acceptable use of the output', mimeType: 'text/markdown' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: resourceText('synthetic-data-policy.md') }] }));

  server.registerResource('preview-view', VIEW_URI, { title: 'Document preview', description: "MCP Apps view of render_document and degrade_document: page images, expected findings and any decoys", mimeType: VIEW_MIME },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: VIEW_MIME, text: VIEW_HTML, _meta: { ui: { prefersBorder: true } } }] }));

  server.registerPrompt('build_test_case', {
    title: 'Build a test case',
    description: 'Plan and render a small set of specimen documents, with expected results, for a testing goal.',
    argsSchema: { goal: z.string().min(1).max(500).describe('what the test should check, e.g. "an extractor reads every claim line of an MSN"'), type: Type.optional() },
  }, ({ goal, type }) => ({
    messages: [{ role: 'user', content: text(`Build a test case with the claimseed tools for this goal: ${goal}
${type ? `Use the ${type} document type.\n` : ''}
1. Call ${type ? `describe_document_type for ${type}` : 'list_document_types, then describe_document_type for the types that fit'}, and choose the scenarios whose expected findings match the goal. Scenarios with neither expected findings nor decoys are clean controls, and scenarios with decoys hold lines that look wrong but follow the rules; include one of each so the test also checks for false alarms.
2. Render each chosen scenario with render_document using two or three different seeds, so the test does not depend on one set of names and amounts. For itemized-bill, ppo-eob or hmo-eob, also render at least one document with layout_variant set (an id or seeded), so the test does not depend on one layout either; msn takes no layout_variant. Pass preview "none" for the renders you do not need to look at. When the tool under test reads the documents itself, render them with render_blind and fetch each answer key with get_answer_key by the document's id, so the documents carry no answers. When a chosen notice comes with a companion, render both and use both in the test, each checked against its own answer key.
3. Use each document's ground truth as the expected result: errors[] lists what a reviewer should flag (kind, location, expected and actual values) and the correct denials at severity info to surface (the denial and the right to appeal), decoys[] what it should not flag, and documents[0].fields the values an extractor should read. verify_document scores a report against it.
4. Finish with a table of the documents rendered (${ws ? 'the files are in the server\'s workspace folder' : 'type, scenario, seed and SHA-256; the server saves no files, and include_pdf returns a PDF in the result'}) and the expected result for each.
Every document is synthetic and carries specimen markers on every page; keep them on. Do not add real people's information to the workspace or to the test.`) }],
  }));

  return {
    server, workspace: ws, gate, pool,
    async close() { await pool.kill(); await server.close().catch(() => {}); },
  };
}
