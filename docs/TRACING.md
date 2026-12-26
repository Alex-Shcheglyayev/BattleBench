# Bot traces

A replay shows what happened. It does not show why. A trace adds the "why": your bot prints what it saw, read, decided and tried, and Battlebench puts these lines next to the replay.

You never need one. Without a trace the app shows everything that is in the replay and says "Unavailable" for the rest.

## Add it to your bot

1. Copy `examples/trace/tracebot/Bb.java` into your bot and change the package name.
2. Call `Bb.turn(rc)` first in every turn.
3. Put the other calls behind `if (Bb.ON)`. See `RobotPlayer.java` in the same folder for all of them in use.
4. Play the game from Battlebench. The app reads the lines from the output of that game. Nothing has to be attached.

Set `Bb.ON` to `false` for matches. It is a compile time constant, so the calls are then not in the compiled bot at all.

Tracing costs bytecode, because text is built with bytecode. A bot with tracing can therefore play a different game than the same bot without it. Treat traced games as explanations, not as results. Use `ONLY`, `FROM` and `TO` in `Bb.java` to trace a few units or rounds.

## The lines

    @bb1|sequence|type|key=value|key=value

`sequence` counts from 0 in every turn. The engine puts team, unit and round in front of each line. A step is called `round.unit.sequence`, for example `70.41.0`.

| type | meaning | useful keys |
|---|---|---|
| `sense` | saw something itself | `id`, `x`, `y`, `text` |
| `send` | squeaked | `ch=squeak`, `raw`, `x`, `y`, `src` |
| `read` | read a squeak, a shared slot or its memory | `ch=squeak` with `raw` and `id` (sender), or `ch=array` with `i` (slot) and `raw` |
| `write` | wrote a shared slot | `ch=array`, `i`, `raw`, `until`, `src` |
| `target` | took a target | `x`, `y`, `src`, `text` |
| `decide` | made a choice | `text`, `rule`, `not` (what was turned down), `bc` |
| `act` | tried something | `text`, `ok=1` or `ok=0`, `not` (why it failed) |
| `state` | anything else | any keys, for example `role`, `squad`, `king` |

`src` names the step this one builds on. With it the chain is certain. `raw` is the number as sent or stored, `x` and `y` are what it was decoded to, `until` is the round in which it gets too old. `|` cannot be used inside a value. Lines longer than 2,000 characters are refused, and at most 400,000 lines are read for one game.

## How a chain is built

In the Sources tab, click a line to follow it back.

* A step with `src` goes to exactly that step.
* A `read` of a shared slot goes to the last recorded write of that slot before the read, in the order of the game. If the number that was read is not the number that was written, the app says "Not certain from here" and shows the candidates.
* A `read` of a squeak goes to the one recorded squeak with that sender and content that could be heard at that place.
* If a step is missing, the chain stops there and says which one. It is never filled in by guessing.
* If lines were lost (the engine cuts long output), links that rest on order alone are shown as not certain.

## Side files

A trace can also be a file, one JSON object per line. The first line describes the game:

    {"format":"battlebench-trace","v":1,"replay":"<sha256 of the .bc26 file>","engine":"1.2.4","map":"Relay","seed":5,"side":"A","bots":["relaybot","quietbot"],"units":"all","dropped":0,"cut":false}

Every other line is a step with `r` (round), `u` (unit), `s` (sequence), `side`, `t` (type) and the keys from above. The app takes such a file only when fingerprint, map, seed and both bots fit the replay. A trace of a second run is refused, even if bots and map are the same.

## Labels that cost almost nothing

The engine does not count the bytecodes of a method whose name starts with `debug_` and that returns nothing, as long as `bc.engine.debug-methods` is on. Battlebench turns it on together with "Keep what bots write and draw" in Settings. When it is off, as in a tournament, the engine leaves the calls out.

```java
static void debug_say(int targetX, int targetY, int waited) {
    try { rc.setIndicatorString("WAIT | way is taken " + waited + " | SCOUT to (" + targetX + "," + targetY + ")"); } catch (Exception e) { }
}
```

* Build the text inside the method. Arguments are worked out by the caller and do count, so pass plain numbers and objects.
* Never change anything in there that the bot decides with.
* Measured with the counter of engine 1.2.4: a long label costs 884 bytecodes in a normal method and 7 in a `debug_` method.
* Form that the Orders panel understands: `STEP | reason | not: what was turned down | GOAL to (x,y)`.
