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

`places` have the ids of the places of the details. A marker with the symbol `PLACE` leads to one.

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
