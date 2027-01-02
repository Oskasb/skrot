---
name: ship-interior
description: Design rooms aboard the Enterprise (or another vehicle) that the pilot can walk around in, and connect them - measure the model, line up collision boxes with its floors and walls, cut doorways, build stairs, furnish, and prove the pilot can walk there. Use when adding, changing or connecting a location inside a ship (bridge, ready room, hangar, flight deck access), or when the pilot falls through, gets stuck in or walks through something aboard.
---

# Rooms aboard a ship

The model is Mass Effect 3's Normandy: a small ship whose every place has a purpose, that the player gets to know by
walking through it between missions. So:

- **Few rooms, each for one thing.** One thing to look at on entering (the chart table, the windows over the deck).
- **One continuous way.** Rooms are connected by stairs and doors the player walks, without loading or teleporting.
- **The ship is always there.** It sails and rolls while the player is inside; keep windows free of furniture.
- **A way through the middle, about 1.2 m or more**, furniture along the walls. The camera follows behind the pilot and is
  pushed in by walls, so stairs narrower than 1.5 m feel cramped.

## What there is

| | |
|---|---|
| `tools/content/interiors/enterprise.mjs` | **The layout. Edit this**, then run it. |
| `tools/content/interiors/interiorKit.mjs` | What it is made with: `solid`, `room`, `slab`, `flight`, `put`, `opening` |
| `tools/content/interiors/survey.mjs` | Measures the model: levels, plans, sections as PNG |
| `tools/content/interiors/interiorCheck.mjs` | Walks the rooms without the game; compares boxes with what is seen |
| `tools/content/interiors/gameWalk.mjs` | Walks them in the game and takes pictures |
| `tools/content/interiors/shipModels.mjs` | Furniture of a ship's bridge: helm, telegraph, captain's chair, flag locker |
| `points_cvn65_rooms` | A point per room, at the feet: start places (`aboard` in a scenario) and what the checks walk to |

The layout writes `physical_enterprise` (the boxes, each with a `part`), `cvn_65_rooms.glb` (what the ship's model lacks)
and `cvn_65_island_open.glb` (the island with doorways cut; the original stays untouched). Never edit those by hand.

Axes are the ship's, in metres: +Z bow, +X port, so the island is at -X. Decks in the island:

| Floor | Ceiling | |
|---|---|---|
| 21.60 | 25.07 | Flight deck: a lobby and the door to the deck (x -18, z -28.4). **Done** |
| 25.28, 28.95, 32.63 | | Landings of the stairwell only; the island around them is solid but hollow in the model: space for rooms |
| 36.30 | 39.60 | Admiral's floor: **done** |
| 39.84 | 42.76 | Bridge: **done**. The doors to the walkways outside (z -27.6) are shut |
| 43.44 | 46.75 | Air boss: **done** |

The hangar (`cvn_65_hangar.glb`) is not in the ship's model yet, and the hull below the flight deck is solid (`ent_conv_*`).

## Adding a room

1. **Measure.** Look at the pictures; do not guess from camera points.
   ```bash
   node tools/content/interiors/survey.mjs model_enterprise levels --x -42,-5 --z -48,-17
   node tools/content/interiors/survey.mjs model_enterprise plan 41.1 --x -42,-5 --z -48,-17 --out <scratchpad>/plan.png
   node tools/content/interiors/survey.mjs model_enterprise section z -25 --x -42,-5 --y 28,50 --out <scratchpad>/section.png
   ```
   `--physical physical_enterprise` draws the boxes over it. Cut plans about 1.3 m above a floor, where walls are.
2. **Free the space.** Find what fills it: a `solid` in the `island` part, or a hull (`ent_conv_*`). Replace it with boxes
   around the room, so that aircraft still hit the ship. Keep a floor and ceiling under and over it.
3. **Line it up.** Give `room()` the outline of the inner faces, corner by corner; walls stand outside of it. Openings in
   the ship's model need both a door in `room()` and an `opening()`.
4. **Connect it** with `flight()` and landings. A deck is about 3.5 m: two flights of 2.7 m.
5. **Furnish** with `put()` (models: `tools/content/props/towerModels.mjs`, `shipModels.mjs`). Flat things and what hangs on a wall: `solid: false`.
6. **Add its point** to `points_cvn65_rooms` (id `ROOM_...`), on free floor.
   The toolbar of the vehicle tool (`/tools/vehicles/`) then has a button that puts the pilot there. Places on the flight
   deck are in `points_cvn65_deck` (id `DECK_...`). The checks below stop at a small part of it outside the island's
   door (boxes of the part `deck`): the deck itself is a hull, which they do not know.
7. **Run and check**, until all of it is right:
   ```bash
   node tools/content/interiors/enterprise.mjs && node tools/content/interiors/interiorCheck.mjs vehicle_enterprise --draw <scratchpad>
   node --test tests/content/interiorRooms.test.js
   npm run audit:content
   node tools/content/interiors/gameWalk.mjs <scratchpad>/walk        # needs npm start
   ```
   Look at the plans and at the pictures of the game. "Walks through" at console height is a monitor leaning over its
   console; anything else on that list is a wall without a box.

## What goes wrong

- **The pilot** is 1.85 m tall and 0.6 m wide and steps up 0.35 m. The narrowest doorway so far is 1.05 m.
- **Stairs are a ramp** to walk on, through the middle of the steps, 45 degrees at most.
- **Only boxes with a `part` stay out of the ship's inertia.** Without it a box at the top of the island changes how the
  ship rolls, and with that every take-off and landing.
- **Walls are 0.2 m thick or more**, also where the seen one is thin.
- **A wall of the ship's model is seen from both sides.** Give a new room its own face a few cm in front of it.
- **A change to the hulls** is also a change for aircraft: start `scenario_solo_f14` and look at the launch.
- **Scripted Chrome** needs `--disable-features=AutofillAiWalletPrivatePasses` (gameWalk.mjs has it).
