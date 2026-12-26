# Plan and progress

Battlebench is a local desktop app that runs paired Battlecode experiments and shows which change helped, against whom, on which maps, and which replay explains it.

## Decisions
- Electron, React, TypeScript, Vite. SQLite through Node's built-in `node:sqlite`, so there is no native module to rebuild.
- The project folder is only ever read. Compiling, probing Gradle and playing happen in private copies under the user's application data folder.
- One JVM per game. The engine keeps a static random generator, so games that share a JVM can influence each other.
- `gradlew.bat` is never passed through a shell. The app starts the Gradle wrapper jar with `java`, which is what the script does.
- No real game starts during development without an explicit budget from the project owner.

## Checklist
- [x] Engine facts verified (docs/ENGINE_NOTES.md)
- [x] Map and replay readers
- [x] Planner, pairing math, bootstrap
- [x] Store, snapshots, scheduler, crash recovery
- [x] BC26 adapter: static discovery, Gradle probe, direct runner, Gradle fallback
- [x] Demo project and fake engine
- [x] Screens: New experiment, Live runs, Results, Replay review, Bot library, Settings
- [x] Exports with preview and redaction
- [x] Unit, integration and UI tests; screenshots reviewed at 1280x720 and 1920x1080
- [x] Windows installer and portable build, contents checked
- [x] CI, release workflow, docs
- [x] Version tree: private copies, parents without cycles, lanes, forks, import, restore, export, compare two
- [ ] Real-engine parity check (waits for a game budget)

## Open
- Real-engine runs, direct against Gradle, on both sides (needs a game budget from the project owner).
- First start of the installed program on a real Windows PC. So far: package built and inspected, installer clicked through in Wine, and the Windows program files run in Wine without Chromium's sandbox, which Wine does not support.
- Season adapters other than 2026, Python bots.
