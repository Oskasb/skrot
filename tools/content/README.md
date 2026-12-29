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
npm run audit:content -- --coverage                # which folders have no schema for their content type yet
npm run audit:content -- --json report.json        # machine-readable report, incl. dependencies per data.id
npm run test:content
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
    "points": [ { "id": "VIEWS", "file": "points_b52_views" } ]
  }
}
```

- `_meta.$schema` binds the document to its schema (validated against `urn:skrot:shared:Meta`).
- `data.id` is the document's identity. It must equal the file name without `.json`, because the client resolves
  files by name through `data/json/index.json`, and it must be unique. References between documents are data.ids.
- Files that held a top-level **array** keep it in `data.items`:
  `{ "_meta": {…}, "data": { "id": "points_b52_views", "items": [ … ] } }`. This is transitional: array lists are
  expected to be split into separate, schema-governed documents later.
- Content types without a schema yet use `urn:skrot:shared:Untyped`, which checks the envelope and `data.id` only.

The game code predates the envelope. `client/js/data_pipeline/ContentEnvelope.js` unwraps every file the JSON pipe
loads (`JsonPipe.loadJsonFromUrl`): game code receives `data` without `id`, or `data.items` for array files, exactly
what it received before. Anything that is not an envelope passes through unchanged.

The envelope was introduced with `tools/content/migrate/to-envelope.mjs` (kept for reference; it skips files that
are already documents). It re-indented each file's original text, so hand formatting survived, and checked that
unwrapping every migrated file gives back the original content.

## Dependencies by data.id

The Resolve Refs stage records, for every document, what it depends on and what uses it:

- **declared** references: string fields a schema marks with `x-ref`. They are checked:
  ```json
  "file":  { "type": "string", "x-ref": "urn:skrot:vehicles:Dynamic" }   // must be the data.id of a Dynamic document
  "model": { "type": "string", "x-ref": true }                           // must be the data.id of any document
  ```
- **implied** references: any other string in `data` that equals another document's `data.id`. Reported, not
  checked, so untyped content is traceable too. When a schema is written, turn the real ones into `x-ref` fields.

Each file in the report has `dependsOn` (`{ id, path, kind, resolved }`) and `usedBy` (`{ id, file, path, kind }`).
The auditor page's **Dependency Trace** shows both as trees for any data.id.

## Launcher and auditor page

Start the server (`npm start`) and open `http://localhost:5006/`. The launcher (root `index.html`) has a button
for the client and one for the **Content Auditor** (`/auditor` → `tools/auditor/`). On the https deployment the
root page still goes straight to the client.

The auditor page traces the run like the Mimir auditor:

- **Toolbar**: Schemas and Data stage buttons with progress (click one to run through that stage), and
  **Step** (next item; with **Batch**: the rest of the current stage), **Auto** (all remaining stages) and **Reset**.
- **Schemas**: grouped Meta / Enums / Fragments / Roots, each schema with index, add, refs, defs and valid boxes.
- **Data Files Audit**: grouped by folder, each file with schema, meta, id, valid and refs boxes (hover a box for its
  detail) and its depends-on / used-by data.ids. Click any id to trace it.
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

## Layout

| Path | What |
|---|---|
| `data/schemas/**/*.schema.json` | Schemas, a sibling of `data/json`. The id is derived from the path under `data/schemas`: `vehicles/Dynamic.schema.json` → `urn:skrot:vehicles:Dynamic`, `_shared/Vec3.schema.json` → `urn:skrot:shared:Vec3`. Don't write `$id` (if you do, it must match). |
| `data/schemas/_shared/` | `Meta` (the `_meta` block), `DataId`, `Untyped` (placeholder document schema) and shared fragments. |
| `tools/content/schemaRegistry.js` | One AJV instance; indexes, classifies, adds and validates schemas step by step; cross-schema `$ref` by URN. |
| `tools/content/audit.js` | `AuditRun` (the staged run: `step()`, `runThrough()`, `snapshot()`) and `runAudit()`. |
| `tools/content/cli/audit.mjs` | CLI wrapper. |
| `tools/content/migrate/` | The one-off envelope migration. |
| `client/js/data_pipeline/ContentEnvelope.js` | Client-side unwrap of documents for the game code. |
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
| `REF_UNRESOLVED` | error | `x-ref` value is not the data.id of any document |
| `REF_WRONG_TYPE` | error | `x-ref` value is the data.id of a document of a different schema |
| `SCHEMA_PARSE` / `SCHEMA_INVALID` / `SCHEMA_ID_MISMATCH` / `SCHEMA_REF_UNRESOLVED` / `SCHEMA_DEF_UNRESOLVED` / `SCHEMA_REF_TARGET_UNKNOWN` | error | Problems in the schemas themselves |

## Adding a schema for a new content type

1. Run `npm run audit:content -- --coverage` and pick a folder.
2. Write `data/schemas/<category>/<Name>.schema.json` as a document schema: `_meta` (`$ref` `urn:skrot:shared:Meta`)
   and `data` with `id` (`$ref` `urn:skrot:shared:DataId`) plus the content's fields. See
   `data/schemas/vehicles/Vehicle.schema.json`. Look at a few real files first, and use the client code that reads
   them as the source of truth for enums (for example, `Dynamic.call` mirrors `jointCalls` in `ControlUtils.js`).
3. Mark the fields that name other documents with `x-ref` (the audit's implied refs for the folder are a good list).
4. Point the files' `_meta.$schema` at the new URN, run the audit, and fix the schema or the content until it's clean.
