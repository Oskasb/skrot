# Skrot

A browser game (three.js WebGPU, Ammo physics) of vehicles, ships and characters in one world, with its own editors. Plain
ES modules, no build step locally. Design belongs in JSON with a schema; code implements behaviour that the data names.

## Where things are

| Path | What |
| --- | --- |
| `client/js/` | The game, in six layers. Read `client/js/README.md` before adding a file or import: a test checks the layers |
| `data/json/` | Content: one document per file, `{_meta, data}`, `data.id` = file name |
| `data/json/design/` | Why the content is as it is: intent, reasons, ranges. Not loaded by the game |
| `data/schemas/` | JSON Schema for every document type; `urn:skrot:vehicles:Point` = `vehicles/Point.schema.json` |
| `data/assets/`, `resources/` | What the game loads; the sources it is made from |
| `tools/` | Editors (one folder each) and `tools/content/`: audit, generators, content writes |
| `skrot/html/app.html`, `index.html` | The game's page; the launcher |
| `tests/content/` | All tests |
| `libs/` | three.js and its add-ons, not ours: 1,265 files. Search it only on purpose, by path |

More: content and audit `tools/content/README.md`, stories `tools/story/DESIGN.md`, terrain `tools/world/DESIGN.md`, the
plan for the project `tools/health/PLAN.md`.

## Content: ask, do not open files one by one

A vehicle is hundreds of small files. These put the entries back in place and leave out `_meta`:

```bash
node tools/content/cli/content.mjs show controllable_f14 [--follow 1]   # the document, and what it uses
node tools/content/cli/content.mjs schema game:Weapon                   # fields, units, limits
node tools/content/cli/content.mjs used-by cannon_vulcan                # also: uses, find <text> [--entries]
```

- Look at the schema and the design (`used-by` shows a `design_...`) before changing a document. New content gets a
  design, or joins one: `tools/content/README.md`, Designs. `GUESS` in a design is not a decision.
- Edit the document's own file, or the entry's.
- A list entry with an id is a file: `<parent folder>/<parent id>/<parent id>__<list>_<entry>.json`, and its id is in the
  parent's list. Add and remove both.
- A new field or type goes in the schema first: description, unit, limits. `$refSchema` for ids of other documents.
- Tunable numbers go in content, not in JS constants. Technical ones (pool sizes, buffers) stay in code.
- A new kind of behaviour: a name in the schema's enum, and code that implements it. No logic in JSON.

## Never edit by hand

- `*.generated.js` and `data/schemas/enums/`: change `data/json/enums/enums_master.json`, then `npm run gen:enums`
- `data/json/index.json`, `data/content_bundle.json`: generated and not in git
- `*.chunks/`, `*.tiles/`: cut from the terrain's files (`npm run gen:terrain-chunks`)

Scripts such as `atoll.mjs` and `towerBuilding.mjs` overwrite what was edited in the tools: ask before running one again.

## Checking

```bash
npm run check                                     # audit, enums, tests, health at once: before a commit
node tools/content/cli/audit.mjs <path>           # content only, about 2 s
node --test tests/content/story.test.js           # one test file
npm start                                         # http://localhost:5006: launcher, editors, game. It may already run
```

Say what you could not check, such as how something looks or flies. Do not stop a server you did not start.

## Working here

- Oskar edits content in the tools while you work. Changed files you did not touch may be those edits: leave them,
  and name them before they go into a commit.
- Search our code, not the whole repository: `git grep <text> -- client tools tests`.
- A hobby project in rapid iteration: when work is finished and `npm run check` passes, commit and push to `main` without
  asking. It publishes the site. Messages say what changed for the player or designer, in one plain sentence.
- Comments and documents are in plain words and short. Change the README or DESIGN file with the code it describes.
- Animated light and HUD textures are made on the GPU (WebGPU compute, storage textures), not with canvas 2D.
