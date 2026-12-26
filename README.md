# Battlebench

A local desktop app for Battlecode teams. It plays two versions of your bot against the same opponents on the same maps and starting sides, and shows **which change helped, against whom, on which maps, and which replay explains it**.

Everything happens on your computer. There is no account, no server and no telemetry. The app does not contain the game: it uses the Battlecode project you already have.

![Results of a comparison, with invented demo data](docs/images/results.png)

*All pictures here show the built-in demo project. Its bots, maps and results are invented.*

## Quick start for teammates

**Run it from the code.** You need [Git](https://git-scm.com/downloads), [Node.js](https://nodejs.org) 22.12 or newer, the Java 21 JDK and your own Battlecode 2026 project folder.

```powershell
git clone https://github.com/Alex-Shcheglyayev/BattleBench.git
cd BattleBench
npm install
npm start
```

Then press **Choose folder** and pick your Battlecode project (the one with `gradlew.bat` in it). To update later, close the app and run `git pull`, `npm install` and `npm start` in the same folder. Bots, replays and results are not in this repository. Everybody has their own.

**Or use the installer**, once somebody has put one on the Releases page.

You need Windows 10 or 11 (64 bit), a working Battlecode 2026 project folder (the one with `gradlew.bat` in it) and the Java 21 JDK that Battlecode asks for.

1. Download `Battlebench-Setup-…-x64.exe` from the [Releases](../../releases) page, or `Battlebench-Portable-…-x64.exe` if you do not want to install anything.
2. Start it. Windows will probably show a blue "Windows protected your PC" window, see [below](#about-the-windows-warning).
3. Press **Choose folder** and pick your Battlecode project. So far the app only reads files.
4. Press **I trust this project** if you do. Building and playing bots runs code from that folder, so this is your decision.
5. Choose a baseline (what you have), a candidate (your change), opponents and maps. The right side shows the exact number of games. The button says the same number, and the app never starts more than that.
6. Watch **Live runs**, then open **Results**. Click a red cell to see which wins were lost, and press **Compare the two games**.

No game installed? **Open the demo project** lets you try every screen with invented data.

![Plan of an experiment](docs/images/plan.png)
![Two replays of one lost matchup next to each other](docs/images/review.png)

## What it does

- **Compare two versions**, or run a quick match, a head-to-head or a round robin. Several baselines, candidates and opponents at once.
- **Pick maps by picture.** Thumbnails are drawn from the real map files. Groups, tags, holdout sets, custom maps.
- **Exact cost first.** Games, pairs, disk space and time are shown before anything starts. Retries are never automatic.
- **Live view** of what every worker plays, with pause, resume, cancel for one game and changing the number of games at once.
- **Honest results.** Only complete pairs count. Crashes, timeouts and cancelled games are reported and never turned into losses. Small samples say so.
- **Reproducible.** Bots, maps and engine are frozen before the first game. You can repeat a pair later, even when your code has changed.
- **Version tree** in the Bot library. Save private copies of your bots and connect each one to the version it was built on. See [below](#version-tree).
- **Sharing.** A Discord summary, CSV, TSV, JSON or a ZIP of replays, with a preview of exactly what leaves your computer. Local paths and user names are taken out. Source code and compiled bots are never included.

## Version tree

![Saved versions of an invented bot family](docs/images/tree.png)

Bot library, **Version tree**. The original stands on top, the lanes below it (Eco, Hybrid, Aggro, or your own names) say what a version tries to do, and the lines say which version it was built on. A fork can go into any lane.

- **Save snapshot** copies a bot of the open project into the app's data folder. The copy never changes, whatever happens to your project later. A clean build and its debug build stay together and can be chosen one by one.
- **Import folder** and **Import ZIP** do the same for files from somewhere else. They are copied and compiled, and not run until you start an experiment with them.
- **Fork from selected** makes a new working folder outside your project. Edit it there, then press **Save snapshot** on the fork. The app never writes into your project and never switches a Git branch.
- Click a version for its files, the changes from its parent, its results and replays. If you do not know the parent, leave it open and set it later. A version cannot descend from itself.
- Tick the box in the corner of two versions and press **Compare these two**. The new experiment is filled in and waits for Start.
- Everything stays on your computer. **Export for a teammate** writes a ZIP with the complete code of that one version, after showing you what is in it.

Mouse: drag to move, scroll to pan, Ctrl and scroll to zoom. Keyboard: arrow keys walk along the lines, Enter opens, Space ticks.

## Lanes and labels

**Browse versions** in a new experiment opens one page with every bot of your project: the original on top, a column for each strategy, and in each column the versions from old to new. Click one to use it. **Move versions** puts a bot into another lane, **Edit lanes** changes the lanes themselves. This only sorts what you see. Nothing is copied, and nothing in the project changes.

You can also write it down once for a whole team. Put a file called `battlebench.json` next to `build.gradle`:

```json
{
  "lanes": [{ "name": "Eco", "color": "green" }, { "name": "Aggro", "color": "red" }],
  "bots": [
    { "package": "kestrel_v1", "original": true },
    { "package": "kestrel_v2", "lane": "Eco", "builtOn": "kestrel_v1" },
    { "package": "marlin", "label": "#2 (Marlin)" }
  ]
}
```

Colors: green, lime, gold, orange, red, blue, violet, grey. The app reads the file when it opens the project and never writes it. Labels and places you set in the app win over the file.

## Watching replays

**Replay review** opens every finished game on its map. Open one from Results, from Live runs, or press "Open replay files" for any `.bc26` file.

* Space plays, arrows step one round, Shift and arrows ten, comma and period one turn. B marks the round, F follows the chosen unit.
* The wheel zooms, dragging moves the map. A click chooses a unit, more clicks on the same tile go through the units on it. A click on an empty tile shows what happened there.
* On the right: what the unit is, its whole life, its last turn, what it could see, and where its information came from.
* "Look here" lists moments that may be worth a look, with evidence. The limits can be changed.
* Drag across the plots to mark a part of the game, to loop it or to see its numbers.
* **Side by side** shows baseline and candidate at the same round, with an offset, or lined up at an event, and jumps to the first turn in which they differ.
* **Copy for Claude** makes a report of the rounds around the present one. You see it before you copy it. It holds no paths and no source code, and nothing is sent.

Every value says where it comes from. [What a replay can and cannot show](docs/REPLAY_EVIDENCE.md) has the full list. A bot can add its reasons with a few printed lines, see [Bot traces](docs/TRACING.md).

## Leaderboard

**Bot library, Leaderboard** ranks your versions on a benchmark: a fixed list of maps and frozen opponents that every version plays from both sides.

1. Press **Create benchmark**. Standard is 10 maps × 5 opponents × 2 sides, 100 games for each build. Creating it starts no game.
2. Press **Test builds** and choose versions. The next screen shows how many games are missing. Games that exist already are used again.
3. Open a build to see its games, make it the champion, or click a change such as "−4.0" to see which games were lost and open both replays.

"Improved" and "Regressed" appear only when the evidence is good enough. Most of the time the honest answer is "Inconclusive" or "Insufficient evidence", and the app says why. [How the numbers are made](docs/BENCHMARKS.md).

## About the Windows warning

The program is not signed, because signing certificates cost money every year. Windows SmartScreen therefore does not know the publisher and warns on first start: **More info**, then **Run anyway**. Some virus scanners are also careful with new, unsigned programs.

That warning means "unknown", not "checked and safe". Before you skip it, compare the file with `SHA256SUMS.txt` from the same release:

```powershell
Get-FileHash .\Battlebench-Setup-0.3.0-x64.exe -Algorithm SHA256
```

The checksum shows that your download is the file from the release page. If you want more certainty, build it yourself: the steps are below, and the release is built by the public workflow in [.github/workflows/release.yml](.github/workflows/release.yml).

## Good to know

- **Seeds.** The 2026 engine takes its seed from the map file and has no setting for it. One map, side and pair of bots always gives the same game, so playing it twice adds no evidence. The app offers to reuse the earlier result.
- **Look of the replay map.** The pictures come from the Battlecode client in your project folder (or the one chosen in Settings). The app reads that file, never runs or changes it, and ships none of its pictures.
- **Your PC on Live runs.** On Windows a small hidden PowerShell process reads Windows' own counters every two seconds while Live runs is open. It ends a few seconds after you leave the screen, and with the app. With the Gradle runner the games are not counted, because Gradle starts them itself.
- **Viewer.** The official viewer cannot be told which replay to open. The app shows you the file, opens the viewer and copies the path for you.
- **Live boards.** The engine does not report rounds while it plays headless, so the thumbnails are static maps, and they say so.
- **Other seasons** are recognised but not enabled yet. See [docs/ADAPTERS.md](docs/ADAPTERS.md).
- **Python bots** are listed but cannot be played yet.
- **Your data** is in `%APPDATA%\Battlebench`. Uninstalling keeps it. Settings shows how much space it takes and lets you delete parts of it. The portable version uses the same folder.

Something does not work? See [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## For developers

You need Node 22.12 or newer. A Java 21 JDK is needed for the tests that compile bots; without it they are skipped.

```bash
npm ci
npm start            # build and open the app
npm run typecheck
npm test             # unit and integration tests, with a fake engine
npm run test:ui      # UI tests against the built app
npm run dist:win     # installer, portable build and checksums in release/
```

No test plays a real Battlecode game, and the repository contains no game files. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the parts, [docs/ENGINE_NOTES.md](docs/ENGINE_NOTES.md) lists what was found out about the engine, and [docs/RELEASING.md](docs/RELEASING.md) how to publish a version.

## Licence

[MIT](LICENSE). Third-party software is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Battlebench is an independent project, not made or endorsed by MIT Battlecode.
