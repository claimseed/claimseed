// The one folder the server writes to.
//
// - The folder is fixed at startup (resolved to its real path) and re-checked before every write, so it cannot be
//   swapped for a link to somewhere else while the server runs.
// - The server chooses every file name itself; nothing a client sends becomes part of a path except the validated
//   type, scenario and seed slugs (and none of them for a blind document, named by its id).
// - Files are created exclusively and without following links: an existing file or symbolic link at the chosen
//   name makes the write fail rather than be overwritten or followed.
// - Every file the server writes is recorded in a ledger (.claimseed-mcp.json in the folder) with its size and
//   SHA-256, which counts the space its outputs use across runs. The right to delete is kept in memory, not in the
//   folder: to stay under the quota the server deletes only files it wrote in this run, oldest first, and only while
//   their bytes are still exactly what it wrote. Anything else in the folder - outputs of earlier runs, a file someone
//   changed, or whatever a planted or edited ledger names - is never deleted; when only such files fill the quota, a
//   save is refused.
import fs from 'fs'; import os from 'os'; import path from 'path'; import crypto from 'crypto';

export const LEDGER = '.claimseed-mcp.json';
const { O_WRONLY, O_CREAT, O_EXCL } = fs.constants;
const O_NOFOLLOW = fs.constants.O_NOFOLLOW || 0;   // not defined on Windows, where O_EXCL alone refuses an existing link
const NAME_DOC = /^[a-z0-9][a-z0-9-]{0,63}_[a-z0-9][a-z0-9-]{0,63}_[A-Za-z0-9][A-Za-z0-9._-]{0,63}(_(scan|fax|photo|low-res))?_[0-9a-f]{12}\.(pdf|ground-truth\.json|835|(bill|eob|msn)\.pdf|(bill|eob|msn)\.ground-truth\.json)$/;
// a blind document's files: its id only, and never an answer key
const NAME_BLIND = /^doc-[0-9a-f]{16}_[0-9a-f]{12}\.(pdf|835)$/;
const NAME = { test: (n) => NAME_DOC.test(n) || NAME_BLIND.test(n) };
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

export function openWorkspace(dir, { quotaBytes = 500 * 2 ** 20, maxFiles = 2000, log = () => {} } = {}) {
  if (!dir) throw new Error('no workspace folder: set CLAIMSEED_WORKSPACE or pass --workspace DIR');
  const given = path.resolve(dir);
  let st;
  try { st = fs.statSync(given); } catch { throw new Error(`workspace folder ${given} does not exist`); }
  if (!st.isDirectory()) throw new Error(`workspace ${given} is not a folder`);
  const root = fs.realpathSync(given);
  if (root === path.parse(root).root || root === fs.realpathSync(os.homedir())) {
    throw new Error(`refusing ${root} as the workspace: give the server a folder of its own (for example ~/claimseed-out)`);
  }

  function checkRoot() {
    let real;
    try { real = fs.realpathSync(root); } catch { throw new Error('the workspace folder is gone'); }
    if (real !== root || !fs.lstatSync(root).isDirectory()) throw new Error('the workspace folder was moved or replaced by a link; restart the server');
  }

  // Files written in this run: name -> { bytes, sha256 }. Only these may be deleted.
  const mine = new Map();
  // The ledger is read without following links, and only entries with a server-made name whose file is still there
  // at the recorded size are counted. It only counts usage: deleting needs an entry in `mine`.
  function readLedger() {
    const p = path.join(root, LEDGER);
    let raw;
    try {
      if (!fs.lstatSync(p).isFile()) { log(`ignoring ${LEDGER}: not a regular file`); return []; }
      raw = fs.readFileSync(p, 'utf-8');
    } catch { return []; }
    try {
      const j = JSON.parse(raw);
      return (Array.isArray(j.files) ? j.files : []).filter((e) => e && typeof e.name === 'string' && NAME.test(e.name) && Number.isSafeInteger(e.bytes) && e.bytes >= 0
        && typeof e.sha256 === 'string' && /^[0-9a-f]{64}$/.test(e.sha256) && Number.isFinite(e.at) && (mine.has(e.name) || stillThere(e)));
    } catch { log(`ignoring ${LEDGER}: not valid JSON (earlier outputs will not be cleaned up automatically)`); return []; }
  }
  function writeLedger(files) {
    const tmp = path.join(root, `${LEDGER}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    writeExclusive(tmp, Buffer.from(JSON.stringify({ note: 'files written by the claimseed MCP server, counted toward its quota; it deletes only files it wrote in its current run', files }, null, 1)));
    fs.renameSync(tmp, path.join(root, LEDGER));   // replaces the name itself; a link at that name is replaced, not followed
  }
  function writeExclusive(p, bytes) {
    const fd = fs.openSync(p, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o644);
    try { fs.writeSync(fd, bytes); } finally { fs.closeSync(fd); }
  }
  function stillThere(e) {
    try { const st = fs.lstatSync(path.join(root, e.name)); return st.isFile() && st.size === e.bytes; } catch { return false; }
  }
  // Delete a file written in this run if, and only if, it is still the regular file the server wrote.
  function evict(name) {
    const w = mine.get(name); mine.delete(name);
    const p = path.join(root, name);
    let st;
    try { st = fs.lstatSync(p); } catch { return 0; }
    if (!st.isFile() || st.size !== w.bytes) return 0;
    if (sha256(fs.readFileSync(p)) !== w.sha256) return 0;
    fs.unlinkSync(p);
    return w.bytes;
  }

  return {
    root,
    quotaBytes, maxFiles,
    // Write one output set (e.g. a PDF and its ground truth) under a fresh server-chosen base name.
    // files: [{ ext: 'pdf' | 'ground-truth.json' | '835' | '<x>.pdf' | '<x>.ground-truth.json', bytes: Buffer }] (x: bill,
    // a statement or a self-pay bill; eob or msn, a notice's companion), or a function of the base name returning them
    // (a pair's or a notice's keys name each other's files); returns { base, paths: { [ext]:
    // absolutePath }, evicted }.
    save(stem, filesOrMake) {
      const r = this.saveAll([{ stem, files: filesOrMake }]);
      return { ...r.saved[0], evicted: r.evicted };
    },
    // Write several output sets of one result (a blind document and the documents beside it, each under its own id)
    // together: the space for all of them is made first, by deleting only files of earlier results, and all are
    // written, or none is and the save is refused. groups: [{ stem, files }] as for save; returns { saved: [{ base,
    // paths }], evicted }.
    saveAll(groups) {
      const sets = groups.map(({ stem, files: filesOrMake }) => {
        const base = `${stem}_${crypto.randomBytes(6).toString('hex')}`;
        const files = typeof filesOrMake === 'function' ? filesOrMake(base) : filesOrMake;
        return { base, files, names: files.map((f) => `${base}.${f.ext}`) };
      });
      const all = sets.flatMap((s) => s.files);
      const total = all.reduce((n, f) => n + f.bytes.length, 0);
      if (total > quotaBytes) throw new Error(`output of ${total} bytes is larger than the workspace quota of ${quotaBytes} bytes`);
      if (all.length > maxFiles) throw new Error('internal: more output files than the workspace may hold');
      if (!sets.every((s) => s.names.every((n) => NAME.test(n)))) throw new Error('internal: unexpected output name');
      checkRoot();
      let ledger = readLedger().sort((a, b) => a.at - b.at);
      let used = ledger.reduce((n, e) => n + e.bytes, 0);
      let evicted = 0;
      while (used + total > quotaBytes || ledger.length + all.length > maxFiles) {
        const i = ledger.findIndex((e) => mine.has(e.name));
        if (i < 0) {
          throw new Error(`the workspace quota is full of outputs this server did not write in its current run (${ledger.length} files, ${used} bytes); it never deletes those: remove some from the workspace folder or raise CLAIMSEED_MCP_QUOTA_MB`);
        }
        const [e] = ledger.splice(i, 1); used -= e.bytes; evicted += evict(e.name) ? 1 : 0;
      }
      const written = []; const saved = [];
      try {
        for (const s of sets) {
          const paths = {};
          for (const [i, f] of s.files.entries()) {
            const name = s.names[i];
            const p = path.join(root, name);
            writeExclusive(p, f.bytes);
            written.push(p); paths[f.ext] = p;
            const rec = { name, bytes: f.bytes.length, sha256: sha256(f.bytes), at: Date.now() };
            ledger.push(rec); mine.set(name, { bytes: rec.bytes, sha256: rec.sha256 });
          }
          saved.push({ base: s.base, paths });
        }
        writeLedger(ledger);
      } catch (e) {
        for (const p of written) { try { fs.unlinkSync(p); } catch {} mine.delete(path.basename(p)); }
        throw e;
      }
      return { saved, evicted };
    },
    usage() { const l = readLedger(); return { files: l.length, bytes: l.reduce((n, e) => n + e.bytes, 0) }; },
  };
}
