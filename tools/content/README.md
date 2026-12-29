# Content schemas & audit

Schema validation and auditing for the JSON content in `data/json`. Modelled on Mimir's `config_data`
pipeline (AJV, JSON Schema 2020-12, URN schema ids, `_meta` envelope) and its auditor flow, cut down to the core:

```
Schemas  Index Schemas → for each group (Meta, Enums, Fragments, Roots): Add → Validate
Content  Index Content (parse + bind) → Validate Content (AJV) → Resolve Refs (keys + x-ref)
```

The run is an `AuditRun` (`tools/content/audit.js`) that can be stepped one item at a time. The CLI, the tests and
the auditor page all execute the same stages; `runAudit()` just runs every stage to the end.

```bash
npm run audit:content                              # whole tree, exit 1 on errors
npm run audit:content -- data/json/assets/controllable   # only report issues under a path
npm run audit:content -- --coverage                # which folders have no schema yet
npm run audit:content -- --json report.json        # machine-readable report (for tools/editors)
npm run test:content
```

## Launcher and auditor page

Start the server (`npm start`) and open `http://localhost:5006/`. The launcher (root `index.html`) has a button
for the client and one for the **Content Auditor** (`/auditor` → `tools/auditor/`). On the https deployment the
root page still goes straight to the client.

The auditor page traces the run like the Mimir auditor:

- **Toolbar**: Schemas and Data stage buttons with progress (click one to run through that stage), and
  **Step** (next item; with **Batch**: the rest of the current stage), **Auto** (all remaining stages) and **Reset**.
- **Schemas**: grouped Meta / Enums / Fragments / Roots, each schema with index, add, refs, defs and valid boxes.
- **Data Files Audit**: grouped by folder, each file with schema, meta, key, valid and refs boxes. Hover a box
  for its detail.
- **Validation Failures** and **Audit Trace**: every issue, and every processed step in order.

The page drives one server-side session through `tools/launcher/routes.js`. The API only answers localhost:

| Endpoint | |
|---|---|
| `GET /api/audit/state` | Snapshot of the session (stages, schema and file reports, issues, trace) |
| `POST /api/audit/step[?batch=1]` | Process one item, or the rest of the current stage |
| `POST /api/audit/run[?through=<stage id>]` | Run through a stage, or to the end |
| `POST /api/audit/reset` | New session (re-reads schemas and content) |
| `GET /api/audit` | One-shot full run, returns the report |

## Layout

| Path | What |
|---|---|
| `data/schemas/**/*.schema.json` | Schemas, a sibling of `data/json`. The id is derived from the path under `data/schemas`: `vehicles/Dynamic.schema.json` → `urn:skrot:vehicles:Dynamic`, `_shared/Vec3.schema.json` → `urn:skrot:shared:Vec3`. Don't write `$id` (if you do, it must match). |
| `data/schemas/bindings.json` | Glob (relative to `data/json`) → schema URN. First match wins. `exclude` skips generated files such as `index.json`. |
| `tools/content/schemaRegistry.js` | One AJV instance; indexes, classifies, adds and validates schemas step by step; cross-schema `$ref` by URN. |
| `tools/content/audit.js` | `AuditRun` (the staged run: `step()`, `runThrough()`, `snapshot()`) and `runAudit()`. |
| `tools/content/cli/audit.mjs` | CLI wrapper. |
| `tools/launcher/` | Launcher styles and the tool API routes mounted in `server.js`. |
| `tools/auditor/` | The auditor page. |
| `tests/content/` | Fixture tree exercising every check. |

The editor server indexes and watches everything under `data/`, including the schemas. It keys its index by the
file name before the first dot, so `Dynamic.schema.json` is indexed as `Dynamic` (format `schema`) and
`bindings.json` as `bindings`. The client only loads JSON assets by name on demand, so the schemas are never loaded
as content, but their names share the index with content files. The audit reports a content file named like a
schema (for example `Dynamic.json`) as `DUPLICATE_KEY`.

## Binding a document to a schema

1. Its own envelope, `{ "_meta": { "$schema": "urn:skrot:..." }, "data": {...} }` (the Mimir style; the schema
   should `$ref` `urn:skrot:shared:Meta`). No existing content uses this yet, because the client reads the
   files as they are.
2. Otherwise, the first matching glob in `data/schemas/bindings.json`.

Unbound files are not errors. They show up as coverage, so schemas can be added one content type at a time.

## Keys and references

A document's **key** is its file basename without `.json`. The client resolves JSON assets by that name
through `data/json/index.json`, so the audit treats keys as globally unique.

Schemas mark string fields that name another document with `x-ref`:

```json
"file":  { "type": "string", "x-ref": "urn:skrot:vehicles:Dynamic" }   // must be a document bound to that schema
"model": { "type": "string", "x-ref": true }                           // must be any existing document
```

## Issue codes

| Code | Severity | Meaning |
|---|---|---|
| `JSON_PARSE` | error | File is not valid JSON |
| `VALIDATION` | error | Document fails its schema (message has the instance path) |
| `SCHEMA_UNKNOWN` | error | Bound to a URN that doesn't exist or failed to compile |
| `DUPLICATE_KEY` | error | Two files share a basename, or a content file takes a name a schema file or `bindings.json` uses |
| `REF_UNRESOLVED` | error | `x-ref` value names no document |
| `REF_WRONG_TYPE` | error | `x-ref` value names a document of a different schema |
| `SCHEMA_PARSE` / `SCHEMA_INVALID` / `SCHEMA_ID_MISMATCH` / `SCHEMA_REF_UNRESOLVED` / `SCHEMA_DEF_UNRESOLVED` / `SCHEMA_REF_TARGET_UNKNOWN` | error | Problems in the schemas themselves |
| `BINDING_CONFLICT` | warning | `_meta.$schema` disagrees with `bindings.json` (`_meta` wins) |
| `BINDING_UNUSED` | warning | A binding glob matches no files |

## Adding a schema for a new content type

1. Run `npm run audit:content -- --coverage` and pick a folder.
2. Write `data/schemas/<category>/<Name>.schema.json`. Look at a few real files first, and use the client
   code that reads them as the source of truth for enums (for example, `Dynamic.call` mirrors `jointCalls` in
   `ControlUtils.js`).
3. Add a binding, run the audit, and fix either the schema or the content until it's clean.
