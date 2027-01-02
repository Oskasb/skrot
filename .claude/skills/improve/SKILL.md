---
name: improve
description: Carry on with the project's improvement plan (tools/health/PLAN.md) - one slice of the next step, checked and recorded. Use when asked to continue the plan, improve project health, or do the weekly maintenance.
---

# One slice of the plan

1. Run `npm run health`. The step marked `→` is next, unless the user named another. Read "Resume here"
   in `tools/health/PLAN.md`, the part of that step, and "Maintenance".
2. Look at what its numbers are made of: `npm run health -- --details <name>`.
3. Choose one slice that can be finished and checked now: a box, or a part of one. Say which, in a sentence.
   - Files the user may have edited are left alone: see `git status` first.
   - Before removing content, list what goes and get a yes, unless the user has already agreed to exactly that. `unreachedDocuments`
     looks for names in code; a name put together while the game runs is not found.
   - Never make a number better without the thing it stands for: no empty descriptions, no limits guessed from the
     values in use, no files split only for their length.
4. Do it, then `npm run check`. What a test cannot see (the game, an editor), start and look at, or say it was not checked.
5. `npm run health -- --record`, tick the box in the plan if it is wholly done, and bring "Resume here" up to date. When the plan turned out wrong, change it.
6. Report: what changed, the numbers before and after, and what the next slice is. Commit and push to `main`.
