# Adding a season

A season is one object of the type `Season` in `src/main/adapters/types.ts`:

- `readMap` reads a map file. If it cannot, it throws. Never guess terrain or size.
- `launch` turns two bots, a map and a folder into a program and a list of arguments.
- `collect` looks at the folder after a game and returns an official result or an error with a reason.
- `metrics` is optional reading of the replay.
- `seed` says whether seeds can be set, and why not.
- `enabled` stays `false` until the steps below are done.

`bc26.ts` is the example. `demo.ts` shows the smallest possible one.

## Before you enable a season

1. Take that season's official scaffold and engine. Do not carry facts over from another year.
2. Read the run task. Which main class, which JVM flags, which properties? Does an external class folder have a property for each side? Does the map folder property really reach the engine? (In 2026 it does not, see ENGINE_NOTES.)
3. Is a seed supported? Does the engine keep static state between games? Does it open a port?
4. Where is the result printed, what is the exit code of a failed game, when is the replay written?
5. Check the field numbers of maps and replays against that season's schema. Numbers of removed fields shift.
6. Write synthetic fixtures like `tests/helpers/bc26.ts`. Do not commit files from the game.
7. Play the runner check (Settings, **Compare the two**) on both sides and with an external class folder. Winner, rounds, end reason and events have to be the same.
8. Add the folder name patterns in `discovery.ts`, set `enabled` to `true`, and note the engine version you checked.

Battlecode 2025 (`.bc25`) is recognised and refused with a clear message. Its reader is not written.
