# @claimseed/mcp

An [MCP](https://modelcontextprotocol.io) server that lets an agent list, generate and render claimseed's synthetic
medical-billing specimen documents. Rendered documents come back as page images that chat clients show in the
conversation, and, if you give it a folder, as PDF and ground-truth files in that folder. It runs over stdio, writes
nowhere but that one folder, never reads a file a client names, and needs no network access and no API key.

## Run it

Node.js 22.13 or later. Rendering needs Chrome or Chromium (`CLAIMSEED_CHROME=/path/to/chrome`, or an install in a
usual place); listing and `generate_data` do not.

The server speaks MCP over standard input and output, and an MCP client starts it from its configuration, as below.
Started by hand in a terminal, it prints one line saying whether it saves files, then waits for a client.

To see documents in the chat and save no files:

```json
{ "mcpServers": { "claimseed": { "command": "npx", "args": ["-y", "@claimseed/mcp"] } } }
```

To also keep each PDF and its ground truth as files, give it a folder:

```json
{
  "mcpServers": {
    "claimseed": {
      "command": "npx",
      "args": ["-y", "@claimseed/mcp", "--workspace", "/absolute/path/to/claimseed-out"]
    }
  }
}
```

The folder given to `--workspace`, like the one mounted at `/work` below, must exist before the server starts: the
server refuses to start (exit code 2) when it is missing, and on Linux, Docker creates a missing mount folder owned by
root, which the container's user cannot write.

Or from a checkout: `node packages/mcp/src/cli.js` (for files, run `mkdir -p out` first and add `--workspace ./out`).
With Docker, using the published image `ghcr.io/claimseed/claimseed-mcp` (Chromium is inside it; `:latest`, or a
version tag such as `:0.8.0`), or one you build from the `Dockerfile` at the repository root (`docker build -t
claimseed-mcp .`, then use `claimseed-mcp` as the image name below):

```sh
mkdir -p claimseed-out
docker run -i --rm --network none --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --user "$(id -u):$(id -g)" -v "$PWD/claimseed-out:/work" ghcr.io/claimseed/claimseed-mcp
```

(The image writes to `/work`; to save no files, leave out the `-v` mount and add `-e CLAIMSEED_WORKSPACE=`.)

```json
{ "mcpServers": { "claimseed": { "command": "docker",
  "args": ["run", "-i", "--rm", "--network", "none", "--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL",
           "--security-opt", "no-new-privileges", "--user", "1000:1000",
           "-v", "/absolute/path/to/claimseed-out:/work", "ghcr.io/claimseed/claimseed-mcp"] } } }
```

The server is listed in the MCP registry as `io.github.claimseed/claimseed`.

Replace `1000:1000` with your user and group ids (`id -u`, `id -g`) so the files in the folder are yours. Chromium's
own sandbox needs privileges a container does not have, so inside the image it runs without it; the container is the
boundary, which is why the flags above take away its network, its capabilities and its writable filesystem.

## Tools

| Tool | What it does |
| --- | --- |
| `list_document_types` | The ten types (`msn`, `itemized-bill`, `ppo-eob`, `hmo-eob`, `commercial-eob`, `commercial-denial`, `ma-denial`, `abn`, `gfe`, `part-d-eob`), each with a title, a description, its page orientation and its scenarios. |
| `describe_document_type` | Every scenario of one type: description, period (none for a notice or for `commercial-eob`, whose dates come from the seed), claim count (null for a notice), the expected findings (kind, severity, rule), which are the planted errors and any correct denials (`coverage-denial`, severity `info`), and its public sources, plus the type's layout variant ids (an empty list for `msn`, which has one layout, for `commercial-eob`, whose insurer sets its layout, and for a notice, which takes no variant). |
| `generate_data` | The data and ground truth of one document, without rendering; nothing is written. Takes `layout_variant`. |
| `render_document` | Renders one document and returns its pages as images, its ground truth, the PDF's SHA-256 and page count; with a workspace, also writes the PDF and its ground-truth JSON there and returns both paths. With `also: "835"`, also the X12 835 remittance of the same claims (Medicare Summary Notice, Medicare Advantage EOBs and commercial EOB). With `layout_variant`, one of the type's layout variants; with `insurer`, the commercial EOB's insurer (`a` or `b`). |
| `degrade_document` | Like `render_document`, but for a scanned-looking copy of the document: a flatbed scan, a fax, a phone photo or a low-resolution copy (`preset`). The copy is an image-only PDF with the specimen band and watermark drawn on top of the degraded pages; its ground truth has the same fields, errors and decoys, plus `degradation` and the seeded settings in `degradationParams`. Its structured result names the preset in `degradation` (null in a `render_document` result). Takes `layout_variant` like `render_document`. |
| `render_blind` | Renders a blind document, for testing a tool that must not see the answers: it is named by an opaque id, and its specimen band, PDF title, file names, page-image markers and 835 never carry the scenario, the planted errors or the seed. Takes the arguments of `render_document` except `insurer` (a blind commercial EOB's insurer comes from its own seed), plus `preset` for a degraded copy, `also` (`"835"`, `"bill"` or a list of both) and `bill` (the statement variant); returns the id, the page images and the PDF's SHA-256, never the answer key, the scenario or the seed. |
| `get_answer_key` | The answer key of a blind document, by its id. Keys live only in the running server's memory, which holds the most recent 1,000, so save each key you need. |
| `verify_document` | Scores what an extractor or bill auditor reported about one document against its answer key: field accuracy with the paths read wrong or missed, error recall and precision, false alarms and the decoys flagged. The result also gives `excludingInfo`, the error figures without the entries at severity `info` (the correct denials a reviewer surfaces). Nothing is rendered or written. With `layout_variant`, the key of that variant. |

Arguments are a type, a scenario slug and a seed (letters, digits, `.`, `_`, `-`; up to 64 characters). The same
type, scenario and seed always give the same data, and on Linux with the same Chrome build the same PDF bytes.
`generate_data`, `render_document`, `degrade_document` and `verify_document` also take `layout_variant` for
`itemized-bill`, `ppo-eob` and `hmo-eob`: an id from the type's list in `describe_document_type` (`b01`-`b12`,
`p01`-`p12`, `h01`-`h12`), or `seeded` to pick one from the seed. A variant prints the same data with another
column order, header wording, style and way of marking a continued table; the ground truth names it
(`documents[0].layoutVariant`, schema 1.4) and, with a workspace, the file names carry its id after the seed. Left out,
the document keeps the standard layout, unchanged. Only `itemized-bill`, `ppo-eob` and `hmo-eob` take a variant; a value
for any other type, an unknown id, an id of another type and `all` are
refused with an error that repeats nothing sent.

`generate_data`, `render_document`, `degrade_document` and `verify_document` also take `insurer` for `commercial-eob`:
`a` (Fernhollow Health Plans, portrait, one claim per page) or `b` (Quillmont Insurance Company, landscape, one table
of all claims). Left out, it is drawn from the seed, and naming it changes nothing else in the document. The ground
truth records it in `plan.insurer`. With a workspace, a named insurer adds `.a` or `.b` after the seed in the file
names. An insurer for another type, or any other value, is refused with an error that repeats nothing sent.
`render_blind` does not take it: a blind document's insurer comes from its own seed. To score a report with
`verify_document`, pass the insurer the document was rendered with.

`render_document` also takes:

- `preview`: `none`, `first` or `all` — which pages come back as images (default `all` without a workspace, `first`
  with one). Pages are 1200 pixels on the long side, PNG (JPEG when only a JPEG still fits), and one result carries
  at most `CLAIMSEED_MCP_PREVIEW_KB` of image data (default 800 KB, under the 1 MB some clients allow a tool result);
  the result says which pages it holds and where to continue. The first requested page is always included, drawn
  smaller or as a JPEG to fit, and at its smallest even when that is over a very low limit.
- `from_page`: the first page to return as an image (default 1), to see the pages one result had no room for.
- `include_pdf`: also return the PDF itself, embedded in the result. It counts toward the same limit: when it fits,
  page images take the room left (none is forced in); when the PDF alone is over the limit it is left out, and the
  result says so (`pdfEmbedded: false`).
- `also`: `835`, `bill`, or a list of both. `835` (for `msn`, `ppo-eob`, `hmo-eob` and `commercial-eob`) adds the X12
  835 of the same claims: with a workspace it is saved beside the PDF under a name the server chooses, and without one
  its text is embedded in the result. It is reported in the structured result's `remittance`, and the ground truth
  refers to it in `documents[1]` and `x12Ref`; see "X12 835 remittances" in the core README. `bill` (for `ppo-eob`,
  `hmo-eob` and `commercial-eob`) adds the provider's statement for one claim of the EOB: with a workspace its PDF and
  ground truth are saved beside the EOB's files and their paths are in the structured result's `bill`; without one its
  PDF is embedded in the result and its ground truth is in `bill`. See "Provider statements (EOB pairs)" in the core
  README.
- `bill`: the provider's statement variant when `also` includes `bill`, default `clean`. `clean`: no error of its
  own. `over-owed`: the contractual adjustment is too small, so the balance due is more than the EOB's member
  share. `denied-line-billed`: a line the plan denied is billed to the patient. `payment-misposted`: Paid by Your
  Plan differs from what the EOB says the plan paid, but the balance due is still right. `paid-at-visit`: a decoy;
  Payments Received shows the copay paid at the visit, so the balance due is less than the EOB's member share, and
  that is correct. `over-owed-with-payment`: the decoy and the `over-owed` error on one statement. A variant
  applies only where the billed claim allows it; `denied-line-billed`, for example, needs a denied line on that
  claim.

A notice's companion, the document of another type made from the notice's own claim, comes back beside the notice in the
result's `companions` from `render_document`, `degrade_document` (a degraded copy, with the same preset), `render_blind`
(under its own id, its key from `get_answer_key`) and `generate_data`. With a workspace, the companion is always saved
beside the notice's files and the two answer keys name each other's files. Without one, its PDF counts toward the limit
for one result (`CLAIMSEED_MCP_PREVIEW_KB`, default 800 KB as base64): it is embedded only when it fits in what is left,
and otherwise it is left out and the result says so, with its size and the limit. A degraded copy is often more than
1 MB as base64, so a degraded companion is usually left out without a workspace. `verify_document` scores a companion
with `document` set to its role (`eob`, `msn` or `bill`), and the notice with `notice`.

`degrade_document` takes `type`, `scenario`, `seed`, `preset` (one of `scan`, `fax`, `photo` or `low-res`), `preview`,
`from_page`, `include_pdf`, `layout_variant` and `insurer`. It makes no 835 and no provider's statement.
The settings (rotation, blur, noise, resolution and the rest) come from the type, scenario, seed and preset, so the
same request gives the same settings. The pixels can differ very slightly from one run to the next (antialiasing
in the browser), and so can the copy's bytes; its ground truth records the SHA-256 of the copy it came with. `verify_document` scores a report on a
degraded copy against the same answer key as the clean document.

`render_blind` is for testing a tool that must not see the answers. It takes the arguments of `render_document` except
`insurer` (a blind commercial EOB's insurer comes from its own seed), plus `preset` for a degraded copy (`scan`, `fax`, `photo` or `low-res`, with its own id), `also` (`"835"`, `"bill"`
or a list of both) and `bill` (the statement variant). Its result returns the opaque id, the page images and the
PDF's SHA-256, never the answer key, the scenario or the seed. With a workspace the PDF (and 835) is written there,
named by the id; without one, `include_pdf` returns the PDF in the result. `get_answer_key` takes the id and returns
the key. Keys live only in the running server's memory, which holds the most recent 1,000, so save each key you
need. The server draws one salt for its life.

When `also` includes `bill`, `render_blind` gives the provider's statement its own id and saves it named by that
id, or embeds it when there is no workspace. Its key is kept for `get_answer_key` under that id; the result never
holds the statement's key.

`verify_document` takes the type, scenario and seed of the document and `output`, the report in the shape of
`schema://extractor-output`: `fields` maps answer-key field paths (the keys of `documents[0].fields`) to the
values read, and `errors` lists `{ kind, fieldRef or lineRef }`. It rebuilds the answer key from the seed with
this version of claimseed. To score a report on a provider's statement, set `document` to `bill` (the default is
`eob`) and `bill` to the variant the statement was rendered with (default `clean`). Matching follows
`@claimseed/core`'s `verify` command: money to the cent, dates in ISO, M/D/YYYY or "April 11, 2026", text without
regard to case; an error is found when its kind and line match, and for a duplicate charge either line counts; a
flag on a decoy (a line that looks wrong but follows the rules), or on the line a decoy repeats on another date,
is a false alarm. To score a whole rendered set, use `claimseed-core batch` and
`claimseed-core verify --manifest`.

Resources: `schema://ground-truth` (the ground-truth JSON Schema), `schema://extractor-output` (the report
`verify_document` scores), `catalog://scenarios`, `catalog://mutations` (error and decoy operations),
`docs://error-taxonomy`, `policy://synthetic-data`, and `ui://claimseed/preview` (the MCP Apps view below). Prompt:
`build_test_case` (a goal, optionally a type) plans and renders a small test set with expected results.

## Seeing documents in the chat

A `render_document` result holds the page images as standard MCP image content, the ground truth as structured
content, and names an [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) view (`_meta.ui.resourceUri =
"ui://claimseed/preview"`) that shows the pages with a table of the expected findings (the planted errors and any
correct denials a reviewer should surface) and, when there are any, a table of the decoys. As in
`describe_document_type`, only a document with neither expected findings nor decoys is labelled a clean control. What
you see depends on the client:

| Client | What it shows |
| --- | --- |
| Clients with MCP Apps (ChatGPT, Claude, VS Code and others) | The view: every returned page, the expected findings and any decoys, in the conversation. |
| Clients that show image content (Claude Desktop, claude.ai, MCP Inspector) | The page images in the tool result. |
| Clients that pass images to the model only (several command-line agents) | The text summary; the model sees the pages and can describe them. |

Every client gets the text summary and the structured ground truth. The view is one self-contained page: it loads
nothing (its Content-Security-Policy allows only `data:` images), sends nothing but the MCP Apps messages to its host,
shows every value as text, and takes only colour and font values from the host's style variables.

ChatGPT reaches MCP servers over HTTPS, so a stdio server needs a bridge and a public address. One way, with
third-party tools (pin versions you have checked): run `npx -y supergateway@4.1.0 --stdio "npx -y @claimseed/mcp"
--outputTransport streamableHttp --stateful --port 8000`, expose port 8000 with a tunnel (for example
`cloudflared tunnel --url http://localhost:8000`), and add `https://<tunnel address>/mcp` as a connector in ChatGPT's
developer mode. Anyone who has the tunnel address can call the server while it runs; without a workspace it writes
nothing, but stop the tunnel when you are done.

## Limits and safety

- **One folder, or none.** Without a workspace the server saves no file. Its browser, like any Chrome, keeps a
  temporary profile in the system temp folder while it runs (in the container, the in-memory `/tmp`); the profile is
  removed when the browser closes, after a minute without renders or when the server stops, and is left behind only
  if the process is killed. With a workspace, the server writes only into the
  workspace folder (`--workspace` or `CLAIMSEED_WORKSPACE`), which must exist and may not be `/` or your home folder. It picks every file name itself
  (`<type>_<scenario>_<seed>_<random>.pdf` and `.ground-truth.json`), creates files exclusively and never through a
  symbolic link, and stops if the folder is moved or replaced by a link while it runs.
- **Quota.** `CLAIMSEED_MCP_QUOTA_MB` (default 500) caps the total size of its outputs, counted across runs in a ledger
  (`.claimseed-mcp.json`) with each file's size and SHA-256. Over the quota it deletes its own oldest outputs from the
  current run, and only files still exactly as it wrote them; the right to delete is kept in memory, not in the
  ledger, so an edited ledger cannot make it delete anything. It never deletes any other file, including its outputs
  from earlier runs: when those alone fill the quota, a render is refused until you remove some. Run one server per
  folder.
- **Time and load.** One shared browser per server process; `CLAIMSEED_MCP_CONCURRENCY` renders at once (default 2,
  at most 4) and up to 4 more waiting, after which a render is refused as busy. A render that takes longer than
  `CLAIMSEED_MCP_TIMEOUT_MS` (default 30000) fails and the browser is restarted (a degraded copy takes up to about
  three times as long as a clean render: about 8 to 9 s for a six-page notice and about 10 s for a notice with a
  companion, since both are copied; more on a slow or busy machine, where you should raise the limit); a render running
  beside it at that moment fails too and can be retried. The browser
  closes after a minute without renders. A protocol message over 4 MB closes the server.
- **Rendering is locked down** as in `@claimseed/core`: HTML is printed from memory with JavaScript off, a strict
  CSP, request interception and a dead proxy (see `SECURITY.md`). Run the Docker image with the flags above.
- **Page images and degraded copies are drawn from the stamped PDF** by [PDF.js](https://mozilla.github.io/pdf.js/)
  (through `@claimseed/core`) in a page of the same browser, in a browser context of its own that is closed after
  each use. That page runs script (PDF.js and the degradation recipes), but it opens only the PDF the server just
  rendered, loads only PDF.js and its fonts from `@claimseed/core` (served from memory), has scripting in PDFs off
  and no network. A degraded copy is stamped again after degradation, so its band and watermark are never blurred
  or thresholded away. The images show the specimen band and watermark like the
  PDF, and each image file carries the specimen text in its metadata (PNG `tEXt`, or Exif and a comment in a JPEG).
- **Reports are capped and never echoed.** `verify_document` refuses a report over 5,000 fields, 1,000 errors,
  200-character paths or 1,000-character values, or in any other shape, with a message that gives positions only.
  Its result holds counts, rates, answer-key paths, kinds and decoy ids; nothing the caller sent comes back, and
  nothing in a report is used as a file path.
- **Arguments are checked.** Every tool refuses an argument it does not declare, with a message that names no
  argument; a misspelt argument, which earlier versions ignored, is now an error.
- **Output is marked.** Every page carries the specimen band and watermark and the PDF metadata says it is a
  synthetic specimen; no tool argument turns that off. See `policy://synthetic-data` for acceptable use.

## Develop

```sh
npm test -w @claimseed/mcp          # end to end through the MCP client over stdio; rendering tests need Chrome
npm run sync-resources -w @claimseed/mcp   # after changing schemas/ or the two documents in docs/ it serves
```
