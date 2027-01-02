# World: several terrains in one world (archipelago)

The game loads a world (world:World, `world_main` by default) with up to 8 terrain instances, and streams their heights
and ground in chunks. A scenario chooses the world with `terrain`: `true` for the default, or the id of a world.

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

## In the game

- `WorldLoader.js` reads the world and gives the terrain its datasets and instances (`TerrainInstances.js`), the map its
  layers, and the areas their origins.
- A site names its terrain (world:Site `terrain`), and its position and area are in that terrain's frame. The game places
  it at the terrain's first instance; further instances of the same terrain have no sites.
- Scenarios have global positions.

## Scale per terrain and streaming

Each terrain has its own resolution: `width`, `height` and `spacing` in world:TerrainHeights. The world streams in chunks,
so the memory on the GPU is set by the page pool and not by how many terrains there are.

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
    kept on purpose: the sites place their buildings across the whole island with `terrainAt`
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
