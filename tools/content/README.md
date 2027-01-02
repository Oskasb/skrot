# Content schemas & audit

Schema validation and auditing for the JSON content in `data/json`. Modelled on Mimir's `config_data`
pipeline (AJV, JSON Schema 2020-12, URN schema ids, `_meta` / `data` / `data.id` documents) and its auditor
flow, cut down to the core:

```
Schemas  Index Schemas → for each group (Meta, Enums, Fragments, Roots): Add → Validate
Content  Index Content (parse + envelope) → Validate Content (AJV) → Resolve Refs (ids + dependencies)
```

The run is an `AuditRun` (`tools/content/audit.js`) that can be stepped one item at a time. The CLI, the tests and
the auditor page all execute the same stages; `runAudit()` just runs every stage to the end.

```bash
npm run audit:content                              # whole tree, exit 1 on errors
npm run audit:content -- data/json/assets/controllable   # only report issues under a path
npm run audit:content -- --coverage                # folders whose documents are still on the Untyped placeholder
npm run audit:content -- --json report.json        # machine-readable report, incl. dependencies per data.id
npm run test:content
npm run check                                      # audit, enums, tests and health at the same time
```

To look something up, without opening its many small files (`contentQuery.js`; reads only):

```bash
node tools/content/cli/content.mjs show controllable_f14 --follow 1   # with entries in place, and what it uses
node tools/content/cli/content.mjs schema game:Weapon                 # the fields of a schema, one line each
node tools/content/cli/content.mjs used-by cannon_vulcan              # also: uses, find <text> [--entries]
```

## Document format

Every file in `data/json` (except the generated `index.json`) is a document:

```json
{
  "_meta": {
    "$schema": "urn:skrot:vehicles:Vehicle",
    "lineage": { "author": "…", "createdAt": "2025-02-21T11:33:42.000Z" },
    "status": "DRAFT"
  },
  "data": {
    "id": "vehicle_b52",
    "model": "model_b52",
    "points": ["vehicle_b52__points_views", "vehicle_b52__points_lights"]
  }
}
```

- `_meta.$schema` binds the document to its schema (validated against `urn:skrot:shared:Meta`).
- `data.id` is the document's identity. It must equal the file name without `.json`, because the client resolves
  files by name through `data/json/index.json`, and it must be unique. References between documents are data.ids.
- Files that held a top-level **array** keep it in `data.items`.
- Every schema is a document schema (`_meta` + `data` with `id`). `urn:skrot:shared:Untyped` checks only the envelope
  and `data.id`; it is for new content until its schema is written (no content uses it now).

## Entry documents: atomic per data context

A list of objects that each have an `id` is not stored inline: every entry is a document of its own, with its own
schema, and the list holds the entry ids.

```
.../b52/points/points_b52_engines.json
    "data": { "id": "points_b52_engines", "items": ["points_b52_engines__engine_a", ...] }
.../b52/points/points_b52_engines/points_b52_engines__engine_a.json        (urn:skrot:vehicles:Point)
    "data": { "id": "points_b52_engines__engine_a", "entry_id": "ENGINE_A", "pos": [20, -1.8, -4.75], "rot": [3.142, 0, 0] }
```

- An entry's `data.id` is `<parent data.id>__<list name>_<entry id>` (the list name is left out for a document's own
  `items`). The part before the last `__` is always the parent's id.
- The entry's own id (its `"id"` while it was inline) is `data.entry_id`, at the position the `"id"` had.
- The file lives in a folder named after the parent: `<parent dir>/<parent id>/<entry id>.json`.
- Entries can have entries (lists inside entries are split too).
- Lists of objects without ids (joints, targets, curves, …) stay inline.

**The client assembles on load.** `client/js/data_pipeline/ContentEnvelope.js` holds the rules and `assemblePayload()`;
`JsonPipe` uses it for every JSON load: it fetches the entries a document lists (URL derived from the parent's URL, no
index or schema needed), recursively, and hands game code the payload as it was before: entries inlined with
`entry_id` back as `id`, envelope removed (the object without `id`, or `data.items`). When the server reports a
changed entry file (editor socket, edit mode), `JsonPipe.refreshEntry()` reassembles every document that uses it.
Name listings (`listJsonFilesByFirstSubstring`) skip entries, so `site_x__buildings_y` is not taken for a site.

**Edit atomic documents** directly: change an entry file, add one (create the file and add its id to the parent's
list), or remove one (both). The audit checks the structure the client relies on (the `ENTRY_*` codes).

## Designs: why the content is as it is

`data/json/design/` holds the intent behind the content: what a vehicle, weapon, mission, place, look, character or rule is
for, the decisions that matter and why, and questions nobody has answered. The schemas are `design:Vehicle`, `Weapon`,
`Mission`, `Place`, `Look`, `Character` and `Rule`. A story has its own, `story:Concept`.

- `covers` lists the content a design is about; each document belongs to one design at most. `content.mjs used-by <id>` finds
  it. Read it before changing the content, and change it when the intent changes.
- `reasons` say how we know: `OWNER`, `HISTORY`, `REAL`, `CONTENT` or `GUESS`. Status `DRAFT`: written from the content and its
  history, not confirmed by Oskar.
- `targets` are numbers that carry the intent, with the range in which it holds. `designs.test.js` checks them. When one fails,
  ask which is wrong, the value or the design. Do not just widen the range.
- `npm run health -- --details designedContent` lists content without a design.
- The client gets none of it: designs are left out of the index, the bundle and the site.

## How the content got here (migrations)

Kept in `tools/content/migrate/` for reference. Each verified that the client receives exactly the same data:

1. `to-envelope.mjs`: wrapped every file in `_meta`/`data`, `data.id` = file name, keeping hand formatting.
2. `split-entries.mjs`: split every list of id'd objects into entry documents (215 documents → 2,777 entries).
3. `generate-schemas.mjs`: typed every document. Top-level types come from its `TYPES` table (folder → URN); entry
   types are derived from the parent type and the list (`vehicles:Points` items → `vehicles:Point`, config
   `GAME.ITEMS` → `config:game:Item`). Schemas are inferred from all documents of a type: field types, required
   fields, closed objects, `Vec3`, and `$refSchema` where every value of a field is another document's `data.id`.
   They carry a `$comment` saying they were generated; refine them by hand (enums, descriptions, patterns).
   Re-running it overwrites generated schemas (titles and descriptions are kept; `KEEP` lists hand-written ones).

## Dependencies by data.id

The Resolve Refs stage records, for every document, what it depends on and what uses it:

- **declared** references: string fields a schema marks with `$refSchema` (the Mimir convention). They are checked:
  ```json
  "file":  { "type": "string", "$refSchema": "urn:skrot:vehicles:Points" }   // must be the data.id of a Points document
  "model": { "type": "string", "$refSchema": true }                         // must be the data.id of any document
  ```
  Entry lists are declared references too (`"items": { "type": "string", "$refSchema": "urn:skrot:vehicles:Point" }`).
- **implied** references: any other string in `data` that equals another document's `data.id`. Reported, not
  checked. They usually mark a field whose values are only sometimes ids; make it a `$refSchema` when it is one.

Each file in the report has `dependsOn` (`{ id, path, kind, resolved }`) and `usedBy` (`{ id, file, path, kind }`).
The auditor page's **Dependency Trace** shows both as trees for any data.id.

## Enums: one source

The string enum sets that data names (status keys, colour-curve and event names, joint calls, ...) live in one master
doc, `data/json/enums/enums_master.json` (`urn:skrot:config:Enums`). `npm run gen:enums` (`tools/content/enums.js`)
writes from it:

- `data/schemas/enums/<Group>.schema.json`: one `{"enum": [...]}` schema per group (`urn:skrot:enums:<Group>`, the
  registry's Enums group). Schema properties that hold such a name `$ref` it.
- `client/js/application/ENUMS.generated.js`: a static module with the groups whose `source` is `master`. ENUMS.js
  spreads them into `ENUMS.<Group>` (workers and the server import ENUMS synchronously, so this is never a fetched doc).

Groups with `source: "ENUMS.js"` (ColorCurve, Event) keep their numbers in ENUMS.js, because those are texture rows and
wire/buffer indices; the master lists only the names, and must list exactly the group's keys. Never renumber int groups.
`mirrors` names code that still copies a set by hand. `npm run test:content` fails when the generated files are stale,
when an ENUMS.js group or a mirror differs from the master, and `npm run gen:enums -- --check` reports stale files.

Edit the master doc, run `npm run gen:enums`, and commit the master and the generated files together.

## Launcher and auditor page

Start the server (`npm start`) and open `http://localhost:5006/`. The launcher (root `index.html`) has a button
for the client and one for the **Content Auditor** (`/auditor` → `tools/auditor/`). On the https deployment the
root page still goes straight to the client.

The auditor page traces the run like the Mimir auditor:

- **Toolbar**: Schemas and Data stage buttons with progress (click one to run through that stage), and
  **Step** (next item; with **Batch**: the rest of the current stage), **Auto** (all remaining stages) and **Reset**.
- **Schemas**: grouped Meta / Enums / Fragments / Roots, each schema with index, add, refs, defs and valid boxes.
- **Data Files Audit**: like the Mimir auditor, files are listed by their root schema URN (the schema of the top-level
  document), grouped by URN category (`vehicles`, `world`, `config:files`, …). Each section's valid / ids / refs boxes
  count its files and all their entries. Entry documents are not listed on their own: expand a file to see its entries
  as a tree, each with its entry schema and `entry_id`. Every file has schema, meta, id, valid and refs boxes (hover a
  box for its detail) and its depends-on / used-by data.ids. Click any id to trace it.
- **Dependency Trace**: pick a data.id to see what it depends on and what uses it, recursively.
- **Validation Failures** and **Audit Trace**: every issue, and every processed step in order.

The page drives one server-side session through `tools/launcher/routes.js`. The API only answers localhost:

| Endpoint | |
|---|---|
| `GET /api/audit/state` | Snapshot of the session (stages, schema and file reports, dependencies, issues, trace) |
| `POST /api/audit/step[?batch=1]` | Process one item, or the rest of the current stage |
| `POST /api/audit/run[?through=<stage id>]` | Run through a stage, or to the end |
| `POST /api/audit/reset` | New session (re-reads schemas and content) |
| `GET /api/audit` | One-shot full run, returns the report |

## Loading: index, bundle and content store

Documents are edited as single files. Two files are generated from them (`tools/content/contentIndex.js`),
neither of them committed:

- `data/json/index.json`: where every file is, and the hash of its content. Kept up to date by the editor server, or
  written with `npm run build:index` (the GitHub workflow does, for the published site).
- `data/content_bundle.json`: every document in one file. The editor server makes it on request; for the published site
  the GitHub workflow (`.github/workflows/pages.yml`) writes it with `npm run build:index -- --bundle`.

The client (`client/js/data_pipeline/ContentStore.js`) keeps what it has loaded in IndexedDB and fetches only files with
another hash: single documents when few differ, else the bundle. In the browser console, `contentStore.report()` tells
what was kept and fetched, and `contentStore.clear()` forgets everything.

The workflow also bundles the game's code into one file (`tools/site/bundle-game.mjs`). Locally the game and the tools
load the single files, without a build step.

## Live updates in the tools

An open tool follows the files under `data/`, whoever changes them: another tool, an editor, a script or a git pull.

- `Server/editor/FileProcessor.js` watches the files and sends each change over the WebSocket, with the page that saved it (the `X-Skrot-Page` header), so a tool leaves its own saves alone.
- `tools/shared/liveContent.js`: `followContent({ update })` gives a tool what changed, many files at once, also after the server was restarted. `tools/shared/liveEngine.js`: `followGame()` does the same for tools that run the game's code, and has the game load the changed documents again.
- Shown at once, with the selection and the view kept: story, world, environment, props, effects, and the areas, sites and ocean of terrain. The auditor runs again.
- The page starts again by itself and restores the view for what the game puts together only once: vehicles, characters, wind tunnel, UI design, the ground and roads of terrain, and any model, texture or material in use. A tab in the background waits until it is looked at.
- Unsaved edits are never dropped: the tool asks which version to use, or whether to reload.
- Changed code (`client/`, `tools/`, `html/`) gives a notice with a Reload button.

## Layout

| Path | What |
|---|---|
| `data/schemas/**/*.schema.json` | Schemas, a sibling of `data/json`. The id is derived from the path under `data/schemas`: `vehicles/Dynamic.schema.json` → `urn:skrot:vehicles:Dynamic`, `_shared/Vec3.schema.json` → `urn:skrot:shared:Vec3`. Don't write `$id` (if you do, it must match). |
| `data/schemas/_shared/` | `Meta` (the `_meta` block), `DataId`, `Untyped` (placeholder document schema) and shared fragments. |
| `data/schemas/config/` | Config files read by the config pipeline (`files:*`) and their entries, by root key (`game:Item`, `ui:WidgetData`, …). |
| `tools/content/schemaRegistry.js` | One AJV instance; indexes, classifies, adds and validates schemas step by step; cross-schema `$ref` by URN. |
| `tools/content/audit.js` | `AuditRun` (the staged run: `step()`, `runThrough()`, `snapshot()`) and `runAudit()`. |
| `tools/content/cli/audit.mjs` | CLI wrapper. |
| `tools/content/enums.js`, `cli/generate-enums.mjs` | Enum generation from the master doc (`npm run gen:enums`). |
| `tools/content/migrate/` | The one-off migrations (envelope, entry split, schema generation). |
| `tools/content/jsonFormat.js` | Compact JSON formatting for generated files. |
| `client/js/data_pipeline/ContentEnvelope.js` | Entry rules and `assemblePayload()`, shared by the client and the tools. |
| `tools/content/interiors/` | Rooms to walk in aboard the Enterprise: the layout, its checks and the measuring tool. How to: `.claude/skills/ship-interior/SKILL.md`. |
| `tools/launcher/` | Launcher styles and the tool API routes mounted in `server.js`. |
| `tools/auditor/` | The auditor page. |
| `tests/content/` | Fixture tree exercising every check. |

The editor server indexes and watches everything under `data/`, including the schemas. It keys its index by the
file name before the first dot, so `Dynamic.schema.json` is indexed as `Dynamic` (format `schema`). The client only
loads JSON assets by name on demand, so schemas are never loaded as content, but their names share the index with
content ids. The audit reports a document whose data.id equals a schema file name as `DUPLICATE_ID`.

## Issue codes

| Code | Severity | Meaning |
|---|---|---|
| `JSON_PARSE` | error | File is not valid JSON |
| `ENVELOPE_MISSING` | error | Not a `{ "_meta": {…}, "data": {…} }` document, or no `_meta.$schema` |
| `SCHEMA_UNKNOWN` | error | `_meta.$schema` names a URN that doesn't exist or failed to compile |
| `VALIDATION` | error | Document fails its schema (message has the instance path) |
| `ID_MISSING` | error | `data.id` is missing or not a string |
| `ID_MISMATCH` | error | `data.id` differs from the file name |
| `DUPLICATE_ID` | error | Another document (or a schema file name) has the same id |
| `ENTRY_PATH` | error | Entry document is not at `<parent dir>/<parent id>/<entry id>.json`, so the client cannot find it |
| `ENTRY_ORPHAN` | error | Entry document is not listed by its parent, so it is never loaded |
| `ENTRY_PARENT_MISSING` | error | Entry document's parent (the id before the last `__`) does not exist |
| `ENTRY_MISSING` | error | A document lists an entry document that does not exist |
| `REF_UNRESOLVED` | error | `$refSchema` value is not the data.id of any document |
| `REF_WRONG_TYPE` | error | `$refSchema` value is the data.id of a document of a different schema |
| `NAME_UNDEFINED` | warning | An `INPUT_*` / `DYNAMIC_*` name in a piece's UI elements, Control entries, Dynamic docs or light texture is not defined by that piece (its inputs and Control entries, its vehicle's control_dynamics). The client skips such a target with a log, and a condition on it is never met |
| `SCHEMA_PARSE` / `SCHEMA_INVALID` / `SCHEMA_ID_MISMATCH` / `SCHEMA_REF_UNRESOLVED` / `SCHEMA_DEF_UNRESOLVED` / `SCHEMA_REF_TARGET_UNKNOWN` | error | Problems in the schemas themselves |

## Adding a schema for a new content type

All content is typed. For a new content type:

1. Write `data/schemas/<category>/<Name>.schema.json` as a document schema: `_meta` (`$ref` `urn:skrot:shared:Meta`)
   and `data` with `id` (`$ref` `urn:skrot:shared:DataId`) plus the content's fields. See
   `data/schemas/vehicles/Vehicle.schema.json`. A string set that code and data share goes in the enum master
   doc and the property `$ref`s `urn:skrot:enums:<Group>` (for example, `Dynamic.call` refs `JointCall`, which
   `jointCalls` in `ControlUtils.js` must match); see Enums above.
2. Lists of objects with ids are entry documents: give the entry its own schema and make the list
   `{ "type": "array", "items": { "type": "string", "$refSchema": "<entry urn>" } }`.
3. Mark the fields that name other documents with `$refSchema`.
4. Set the documents' `_meta.$schema`, run the audit, and fix the schema or the content until it's clean.
