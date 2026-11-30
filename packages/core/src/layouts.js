// Layout -> render function. Every render function takes (data, stock, workDir, { band, title }) and returns the
// path of a finished PDF: merged, stamped with the specimen band and watermark on every page (pdf-lib, inside
// mergePdfs) and carrying the specimen metadata. The CLI (src/cli.js) and the library API share this path.
// Adding a type: add its assembler to generate/index.js ASSEMBLERS, its stock content to
// data/<type>/stock-content.json, its templates under templates/<type>/, and one line here.
import { renderMsn, renderItemizedBill, renderSelfPayStatement } from './render.js';
import { renderPpoEob, renderHmoEob } from './render-ma.js';
import { renderCommercialEob } from './render-commercial.js';
import { renderCommercialDenial } from './render-commercial-denial.js';
import { renderMaDenial } from './render-ma-denial.js';
import { renderAbn } from './render-abn.js';
import { renderGfe } from './render-gfe.js';
import { renderPartD } from './render-part-d.js';

export const RENDERERS = {
  'msn': renderMsn,
  'itemized-bill': renderItemizedBill,
  'ppo-eob': renderPpoEob,
  'hmo-eob': renderHmoEob,
  'commercial-eob': renderCommercialEob,
  'commercial-denial': renderCommercialDenial,
  'ma-denial': renderMaDenial,
  abn: renderAbn,
  gfe: renderGfe,
  'part-d-eob': renderPartD,
};
// The documents a notice renders beside it (src/companions.js), each with its own renderer and stock: the existing
// types' own, and the self-pay provider's statement, which is a companion only and never a batch type.
export const COMPANION_RENDERERS = {
  'msn': RENDERERS.msn,
  'hmo-eob': RENDERERS['hmo-eob'],
  'commercial-eob': RENDERERS['commercial-eob'],
  'self-pay-statement': renderSelfPayStatement,
};
