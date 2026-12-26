# Changes

## 0.8.0

* A line under every map names the exact game and round, like `d770dc round 54`. It can be read from a screenshot. Type it into Replay review to go there. `node dist/main/find.cjs <data folder> <code> [round] [unit]` prints what was going on.
* Bot names instead of Team A and Team B in the viewer.
* Side by side: drag the bar between the maps to give one of them more room. Double click puts it back.
* Orders: click a unit to see its goals, the steps for each goal, the way it took and what it turned down. For bots without labels the blocks are worked out from what they did. Also in side by side.
* Free labels: games run with `bc.engine.debug-methods`, so text written in methods named `debug_...` does not count as bytecode. See docs/TRACING.md.
* Results: why the games were lost, over a whole batch. Reads replays, plays nothing.
* Results: repeat check. Plays some games again without any change and compares them turn by turn.
* Weak spots: maps and opponents where a bot loses more than it should, over all results.

## 0.7.1

* Replay speed is the same as in the official client: 1x is one round a second. It was eight. Speeds go from 0.25x to 128x.
* Up and down arrow change the speed. The app remembers the last one.

## 0.7.0

* The replay map looks like the official client: same colours, pictures, sizes, action effects and movement between rounds. The pictures are read from the Battlecode client in your own project folder. They are not part of this app. Without a client the map uses plain shapes.
* "Bigger rats when zoomed out" in Layers, on by default. Off gives the exact sizes of the official client.
* Pointing at a unit shows its health, cheese, heading and label.
* Live runs: "Your PC" with processor, memory, disk and graphics card, and how much of each the games take. Measured only while that screen is open.
* Results: how long a batch took, in the list and on its page. Works for older batches as well.

## 0.6.0

* Leaderboard in the Bot library: benchmarks with frozen maps and opponents, scores, pool rating, champion, comparison with the version before, build pages.
* Test only the missing games of a benchmark. Results are shared by exact input and purpose.
* From a change on the leaderboard to both replays in two clicks.
* Rating column in the list of bots.
* Database format 5 (new tables only). A copy is written before the change (`battlebench.sqlite.format-4.bak`). To go back: close the app, put that copy in place of `battlebench.sqlite` and use version 0.5.0.

## 0.5.0

* Replay review is now a viewer: map, playback, layers, unit and tile history, reconstructed sight, time plots, patterns worth a look.
* Baseline and candidate side by side, lined up by round, offset or event, with the first difference.
* Marks, notes and tags for each replay. They belong to the content of the file, not to its place.
* Copy for Claude: a report as text or JSON, with preview.
* Any `.bc26` file can be opened. The app keeps a copy.
* Optional bot traces: format, reader, Java helper and example bot in `examples/trace`.
* Results keep filters and scroll position when you come back from a replay.
* Database format 4. A copy of the database is written before the change (`battlebench.sqlite.format-3.bak`). To go back: close the app, put that copy in place of `battlebench.sqlite` and use version 0.4.0.

## 0.4.0

* Board: drag bots between lanes, hide old ones, notes and win rates on the back of each card. Database format 3.

## 0.3.0

* Lanes page, labels from `battlebench.json`, help on every experiment type, varied random maps.

## 0.2.0

* Version tree.
