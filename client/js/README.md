# The structure of the client code

Six layers, lowest first. A file imports from its own layer and the ones below it, never from one above, and no files
import each other in a loop. `tests/content/clientLayers.test.js` checks both.

| Layer | Where | What it is |
| --- | --- | --- |
| core | `application/MATH.js`, `ENUMS*.js`, `event/` | Maths, names and the event bus. Knows nothing else. |
| data | `data_pipeline/`, `application/load/`, `setup/`, `utils/` | Documents, assets, settings, storage, pools and plain helpers. |
| engine | `3d/`, `application/physics/`, `application/debug/`, `application/audio/` | Drawing, terrain, water, effects, models, the physics world and a reusable Web Audio engine. The audio engine imports no Skrot modules. |
| ui | `application/ui/` | Widgets, maps, menus and input. |
| game | `game/` | Pieces, controls, weapons, characters, sites, forests, scenarios. |
| startup | `startup/`, `Client.js` | Puts the parts together. Nothing below may import it. |

When a lower layer needs something from a higher one:

- **The player, the world, the camera controls, a reset:** `application/utils/GameUtils.js`. The startup code sets them.
- **An object of a class further up:** `poolFetch('<name>')`. `startup/GamePools.js` lists the classes.
- **Something that happens further up:** an event (`application/event/evt.js`), or a callback passed in by the caller.
- **A rule both sides use** (`EngineEnvelope.js`, `LandingRunway.js`): a file of its own in `application/utils/`.

The game and the tools start the engine the same way, with `startup/Engine.js`.

Where to find the most used parts:

- **Scene, camera, renderer, world systems:** `3d/three/ThreeContext.js`. `3d/three/ThreeAPI.js` creates them and draws
  the frames; only the pages and `game/world/WorldTerrain.js` need it.
- **Something to run every frame:** `application/utils/FrameCallbacks.js`.
- **Terrain** (`3d/three/terrain/`): heights and ground at a position `TerrainData.js`, loading `TerrainLoader.js`,
  drawing `ComputeTerrain.js` with the shader parts in `TerrainNodes.js`, editing `TerrainEditing.js`.
- **Areas** (`game/world/areas/`): which named site or terrain area the player is in. `AreaFinder.js` looks it up by
  outline, `AreaSystem.js` follows the player, and the minimap and the banner read `application/utils/CurrentArea.js`.
  Outlines are drawn in the terrain tool (Areas) and saved in the `world:Site` and `world:TerrainAreas` documents.
- **Target and flight modes** (`game/player/`): `TargetSelection.js` has the vehicle the player has selected
  (`getSelectedTarget`), `FlightModes.js` what Landing, Cruise, Hunt and Dogfight set,
  `HuntView.js` the narrower view, `HuntPilot.js` what flies to the target and softens the stick (`piece.assist`). Their numbers are in `flight_assist.json` (`FlightAssist.js`).
  Markers over the world, also those of a story: `application/ui/dom/DomMarkers.js`.
- **Stories** (`game/story/`): missions as data. `StoryRunner.js` plays a `story:Narrative` in its scenario:
  `StoryMachine.js` has its states and triggers, `StoryCharacter.js` and `StoryAircraft.js` are the actors, `StoryCargo.js`
  and `StoryTargets.js` what is carried and shot at, `CrashWatch.js` and `StoryCamera.js` what their names say, and `application/ui/dom/DomStory.js` is what the player sees. `GameWorld`
  starts one (`startStory`). The three layers of a story and its tool: `tools/story/DESIGN.md`.
- **In the hands of a character** (`game/characters/`): `HeldObject.js` bends the arms to a crate or gun, `HandGun.js`
  aims it at the middle of the view and fires it with the `WeaponCannon` of the vehicles.
- **Cars:** `application/physics/WheelDrive.js` turns the wheels (engine, brakes, steering) of a vehicle whose
  `physics:PhysicalBody` has a `drive`. Aircraft only roll on theirs, and the Sherman is still pushed like one.
- **Physics** (`application/physics/`): the rest of the code calls `window.AmmoAPI` (`AmmoAPI.js`), which uses
  `AmmoWorld.js` (steps, contacts), `AmmoBodies.js`, `AmmoTerrain.js`, `AmmoForces.js` and `AmmoRaycast.js`.
