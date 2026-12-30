# resources

Source files for the game's assets: what artists and tools work from, not what the game loads.

`data/` holds only what the client loads at runtime (JSON content, `.glb` models, `.png` images, `.r32` height
grids). Everything else — FBX models and animations, OBJ exports, reference images — lives here, at the same relative
path as the runtime file it produces:

    resources/assets/models/trees/tree_1.FBX   ->   data/assets/models/trees/tree_1.glb

Nothing under `resources/` is indexed by the editor server (`data/json/index.json`) or served to the client by name.
When you export a new runtime file, put the source here and the export in `data/`.
