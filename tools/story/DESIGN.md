# Stories

A story is three documents, from the idea to what the game runs. Each names the one before it.

| Layer | Schema | What it holds | Who reads it |
| --- | --- | --- | --- |
| 1 Concept | `story:Concept` | Premise, goal, stakes, cast, and the ways it can end. Plain words. | People |
| 2 Details | `story:Details` | The concept worked out: how the cast appears, places, and the beats with what the player is told and sees. Still words. | People |
| 3 Narrative | `story:Narrative` | Scenario, actors, states with objective, markers, actions and triggers. Values. | The game |

They are tied together by ids: the cast and outcomes of the concept are used by the details, the beats of the details by
the states of the narrative, and an actor has the id of its cast member. `storyChecks.js` says what does not fit, in the
tool and in `tests/content/story.test.js`.

## How the game plays one

`GameWorld.call.startStory(id)` loads the scenario and a `StoryRunner`. Ways to start one:

- an entry of the main menu (`game:MainMenu`) with `"call": "START_STORY"` and the narrative's id in `select`
- the address `app.html#story=<narrative id>` (the tool's "Play in the game")

One state is active at a time. When it begins, its `enter` actions are done; then the first of its triggers that is true
leads to the next. `triggers` of the narrative itself count in several states (`from`). A state with an `ending` shows
the end screen. Another scenario, a reset or "Carry on" closes the story with everything it brought.

## Checkpoints

`checkpoints` of the narrative are the steps of the mission in their order. One is reached when a state that names it
(`checkpoint`) begins. The player sees a mark for each under the objective, and at the end which were made: what was
skipped (a lucky long shot needs no line-up) stays open. They are made of these triggers:

| Step | Trigger |
| --- | --- |
| Take-off | `AIRBORNE` metres over the ground |
| Approach | `NEAR` an actor or a place, in metres |
| Line-up on a target | `LINED_UP` with an actor: within metres, the nose within degrees of it |
| Target destroyed | `DESTROYED` |
| Line-up on a runway | `LINED_UP` with a place that has a `runway`: on the final approach, over the nearer end |
| Landed | `LANDED` on the runway of a place, slower than `speed` |
| Debrief | `TALKED` to whoever sent the player |

`places` have the ids of the places of the details: a point, a `runway`, or the deck of a `ship` that sails. A marker with
the symbol `PLACE` leads to one.

**A choice.** Triggers and markers can count only `after` checkpoints, or `unless` they were made. So one state can offer
what is left to do ("Training on the atoll": the range and the flight, in any order, and one is enough to go on).

**Starting again.** An ending with `retry` starts again in that state, with the checkpoints made so far. Without it the
story begins from its start. The world is always new: what was carried or shot lies where it began.

## Carrying, shooting, riding along

- `cargo`: a pile of things the player carries one at a time, in the states that name it with `carry`. Walking up to the
  pile takes one and walking up to the other end puts it down, in a vehicle if it has one. `DELIVERED` counts them. With
  something in their hands nobody can get into a vehicle (`StoryCargo.js`).
- `targets`: boards that stand up with the action `RAISE` and fall when they are hit, some going to and fro. `HIT` counts
  them (`StoryTargets.js`). A `RAISE` puts up all of the group again.
- `EQUIP` gives the player a gun on foot (`game:HandWeapon`), and without `weapon` takes it away.
- `PLACE` moves a character. With `aboard` they sit or stand at a point of a vehicle and go where it goes.
- How a thing is held, and what crates, guns and targets look like, is in `models:BoxModel`.

## Who speaks

`MESSAGE` from someone far from the player comes over the radio: a moving portrait of their character in the top-left
corner with the words beside it (`StoryPortrait.js`). Someone in the same room speaks without it.

**A new trigger or action:** add its name to the schema's enum, and what it means to `isTrue` or `run` in
`client/js/game/story/StoryRunner.js`. What has to be given with it belongs in `storyChecks.js`.

## Voice adapter later

`StoryRunner.say({speaker, text, seconds})` already has the speaker id, words and message duration. A future adapter can
receive those values with a cancellation handle tied to the message and `StoryRunner.close()`, and play optional speech on
the reserved `voice` bus. Keep the shown text authoritative and let dialogue continue if speech is unavailable; no speech
provider or audio request is part of the current story flow.

Choose consent, privacy, local or remote synthesis, caching, latency, synchronization and character voice settings only
when this integration is designed.

## Aircraft the game flies

They keep exactly to their route (`FlightRoute.js`) until they are shot down; then the physics takes over and they fall.
Strength is counted in momentum (kg m/s): a 20 mm shell brings about 100, `max_hit` limits what a rocket counts for.
The bombs are released when the aircraft's own bomb sight says the first one hits `early` metres before the target.
