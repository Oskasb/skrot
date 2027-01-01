# The structure of the client code

Six layers, lowest first. A file imports from its own layer and the ones below it, never from one above, and no files
import each other in a loop. `tests/content/clientLayers.test.js` checks both.

| Layer | Where | What it is |
| --- | --- | --- |
| core | `application/MATH.js`, `ENUMS*.js`, `event/` | Maths, names and the event bus. Knows nothing else. |
| data | `data_pipeline/`, `application/load/`, `setup/`, `utils/` | Documents, assets, settings, storage, pools and plain helpers. |
| engine | `3d/`, `application/physics/`, `application/debug/` | Drawing, terrain, water, effects, models and the physics world. |
| ui | `application/ui/` | Widgets, maps, menus and input. |
| game | `game/` | Pieces, controls, weapons, characters, sites, forests, scenarios. |
| startup | `startup/`, `Client.js` | Puts the parts together. Nothing below may import it. |

When a lower layer needs something from a higher one:

- **The player, the world, the camera controls, a reset:** `application/utils/GameUtils.js`. The startup code sets them.
- **An object of a class further up:** `poolFetch('<name>')`. `startup/GamePools.js` lists the classes.
- **Something that happens further up:** an event (`application/event/evt.js`), or a callback passed in by the caller.
- **A rule both sides use** (`EngineEnvelope.js`, `LandingRunway.js`): a file of its own in `application/utils/`.

The game and the tools start the engine the same way, with `startup/Engine.js`.
