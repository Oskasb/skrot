# Campaign: concept and details

A proposal for stringing missions together. Nothing here is built yet. It covers the first two of our three layers, for
the campaign as a whole; each mission later gets its own concept, details and narrative as in `DESIGN.md`.

Names of people, factions and missions are working titles.

# 1 Concept

**Logline.** A carrier pilot with more talent than patience joins an airport that fights with museum pieces, against an
enemy that wants to melt them down.

**Premise.** The archipelago has no modern air force. It has what was left in hangars: Tunnans, Drakens, a Tomcat, a
Sherman, two old warships. The Foundry, an army that feeds its furnaces with other people's machines, has walled
compounds on the main island and is coming for the rest. The pilot is sent ashore from the Enterprise for one week, to
help out.

**What the player does.** Flies, drives and walks through one continuous world, one mission at a time, and sees the front
move with how well it goes.

**Tone.** Serious danger, told with a straight face by absurd people. Nobody in the world finds it odd that the air boss
is a barbarian in armour.

## What we take from where

| Source | We take | We leave |
| --- | --- | --- |
| Wing Commander | Series of missions with a winning and a losing path; briefing, flight, debrief; faces on the radio; life at the base between flights; wingmen who can die | Space; long losing campaigns |
| Top Gun | The carrier, call signs, a rival who becomes a friend, showing off and paying for it, one flight that goes wrong | Romance as the main plot |
| War Thunder | Real machines with real differences; planes, tanks and ships in one battle; choosing the right machine | Grinding for unlocks |
| Mass Effect | Cover, aiming over the shoulder, a few abilities with a cooldown, short talks with a choice | Squad orders |
| World of Warcraft | A selected target, enemies that notice you at a distance and call their friends, things to find, a quest log | Levels and random loot tables |

## Cast

| Who | Part | In short |
| --- | --- | --- |
| "Skrot" | Player | A hotshot pilot from special operations. Good, and knows it. |
| "Trubbel" | Back seat, wingman, friend | Sees trouble first, and says so. Always gets out and is rescued. |
| "Kingen" | Admiral, gives the most dangerous missions | Commands from the Enterprise. The smaller he makes it sound, the worse it is. |
| Cliff | Sergeant, gives training and errands | Shouts about small things. |
| "Gubben" | Old soldier in the mess | Comments on the state of the world. Some of the advice is good. |
| Air Boss | Gives the missions of the day | Runs Airport Alpha. Short, loud sentences. |
| "Magnet" | Rival, then wingman | Flies the other fighter. Keeps count of who is ahead. |
| The Archivist | Gives the missions on foot | Knows what every machine is, where it was, and who took it. |
| "Furnace" | Enemy ace | Flies a stolen plane. Talks on our frequency. |
| The Foundry | Enemy | Guards, tank crews, pilots. Disciplined and humourless. |

The first five are the main cast: `CAST.md` has who they are, how they look, move and talk.

## Ways it can end

| Ending | Comes from |
| --- | --- |
| The furnaces go out | Winning path, final mission won |
| The fleet gets away | Losing path, final mission won: the island is lost, the people and machines are not |
| The city burns | Final mission lost on either path |

# 2 Details

## How a campaign is put together

A campaign is **chapters**, and a chapter is two or three missions. Inside a chapter the order is fixed. At its end the
**front** decides where it goes next.

```
Ch 1 Ashore ──> Ch 2 The City ──┬─ front 2 or more ──> Ch 3A Strike ───┬──> Ch 4 Final
                                └─ front 1 or less ──> Ch 3B Hold on ──┘    (two versions)
```

- Each mission moves the front: +1 won, 0 survived without its main goal, -1 lost.
- **A lost mission does not stop the campaign.** The story goes on from the loss, and the next briefing mentions it.
- A crash is different from a loss: the player goes back to the last checkpoint, or takes the loss and goes on.
- Paths meet again. Two versions of one chapter and of the final keeps the work at about 12 missions, of which a player
  sees 9.

## The loop around a mission

| Step | Where | What happens |
| --- | --- | --- |
| 1 Base | Tower, lounge, apron | Walk about freely. Talk to people, see the board with everyone's kills. |
| 2 Briefing | Briefing room | The map, the goal, one question to ask. Accept. |
| 3 Get ready | Apron, armoury | Choose a machine and, for a mission on foot, two weapons. |
| 4 Mission | The world | Checkpoints, radio, a surprise in the middle. |
| 5 Return | Runway or carrier | Landing is part of the mission. |
| 6 Debrief | Briefing room | What was done and missed, what it changed, sometimes a medal. |

Steps 1 and 3 are short or left out when the story is in a hurry.

## What is remembered between missions

| What | Example | Used for |
| --- | --- | --- |
| Front | +2 | Which chapter comes next |
| Facts | `radar_found`, `magnet_dead` | Lines in briefings, easier or harder missions |
| Record | Kills, landings, checkpoints, medals | The board in the lounge |
| Hangar | Which machines are left | What can be chosen |
| Kit | Weapons and objects found | Missions on foot |

It is saved after each debrief, and at checkpoints within a mission.

## Missions

Distances are straight lines between places that exist in the world.

### Chapter 1: Ashore

**1.1 Feet Dry.** *Learn: launch, land, drive, walk.*
The pilot is on the deck of the Enterprise with an F-14 on the catapult, about 16 km from Airport Alpha.
Checkpoints: launched, coast crossed, runway lined up, landed, in the car, at the tower, reported to the air boss.
Magnet radios on the way in and rates the landing.
Lost only by never arriving: front stays 0.

**1.2 Just Looking.** *Learn: navigation, low flying, a fight to avoid.*
Survey Compound 2, a walled square 13 km south of the airport.
Checkpoints: take-off, turning point, compound in sight, three photo passes, clear of the area, landed, debriefed.
A photo counts when the compound is in the middle of the view, low and close enough. Halfway the guns wake up.
Surprise: one photo shows a B-52 under nets. Sets `bomber_seen`.

**1.3 The Ledger.** *Learn: on foot, pistol, finding things.*
Land or drive near Compound 2 at dusk, get in, find the ledger that says what the Foundry plans, and get out.
Checkpoints: at the wall, inside, guard room, ledger found, back at the vehicle, debriefed.
Can be done unseen. Once the alarm has gone it is a fight to the gate.
Sets `ledger_found`.

### Chapter 2: The City

**2.1 Defend the City.** *Exists.* The B-52 from the photo takes off. With `ledger_found` the player has a minute more.

**2.2 Trouble at the Harbour.** *Learn: combined arms.*
Foundry tanks land at City Harbour. Attack them from the air, or take the Sherman.
Checkpoints: take-off or roll-out, first tank, landing craft, all clear, back.

**2.3 Two Thousand Feet.** *The flight that goes wrong.*
A patrol with Magnet meets Furnace. It can not be won, only survived. One of the two planes goes down.
If the player protects Magnet, Skrot and Trubbel both bail out and walk home through the hills: pistol, patrols, a radio
to find.
If not, Magnet is lost. Sets `magnet_dead` or not.

### Chapter 3A: Strike (winning)

**3A.1 Blind Them.** Take out the radar of Fort Tern on the atoll, about 35 km to the east, from the air and low.
**3A.2 Room by Room.** Land at Tern Airfield and clear the fort: rifle, bunkers, prisoners to free.
Alive, Magnet flies cover on both.

### Chapter 3B: Hold on (losing)

**3B.1 Last Plane Out.** The airport is under attack. Cover the evacuation, then take off from a damaged runway.
**3B.2 The Archive.** On foot in the city: get the Archivist and one crate out before the bombs fall.

### Chapter 4: Final

**4A Put It Out.** Bomb the furnace in Compound 3 in the mountains, land on its own runway, and finish it on foot.
**4B Get Them Home.** Protect the convoy to the Enterprise, and land on the carrier at night.
Both have the last duel with Furnace, who knows what the player did in 2.3.

## On foot

One pilot, close to the ground, with little armour. A fight is short and decided by position: three guards in the open
are too many, three guards one at a time are not.

**Carried:** two of the three weapons, and medical kits.

| Weapon | Range | For | Weakness |
| --- | --- | --- | --- |
| Pistol | 25 m | Everything, and while moving | Weak against armour |
| Rifle | 80 m | Long corridors and open ground | Slow to aim, loud |
| Melee | 2 m | Silent, strong from behind | Getting there |

**From Mass Effect:** the camera over the shoulder, a cover button at low walls and corners, leaning out to shoot. Two
abilities on buttons with a cooldown:

- *Steady:* time runs at a third for three seconds.
- *Call it in:* a wingman strafes a marked place. Outdoors only, and only with a wingman who is alive.

**From World of Warcraft:** a selected target with its name and strength overhead, so that aiming works on a phone.
Every enemy has a circle in which they notice the player, smaller from behind and when walking. One who is attacked
calls those nearby. Objects to find have a glint and go into the quest list.

**Strength:** a vest that recovers after six seconds without a hit, and health below it that only a kit restores.
At zero the player goes back to the last checkpoint.

**Enemies:**

| Who | Behaviour |
| --- | --- |
| Guard | Patrols, takes cover, pistol |
| Rifleman | Keeps a distance, pins the player down |
| Brute | Armour and an axe, comes straight on |
| Officer | Runs for the alarm: stop them first |

**Places.** Each needs a way in front, a way around and something to hide behind. Indoors: rooms of 8 to 20 m with two
doors. Outdoors: the wall, the yard and the hills around a compound.

## What the game has, and what is missing

| Part | There today | Missing |
| --- | --- | --- |
| Mission | Scenario, states, checkpoints, radio, endings, starting again at a checkpoint | Result handed to a campaign |
| Carrier | The Enterprise, catapult launch, landing aid, arresting gear | A story that starts there |
| Survey | Places and distance triggers | A photo trigger |
| Enemies in the air and on the ground | One bomber on a fixed route | Fighters that fight, guns and tanks with a crew |
| On foot | Walking, jumping, carrying, getting in and out, pistol and rifle | Hits on people, strength, cover, enemies |
| Weapons to hold | A sword and an axe; pistol and rifle made of boxes | Real models for them |
| Buildings to enter | The tower of Airport Alpha | Guard room, barracks, bunkers; the compounds are only walls |
| Base | Briefing room and lounge | People in it, the board, the armoury |
| Saving | Storage in the browser | Campaign progress |

## The data, when we get there

The same three layers again. `campaign:Concept` and `campaign:Details` hold the two parts above. The third,
`campaign:Campaign`, is a graph the game runs:

- **nodes:** a mission (a `story:Narrative`), a scene at the base, or an ending
- **edges:** to the next node, with a condition on the result, the front or a fact
- **effects:** what a result changes: front, facts, hangar, kit

A mission does not know its campaign. It reads facts and reports a result with its checkpoints, so each one can still be
played on its own, as Defend the City is today. The Story tool gets a view of the graph, and the checks make sure every
node can be reached and every path ends.

## Before it: Training on the atoll

`narrative_atoll_training` is the prologue: a morning at Tern Airfield with Cliff and Gubben, then Kingen calls and the
F-14 goes to the Enterprise. It ends as the rogue B-52 is out, where Defend the City can begin.

## Order of work

1. **The chain:** campaign data, saving, debrief leads to the next mission. Play 1.1 then 2.1.
2. **1.2 Just Looking:** the photo trigger, and guns that shoot back.
3. **On foot, one room:** pistol, one guard, strength, cover, in a test building. Decide here if it is fun.
4. **1.3 The Ledger:** a compound with buildings, patrols, alarm, objects.
5. **Enemy fighters and wingmen:** needed from 2.3 on.
6. **Branches and the rest of the missions.**

Step 3 carries the most risk, as nearly all of it is new. It comes before any mission that depends on it.

## To decide

1. **Dying on foot:** back to the checkpoint, as above, or captured, with an escape as the next mission?
2. **Magnet:** can they really die, for the rest of the campaign?
3. **Choosing a machine:** free in each mission, or are planes lost for good when they crash?
