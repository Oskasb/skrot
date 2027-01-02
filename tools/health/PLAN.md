# Plan: a project that is easy to design and build in with Claude

The aim: design is data with a schema, next to the content it is about, and Claude finds what it needs without
reading the project again. Measured 2027-01-02; the numbers live in `goals.json`, not here.

```bash
npm run health                          # every number against its goal, and the next step
npm run health -- --details longFiles   # what a number is made of
npm run check                           # audit, enums, tests and health together: before every commit
npm run health -- --record              # keep what was gained: limits only move for the better
npm run health:sessions                 # what Claude's sessions cost, per week (from the logs on this computer)
```

**A step is done when all its numbers are at their goal and all its boxes are ticked**; `npm run health` says so. To
carry on with the plan, type `/improve`: it takes one slice of the next step, checks it and records the gain.

## Resume here

Paused 2027-01-02 at `daf1dcf9`: M0 to M3 are done, M4 is next. Take out of this list what is done.

Next slices, in this order:

1. **M4 atoll**: start from `DESIGN` and `VILLAGES` in `tools/content/terrain/atoll.mjs`. `design_amber_atoll` already has the
   intent; the document adds the numbers. Do not run the script without asking: it overwrites edits.
2. **M4 airport tower**: `towerBuilding.mjs`, the same way and with the same care.
3. **M4 campaign**: `tools/story/CAMPAIGN.md` as `design:Campaign`.
4. **M5, M6**: with the next real job of each kind, as they say.

Waits for Oskar. Ask, do not decide:

- The designs in `data/json/design` are guesses (`DRAFT`). Their open questions are in `questions`, e.g. whether the Phoenix seeks
  its target, and whether the J 29 and J 35 get guns of their own.
- Materials with `color` as a list: the code ignores it and they stay white. All say white but
  `material_sherman_track` (0.9). Write r, g, b (the tracks get slightly darker), or take the field out?
- Fields nothing reads: `NOT READ` and "Not read" in the schemas (`git grep -i "not read" data/schemas`). Remove them from
  schemas and content? List them first.
- M6: `longestFile` has the goal 1000, but `ENUMS.js` (1443 lines) and `MATH.js` (1210) may stay as they are. Leave them out of the
  measure, or split them?

Not checked: the last 300 m of the hunt in the game (it was watched down to 386 m, and the test covers the rest).

## M0 Foundation holds

- [x] `CLAUDE.md`, search without `libs/`, and a content audit when Claude finishes a turn that leaves changed content
- [x] `content.mjs`: documents with their entries in place, dependencies, schemas
- [x] The site is published only when the audit and the tests pass

## M1 Clear the ground

First, because it makes the next step smaller: without the old content 73 of the 186 schemas go, and the described
fields rise from 29% to 56%. 1,711 of the unreached documents were in folders of the old game, and no
document that is used refers to them.

- [x] The old RPG content (`data/json/game`: items, stats, abilities, armour, actors; 903 documents) is not wanted for the campaign, and is removed with its schemas
- [x] The other old folders, `ui` without `ui/config`, `threedata`, `effects`, `physics` and `world` (814 documents), are removed too
- [x] The game and the editors load as before, without failed loads
- [x] Remove the schemas nothing used any more
- [x] What was left unreached under `assets` is removed (133 documents), but for the F-14's wing-sweep lever and the catapult controls, which may be connected later. `modules_tomcat_cockpit` stays for the four light systems the F-14's light texture uses
- [x] Solve the 9 audit warnings: B-52, PV 9031 and J 35 used names they did not define
- [x] `tools/world/DESIGN.md` says what is true today; the finished proposal is in git (`553499c8`)

## M2 Schemas explain the content

A described field saves Claude from reading the code to learn what a number does. Order: what is tuned most.

- [x] Weapons, vehicle dynamics, controls and inputs, propulsion and surfaces: meaning, unit, limits
- [x] Pieces, physical bodies
- [x] Piece UI and UI elements
- [x] Materials, light textures and effects
- [x] Remove the "Generated from" comment of a schema only when all its fields were checked against the code that reads them

Limits come from what the code can take, not from the lowest and highest value in use.

## M3 The numbers of the flight modes are content, with their intent

- [x] `game:FlightAssist` (`flight_assist.json`): modes, hunt, view, soft stick and choice of targets, with units and limits. `game:Boarding` the same for getting in and out
- [x] `HuntPilot.js`, `HuntView.js`, `FlightModes.js`, `TargetSelection.js` and `VehicleBoarding.js` read them, same values as before
- [x] The intent is in `design_flight_modes` and `design_boarding`, with ranges `designs.test.js` checks
- [x] A test without the game: the hunt settles at its place behind the target (`flightAssist.test.js`)
- [x] Decided: no generator from design to content (`gen:design`). It would copy numbers from one document to another. The
      design gives the intent and the range, the content the value, and a test holds them together. Nothing is written twice

Rules:

1. **Behaviour is written by hand.** Data names a behaviour and sets it up, as `StoryRunner.js` does with triggers.
2. **Every number has one owner**: the content. What a script made once is owned by the tools from then on.
3. **Intent stands beside the numbers** in the design, as `balance` in `story:Details`.
4. A number that is technical (a pool size, a buffer) stays in the code.

## M4 Designs for worlds, buildings and the campaign

- [ ] Atoll: the design numbers in `atoll.mjs` become a document. Seeded: making it again must not overwrite edits made in the terrain tool without being told to
- [ ] Airport tower: the same for `towerBuilding.mjs`
- [ ] Campaign: `tools/story/CAMPAIGN.md` becomes `design:Campaign` (chapters, missions, front, endings), checked like `storyChecks.js` checks a story
- [x] Publish no design documents with the site, unless the game reads them
- [x] The intent behind what there is: `data/json/design`, a first version by Claude (`tools/content/README.md`, Designs)
- [ ] Oskar reads the designs: confirms or changes each, answers its questions, sets `status` to APPROVED

## M5 Skills for the jobs that come back

Write each while doing the job for real, not before.

- [ ] Add a vehicle
- [ ] Add a weapon
- [ ] Add a mission: concept, details, narrative

## M6 Files small enough to read whole

Split a file when there is work in it anyway, along what it does, with the same behaviour. `ENUMS.js` and `MATH.js` are
long lists and can stay.

- [ ] `terrain.js` of the terrain tool: one file per mode
- [ ] `windtunnel.js`, `props.js`, `vehicles.js`: the same

## Maintenance

| When | What |
| --- | --- |
| Before a commit | `npm run check`. A number that got worse is put right, or its limit is changed by hand in `goals.json` and the commit says why |
| After a gain | `npm run health -- --record` |
| Every push | The workflow runs audit, enums and tests before it publishes, and shows the health numbers without stopping for them |
| Every week | `npm run health` and `npm run health:sessions`; one `/improve` |
| When Claude gets something wrong twice | One line in `CLAUDE.md`, and an old line out if it is full |
| When all goals are reached | New goals, for what hurts then |

How Claude's sessions should develop. These are for judging the plan, not for a check:

| Per week | 2026-12-28 | Goal |
| --- | --- | --- |
| Requests per session | 45 | 15 or less: a new session for each feature |
| Tool output per request | 51 kB | 25 kB or less |
| Largest context | 967k tokens | 300k or less |
| Compactions | 27 | 3 or less |
