# What was found out about the 2026 engine

Checked with engine 1.2.4 by reading the public source and scaffold and by reading stored replays. "Not checked" means exactly that.

| Question | Finding |
|---|---|
| Can a seed be set? | No. The seed is a field of the map file. The app shows one fixed seed setting. |
| Can one JVM play several games? | Not safely. Robots share a static random generator, so an earlier game could change a later one. The app uses one JVM for each game. |
| Ports | The engine opens a websocket for the viewer on a fixed port. Games side by side would collide, so the app sets `bc.server.websocket=false`. This is only the viewer connection. |
| Map folder | The engine reads `bc.game.map-path`. The scaffold sets `bc.server.map-path`, which only works because both point to `maps`. The app sets both. |
| Missing map file | The engine silently takes a built-in map of the same name. The app compares the terrain in every replay with the frozen map. |
| Map names | File name and name inside the file have to be the same, otherwise the engine refuses the map. |
| External bots | `bc.game.team-a.url` and `bc.game.team-b.url` take a class folder for each side. Package and folder have to swap together. |
| Exit code | 0 after a finished game, 64 or an exception otherwise. The code alone is not proof of a result. |
| Result | Printed as `package (A) wins (round N)` and stored in the replay footer with an official end reason. |
| Replay | Written at the end, a gzip-compressed FlatBuffer. |
| Bank balance | Packed together with the number of rat kings in one field, as kings + 10 x balance. Delivered cheese is a different field. |
| Viewer | Takes no command line argument for a replay. |

The metrics in Replay review state their formulas next to the numbers. Those marked "inferred" are computed from positions and actions and are not reported by the engine.

## Still open

- Direct runs and Gradle runs of the same frozen game have not been compared with the real engine yet. The app has the check built in (Settings, **Compare the two**).
- Whether the arguments from `build.gradle` alone and those reported by Gradle ever lead to different games.
