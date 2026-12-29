# Content schemas & audit

Schema validation and auditing for the JSON content in `data/json`. Modelled on Mimir's `config_data`
pipeline (AJV, JSON Schema 2020-12, URN schema ids, `_meta` envelope), cut down to the core loop:

```
index files → bind to schema → validate (AJV) → cross-file checks → report
```

```bash
npm run audit:content                              # whole tree, exit 1 on errors
npm run audit:content -- data/json/assets/controllable   # only report issues under a path
npm run audit:content -- --coverage                # which folders have no schema yet
npm run audit:content -- --json report.json        # machine-readable report (for tools/editors)
npm run test:content
```

## Layout

| Path | What |
|---|---|
| `schemas/**/*.schema.json` | Schemas. The id is derived from the path: `schemas/vehicles/Dynamic.schema.json` → `urn:skrot:vehicles:Dynamic`, `schemas/_shared/Vec3.schema.json` → `urn:skrot:shared:Vec3`. Don't write `$id` (if you do, it must match). |
| `schemas/bindings.json` | Glob (relative to `data/json`) → schema URN. First match wins. `exclude` skips generated files such as `index.json`. |
| `tools/content/schemaRegistry.js` | Loads all schemas into one AJV instance; cross-schema `$ref` by URN. |
| `tools/content/audit.js` | `runAudit()`: the audit loop. Returns `{ ok, summary, issues, files }`. |
| `tools/content/cli/audit.mjs` | CLI wrapper. |
| `tests/content/` | Fixture tree exercising every check. |

Schemas live outside `data/` on purpose: the editor server indexes and watches everything under `data/`.

## Binding a document to a schema

1. Its own envelope, `{ "_meta": { "$schema": "urn:skrot:..." }, "data": {...} }` (the Mimir style; the schema
   should `$ref` `urn:skrot:shared:Meta`). No existing content uses this yet, because the client reads the
   files as they are.
2. Otherwise, the first matching glob in `schemas/bindings.json`.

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
| `DUPLICATE_KEY` | error | Two files share a basename |
| `REF_UNRESOLVED` | error | `x-ref` value names no document |
| `REF_WRONG_TYPE` | error | `x-ref` value names a document of a different schema |
| `SCHEMA_PARSE` / `SCHEMA_INVALID` / `SCHEMA_ID_MISMATCH` / `SCHEMA_REF_TARGET_UNKNOWN` | error | Problems in the schemas themselves |
| `BINDING_CONFLICT` | warning | `_meta.$schema` disagrees with `bindings.json` (`_meta` wins) |
| `BINDING_UNUSED` | warning | A binding glob matches no files |

## Adding a schema for a new content type

1. Run `npm run audit:content -- --coverage` and pick a folder.
2. Write `schemas/<category>/<Name>.schema.json`. Look at a few real files first, and use the client
   code that reads them as the source of truth for enums (for example, `Dynamic.call` mirrors `jointCalls` in
   `ControlUtils.js`).
3. Add a binding, run the audit, and fix either the schema or the content until it's clean.
