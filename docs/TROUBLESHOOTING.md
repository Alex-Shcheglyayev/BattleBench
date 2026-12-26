# Troubleshooting

| What you see | What to do |
|---|---|
| "No build.gradle in this folder" or "does not mention a Battlecode engine" | Choose the folder that contains `build.gradle` and `gradlew.bat`, not `src` and not the folder above. |
| "Battlecode 2025 is recognised, but …" | Only 2026 is enabled. Nothing was changed. |
| "The engine … is not downloaded yet" | Run `gradlew.bat build` once in your project, or use Settings, **Check and allow downloads**. |
| "No Java 21 JDK found" | Install a Java 21 **JDK** (for example Eclipse Temurin 21), or press **Choose a JDK** in Settings. A JRE has no compiler and is not enough. |
| "… does not compile" | The message shows the compiler output. No game was started. Fix the bot, press the reload button next to the project name and start again. |
| "The replay and engine output disagree", "The engine played another version of the map" | The result is not trusted and not counted. Please report it with **Copy diagnostics** from the game's log. |
| Games time out | Raise the limit in Settings, or play fewer games at once. Timeouts are never counted as losses. |
| "Less than … GB free on the disk" | The runner waits. Delete old replays in Settings, Storage, or lower the limit there. It goes on by itself when there is space. |
| The PC feels slow | Lower **Games at once**. Running games are not stopped, fewer new ones start. |
| "The frozen files were cleaned up" | The result is still there, but that exact game cannot be repeated, because you deleted the stored bot. |
| The app was closed or crashed during a run | Finished games are kept. Games that were still running are picked up again. Press **Resume** for the rest. |

**Direct runs and Gradle.** The app normally starts the engine itself. If you suspect a difference, Settings, **Compare the two**, plays the same frozen game both ways and compares winner, rounds, end reason and the unpacked replay. It shows the number of games first. You can also switch all runs to Gradle, which is slower and plays one game at a time.

**Reporting a problem.** Open the log of a game and press **Copy diagnostics**. Local paths and your user name are taken out of that text. Do not attach replays or bot code you want to keep private.

**Start again from zero.** Close the app and rename `%APPDATA%\Battlebench`. Your project folder is never involved.
