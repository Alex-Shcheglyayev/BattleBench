# Architecture

```
renderer (React)            no Node, no network, sandboxed
   |  window.battlebench: invoke(name, argument) and on(event)
preload                     two functions, nothing else
   |  every name and argument is checked by contract.ts (zod)
main process
   service.ts               the whole API: projects, plans, results, exports
   scheduler.ts             job queue, budget, workers, recovery
   snapshots.ts             frozen bots, maps and engines
   versions.ts              the version tree: private copies, parents, lanes, forks, import, export
   db.ts                    SQLite (built into Node, no native module)
   adapters/                everything that knows about one season
   read-worker.ts           parses replays in a worker thread
games                       one process for each game
```

`src/shared` has the types, the planner and all statistics. It has no imports from Node or the browser, so both sides and the tests use the same code.

## Rules the code keeps

**The project is read only.** Discovery reads files. Compiling, asking Gradle and playing happen in copies under the app's data folder. Git is read from its files; no Git command that writes is run.

**A saved version never changes.** Its files lie read only under `versions/<hash>`, and the hash is checked before every use. A database trigger (`build_frozen`) refuses to change a saved build, another one (`no_cycle`) refuses a parent that descends from the version. Forks and restored copies always go into a new folder, never into the project and never over an existing one.

**Trust comes first.** `Service.start` and the Gradle check refuse a project that the user has not trusted. Opening a folder runs nothing from it.

**The approved number is a hard limit.** Starting an experiment writes an approval with the number on the button. A database trigger (`start_budget` in `db.ts`) rejects any start beyond the sum of the approvals, no matter which code asks. Retries need an approval of their own. A unique index allows only one running attempt for each job.

**One game, one process, one folder.** The engine has static state (see ENGINE_NOTES), so games never share a JVM. Each attempt has its own folder for replay and logs. The replay is written under a temporary name and renamed when the result has been checked.

**A result needs two witnesses.** The replay and the engine's printed result have to agree, and bots and terrain in the replay have to match the frozen inputs. Anything else is an error, never a loss.

**Only our own processes are stopped.** A process counts as ours when its command line carries the id of the attempt. Process numbers alone are never trusted, because Windows reuses them.

**After a crash** `Scheduler.recover` looks at every attempt marked as running: a finished replay is accepted, a process that still runs is adopted, everything else is marked as interrupted. Nothing starts until the user presses Resume.

## Statistics

A pair is one opponent build, map file, starting side, engine and rule set, played by the baseline and by the candidate. The difference is the mean of (candidate won minus baseline won) over complete pairs, times 100. Draws are not wins and are listed on their own. "Equal maps" averages the differences of the maps, so a map with more games does not weigh more.

From 8 maps on, a 95% paired bootstrap interval is shown. It draws whole maps with all their matchups, because the two sides and several opponents on one map are not independent. It is descriptive, not a proof.

When a game has more than one attempt, the first valid result counts. Later attempts are kept in the record.

## Security

Context isolation and sandbox are on, Node is off in the window, navigation and new windows are blocked, and a strict content policy is set. Name lookup is switched off for the whole program, so nothing in it can reach the internet. The only thing that can download is Gradle, after the user presses the button that says so. Processes are started from argument lists, never through a shell. `gradlew.bat` is not used, because `.bat` files put arguments through `cmd.exe`; the app starts the same wrapper jar with `java`.

In the packaged program the Electron fuses for running as Node, for debugger switches and for loading unpacked code are off.
