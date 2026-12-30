# World: several terrains in one world (archipelago)

Status: tooling and data design. The game still loads the single terrain as before; integration is a later step
(see the plan at the end).

## Data

**world:World** (`data/json/assets/world/world_main.json`): the ocean and the terrains placed on it.

```json
{ "id": "world_main", "ocean": "ocean_default",
  "terrains": [
    { "id": "main",      "terrain": "terrain_w01_20", "origin": [0, 0] },
    { "id": "copy_east", "terrain": "terrain_w01_20", "origin": [30720, 0] } ] }
```

**world:Terrain** (`data/json/assets/world/terrain/terrain_w01_20.json`): one terrain dataset, everything authored on
that island, in the terrain's local frame:

| field | what |
|---|---|
| `heights` | world:TerrainHeights descriptor of the height grid (`heights_w01_20.r32`, 2048², 10 m) |
| `ground` | ground map image (`terrainmap_w01_20.png`, 4096², R biome, G vegetation, B paved) |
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
- **Duplicate data** gives an instance a dataset of its own: the height grid and ground map (runtime files in `data/`
  and the terrain tool's base layers in `resources/`) and the heights and roads documents are copied under a new key
  (`terrain_<key>`, `terrain_heights_<key>`, `terrain_roads_<key>`, `heights_<key>.r32`, `terrainmap_<key>.png`).
  It costs about 50 MB of files per terrain, so it is a separate, explicit step. Sites stay shared documents; a site
  meant to differ per island gets its own document.

The first test case is `copy_east`: a second instance of `terrain_w01_20` 10 km east of the main island (origin
x 30 720 m, the island spans 0 - 20 470 m).

## Game integration (later)

What assumes one terrain at (0, 0) today, and the change each needs:

1. **ComputeTerrain** is a module singleton (one height array, ground map, textures, world box at 0..20470). Per
   instance: its own height and ground textures and an origin uniform; the shaders' global UV
   `x / 20480 + 1/4096` becomes `(x - origin.x) / 20480 + 1/4096` per terrain. The instanced LOD tiles either draw per
   terrain (clipped to its box, ocean floor outside) or sample a texture array indexed by the terrain under the tile.
2. **Physics**: the Ammo heightfield buffer and shape are module singletons (`AmmoFunctions.js`), and the body is
   placed at the map centre. One heightfield body per instance, centred at `origin + extent / 2`; bodies of distant
   terrains can be created on approach.
3. **Height and ground queries** (`terrainAt`, `groundAt`, `terrainHeightAtNode`, and the legacy `ThreeAPI.terrainAt`
   path): a dispatcher finds the instance covering (x, z), subtracts its origin and queries that terrain; outside every
   terrain it answers ocean floor. Every caller (plants, forests, sites, camera, cursors, physics probes) goes through
   it.
4. **Ocean depth and shore foam** sample the terrain height texture; with several terrains they sample the terrain
   under the fragment (or a coarse world depth map baked from all instances).
5. **Sites**: a site's position is local to the terrain whose roads document lists it; activation places it at the
   instance origin, once per instance.
6. **Vegetation and forests** already follow the camera; their placement only needs the dispatching queries.
7. **Minimap / worldmap** sizes (20 480 m) come from the world bounds instead.
8. **Terrain tool**: edits one dataset at a time, chosen from the world (it already works in local coordinates once its
   hard-coded `terrain_roads_w01_20` / `terrain_heights_w01_20` names come from the selected world:Terrain).
9. **Scenarios** keep global positions; `"terrain": true` becomes the world to load.
