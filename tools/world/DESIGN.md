# World: several terrains in one world (archipelago)

Status: tooling and data design. The game still loads the single terrain as before; integration is a later step
(see the plan at the end).

## Data

**world:World** (`data/json/assets/world/world_main.json`): the ocean and the terrains placed on it.

```json
{ "id": "world_main", "ocean": "ocean_default",
  "terrains": [
    { "id": "main",      "terrain": "terrain_w01_20", "origin": [0, 0] },
    { "id": "atoll",     "terrain": "terrain_atoll",  "origin": [30720, 5120] } ] }
```

**world:Terrain** (`data/json/assets/world/terrain/terrain_w01_20.json`): one terrain dataset, everything authored on
that island, in the terrain's local frame:

| field | what |
|---|---|
| `heights` | world:TerrainHeights descriptor of the height grid (`heights_w01_20.r32`, 2048², 10 m) |
| `ground` | ground map image (`terrainmap_w01_20.png`, 8192², 2.5 m, R biome, G vegetation, B paved) |
| `roads` | world:TerrainRoads: road splines, runway surfaces, the sites on the island |

## Frames

- A terrain's local frame: x and z from 0 to its extent, `(width - 1) * spacing` (20 470 m today); heights in metres
  above sea level (not offset by placement).
- An instance maps local to global: `global = origin + local` on x and z. Origins are multiples of the height spacing
  so the grids of neighbouring terrains line up.
- Everything inside a dataset stays local: road nodes, runway surfaces (ground-map texels), and the positions of the
  sites the roads document lists. The existing terrain sits at origin (0, 0), so its local frame is the global frame
  and no existing data changes.

## Copies

- **Add copy** (World editor) places another instance of the same dataset: the island, its runways and its sites
  appear again at the new origin. Editing the dataset changes every instance of it.
- **Amber Atoll** (`terrain_atoll`) is generated: `node tools/content/terrain/atoll.mjs` makes its heights, ground map,
  buildings, sites and areas from the design numbers at the top of the file. Running it again (`--force`) replaces
  edits made in the tools.
- **Forests**: a terrain can name its own (world:Terrain `forest`); the atoll has `forest_palms`, whose `ground` says
  where palms grow. Their models come from `tools/content/props/palmTrees.mjs`.
- **Duplicate data** gives an instance a dataset of its own: the height grid and ground map (runtime files in `data/`
  and the terrain tool's base layers in `resources/`) and the heights and roads documents are copied under a new key
  (`terrain_<key>`, `terrain_heights_<key>`, `terrain_roads_<key>`, `heights_<key>.r32`, `terrainmap_<key>.png`).
  It costs about 50 MB of files per terrain, so it is a separate, explicit step. Sites stay shared documents; a site
  meant to differ per island gets its own document.

The first test case is `copy_east`: a second instance of `terrain_w01_20` 10 km east of the main island (origin
x 30 720 m, the island spans 0 - 20 470 m).

## Game integration (later)

What assumes one terrain at (0, 0) today, and the change each needs:

1. **The terrain** (`3d/three/terrain/TerrainData.js`, drawn by `ComputeTerrain.js`) is a module singleton (one height array, ground map, textures, world box at 0..20470). Per
   instance: its own height and ground textures and an origin uniform; the shaders' global UV
   `x / 20480 + 1/4096` becomes `(x - origin.x) / 20480 + 1/4096` per terrain. The instanced LOD tiles either draw per
   terrain (clipped to its box, ocean floor outside) or sample a texture array indexed by the terrain under the tile.
2. **Physics**: the Ammo heightfield buffer and shape are module singletons (`AmmoTerrain.js`), and the body is
   placed at the map centre. One heightfield body per instance, centred at `origin + extent / 2`; bodies of distant
   terrains can be created on approach.
3. **Height and ground queries** (`terrainAt`, `groundAt`, `terrainHeightAtNode`, all in
   `TerrainData.js`): a dispatcher finds the instance covering (x, z), subtracts its origin and queries that terrain; outside every
   terrain it answers ocean floor. Every caller (plants, forests, sites, camera, cursors, physics probes) goes through
   it.
4. **Ocean depth and shore foam** sample the terrain height texture; with several terrains they sample the terrain
   under the fragment (or a coarse world depth map baked from all instances).
5. **Sites** (done): a site names its terrain (world:Site `terrain`), and its position and area are in that terrain's
   frame. The game places it at the terrain's first instance; further instances of the same terrain have no sites.
6. **Vegetation and forests** already follow the camera; their placement only needs the dispatching queries.
7. **Minimap / worldmap** sizes (20 480 m) come from the world bounds instead.
8. **Terrain tool**: edits one dataset at a time, chosen from the world (it already works in local coordinates once its
   hard-coded `terrain_roads_w01_20` / `terrain_heights_w01_20` names come from the selected world:Terrain).
9. **Scenarios** keep global positions; `"terrain": true` becomes the world to load.

## Scale per terrain and streaming

Status: steps 1 to 6 are done.

What was built, and where it differs from the proposal below:

- `client/js/3d/three/terrain/TerrainChunks.js`: the pure layout, cut, chunk file format, CPU lookup and ground page
  cut. Node and the client share it.
- `tools/content/terrainChunks.js` with `npm run gen:terrain-chunks` (`--check` reports stale files) writes every
  streaming file. Saving an `.r32` or a ground PNG under data/assets through the content API regenerates the files
  cut from it; only changed files are rewritten:
  - height chunks: `<heights>.chunks/<level>_<x>_<z>.hchunk` (world:TerrainHeights `chunks`);
  - ground chunks: `<ground>.chunks/<level>_<x>_<z>.gchunk`, the chunk's ground page zlib-compressed (world:Terrain
    `groundChunks`; 22 MB for the main island against the 17 MB PNG);
  - map tiles are not cut but photographed (below).
- Files are one per chunk or tile, not packs. The server has no Range support, and separate files keep git diffs to
  what an edit changed. The content index skips `.chunks` and `.tiles` folders (generated, found by path).
- `TerrainResidency.js` (pure, tested in node) decides which chunks hold pages:
  - The coarsest `config_render terrainLod.pinnedLevels` levels of every dataset load first and stay.
  - Other chunks are wanted within `streamRadius` chunk sides of the camera at every level, nearest first. The
    camera height counts as distance.
  - A full pool evicts the least recently wanted page.
  - The page table maps every chunk to page * 8 + level of the nearest loaded chunk covering it (itself or an
    ancestor), so a lookup is one table read and never finds a hole.
- `TerrainPages.js`: the pool of `terrainLod.pagePool` pages (default and maximum 256). Each page has its heights in a
  storage buffer and its 260 x 260 RGBA ground tile in the same layer of a texture array. 256 is WebGPU's default
  layer limit, about 88 MB on the GPU. Up to 6 chunks are cut per frame, and uploads are partial (buffer ranges,
  texture layers, the used part of the table).
- The ground map has 4 texels per height cell (a map of another size is scaled to that) and one level more than the
  heights. The pool runs on the ground's pyramid (`groundLevels`): level 0 is the map itself, in chunks of 640 m whose
  pages hold ground only; level l + 1 is height level l. Level 0 loads within `terrainLod.groundRadius` of its chunk
  sides (2.5: 1600 m), so the finer map costs no GPU memory: some 80 of the 256 pages are wanted at once. Each coarser
  ground texel is the most paved of the four it covers, so roads and painted lines do not break up at a distance.
  `groundAt` reads the ground at half resolution, in the game and the tools: whether a tree stands must not depend on
  how near the camera has been.
- A world holds up to 8 datasets of any size and spacing.
- Page sources in the game:
  - Ground pages are fetched from the ground chunk files and inflated, a few at a time. The game no longer loads
    the ground PNG or keeps a CPU copy of it; `groundAt` reads the loaded ground pages (its callers are vegetation,
    plants and forests near the camera).
  - Height pages are cut from a full CPU height grid per dataset, built from the level 0 chunk files. That grid is
    kept on purpose, unlike the proposal: the sites place their buildings across the whole island with `terrainAt`
    when the terrain loads, and physics probes (bullets) reach beyond the streamed area, so both need exact heights
    everywhere. It is 16 MB for a 2048^2 terrain; the coarser height chunk files are what a future CPU streaming would
    read.
- Physics (`TerrainPhysics.js`): a heightfield body per level 0 chunk (1280 m on the main island), made within 250 m
  of any physics probe (active pieces, bullets, characters, and the camera for pieces parked in view) and removed after
  15 s without one. Instances of a dataset share each chunk's shape, freed with its last body. This replaces one
  2048^2 heightfield per instance.
- The terrain tool still loads the whole `.r32` and ground PNG (`setTerrainGridSource(true)`), so edits and saves stay
  exact (an 8192² map is 256 MB in memory; the tool holds two, and hashes of what is on disk). A stroke re-cuts only the loaded pages that read the edited texels, for heights and ground.
- The map's tiles are photographs of the world (`tools/worldmap`, `<map>.tiles/<level>_<x>_<y>.webp`, 2.5 m per pixel): the page
  loads the saved world, draws it from above square by square and posts the pyramid to `/api/content/map-tiles`
  (`writeMapTiles`), which rewrites only the tiles that changed. The terrain tool runs it in a corner frame after a save
  of heights, ground or roads; after edits in other tools, open the page and press "Make the map".
- Maps (`MapProjection.js`): each terrain layer draws its single coarsest tile under the tiles of the level that
  matches its size on screen, only those in view, so the browser loads only those images.
  The world map can zoom out until the world's bounds (all its terrains) fit. `MAP_REFERENCE_SIZE` is only the zoom
  scale now.
- Non-square height grids work everywhere now (the physics chunks are square heightfields of 129^2 samples each).
- The `1/4096` constants in the ground UV code are pixel offsets into the 8 x 8 ground tile texture atlas, not the
  ground map; they stay.


Goal: each terrain picks its own resolution (a large low-resolution terrain, a small high-resolution one) from data,
and the world streams in chunks so memory and bandwidth stay bounded however many terrains it has.

### What locks the scale today

`world:TerrainHeights` already has `width`, `height` and `spacing` per dataset. The runtime ignores them after the
first dataset:

- `TerrainLoader.js` takes `TILE_SIZE`, `width` and `height` from dataset 0. Any dataset that differs is
  loaded as sea (with an error).
- The height and ground textures are a 2 x 2 atlas of equal tiles (`atlasUv`). One `MAP_TEXELS_SIDE` and
  `DATASET_TEXELS` serve every dataset, and `terrainInstanceExtent` is one uniform for all instances.
- The tile vertex shader snaps to a `TILE_SIZE` grid and reads exactly one texel (`heightBuffer[z * side + x]`), so
  vertex spacing equals height spacing.
- The ground map is fixed at 2 texels per height texel. The UV maths hard-codes `1/4096`.
- The CPU queries (`terrainAt` and `groundAt`) use one global `terrainParams.unitScale` and `tx_width`.
- `MAP_REFERENCE_SIZE` (20 480 m) sets the zoom scale of the minimap and world map.

### What a terrain costs today (one 2048^2 / 4096^2 dataset, all loaded at start)

| copy | size |
|---|---|
| `.r32` download, Float32 source, height array, GPU height buffer | 4 x 16 MB |
| RGB-encoded height canvas, its ImageData, GPU height texture | 3 x 16 MB |
| ground PNG download (9.6 MB), decoded canvas, ImageData, GPU texture | 3 x 64 MB |
| Ammo heightfield copy | 16 MB |
| world map PNG | 32 MB |

That is roughly 350 MB per dataset, and it grows linearly with the number of datasets. There is also a hard limit of
4 datasets, from the 8192-texel atlas.

### Proposal: chunk pyramid + page pool

**Data (offline, a pipeline step).** The `.r32` grid and the ground PNG stay the editable source. They are what the
terrain tool edits. An export step cuts each dataset into a quadtree pyramid of fixed-size chunks:

- **Height chunks:** 128 x 128 texels, plus a 1-texel border so bilinear filtering and normals need no neighbour.
  Stored as 16-bit, scaled to the chunk's min and max, which gives centimetre steps. About 33 KB raw per chunk.
- **Levels:** level 0 is the full resolution. Each coarser level halves the resolution, down to one chunk for the
  whole terrain. A 2048^2 grid gives 16^2 + 8^2 + 4^2 + 2^2 + 1 = 341 chunks.
- **Ground chunks:** 256 x 256 per level-0 height chunk (the same 2:1 ratio), with the same pyramid.
- **Map image:** the same pyramid, or the coarsest ground level plus a palette.
- **Descriptor:** `world:TerrainHeights` gets `chunks: { size, levels, format, path }`. Width, height and spacing stay
  per dataset, and that is the scale control. `spacing: 40` with 2048^2 is an 82 km low-res terrain; `spacing: 2.5`
  with 1024^2 is a 2.5 km high-res one. No instance-level scale: roads, runways and sites are authored in the
  terrain's local metres, so the scale belongs to the dataset.

**Runtime.**

- **Page pool.** A fixed GPU pool of pages, for example 256 height pages of 130^2 floats (about 17 MB) and a ground
  texture array of 256 x 256^2 layers (64 MB, or fewer layers). The atlas goes away, so datasets of any size and
  spacing coexist, and the 4-dataset limit goes with it.
- **Page table.** A small storage buffer, per terrain instance per level, maps chunk to page slot. A missing chunk
  falls back to the nearest resident coarser level, so there are never holes, only blur until the chunk arrives.
- **Instance data.** Per instance: `origin`, `extent`, `spacing`, the base of its page table and its level count.
  `worldToTerrainLocal` uses each instance's own extent.
- **Vertex heights.** The tiles sample heights bilinearly at the vertex's world position in that terrain's page,
  instead of reading one texel. Vertex density then no longer has to equal data density. Ring 0 uses the spacing of
  the terrain under the camera. Coarser terrains are oversampled, which is harmless.
- **Shading.** Normals, AO, the shoreline and the ocean depth read the same pages. The RGB-encoded height canvas goes
  away.
- **Streaming policy:**
  - The coarsest one or two levels of every terrain in the world are always resident. That is a few hundred KB per
    terrain, so the whole archipelago is visible from the first frame.
  - Around the camera, chunks are requested by distance. The level is chosen so that texels per pixel stay about 1.
    The rings follow the existing tile LOD layers.
  - Loads go through a small concurrent fetch queue. Eviction is least recently used.
- **CPU queries.** `terrainAt` and `groundAt` read CPU copies of the resident chunks (finest resident level). Only
  the chunks near the camera and the active pieces are kept.
- **Physics.** A heightfield per level-0 chunk (130^2), created around the active pieces through the existing
  `PhysicsLodGrid` and dropped when they leave. This replaces one 2048^2 heightfield per instance.

**Budget.** It is fixed by the pool size, not by the world: about 100 MB on the GPU and a similar amount on the CPU,
for any number of terrains. Startup downloads the coarse levels plus the ring around the spawn point, a few MB,
instead of about 60 MB per dataset.

**Seams.** Terrains in an archipelago are separated by sea, so neighbouring terrains of different spacing never share
an edge. Within one terrain, chunk borders share the border texel, and coarse fallbacks only blur. Touching terrains
of different spacing would need skirts; that is left out unless wanted.

### Order of work

1. **Exporter.** A node script cuts `.r32` and the ground PNG into the chunk pyramid. Add the descriptor field and
   the schema change. The terrain tool runs it on save.
2. **Height pages.** Page pool, page table and per-instance uniforms. The tiles, normals, AO and ocean switch from
   the atlas to bilinear page lookups. Load all levels at first (no eviction) so this step only changes the lookup.
   **Per-terrain scale works after this step.**
3. **Streaming.** Distance-based requests, the fetch queue and LRU eviction. The coarse levels are always resident.
4. **Ground pages.** The same treatment for the ground map. The `1/4096` constants go.
5. **Physics chunks** via `PhysicsLodGrid`. CPU queries read resident chunks.
6. **Maps.** The minimap and world map take their extent from the world bounds and use the map tiles.
   `MAP_REFERENCE_SIZE` becomes a zoom constant only.

A shortcut exists if scale is needed before streaming: in the current design, give each dataset its own offset, side
and spacing in the flat height buffer, sample bilinearly, and resample the ground maps to one size at load. That is
about a third of step 2's work, but memory stays at about 350 MB per dataset, and the shortcut is thrown away when
pages land.
