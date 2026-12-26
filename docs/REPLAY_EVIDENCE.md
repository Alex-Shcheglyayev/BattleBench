# What a 2026 replay can and cannot show

Every value in Replay review carries one of these marks, or stands under a heading that has it.

* **Recorded**: written into the file by the engine.
* **Bot trace**: said by the bot, in a debug label or a trace line.
* **Reconstructed**: worked out from recorded values with a rule of the engine.
* **Heuristic**: a rule of thumb. A reason to look, not proof.
* **Unavailable**: not in the file. It is never shown as zero.

| Value | Mark | Notes |
|---|---|---|
| Map, walls, mines, seed, sides, result, last round | Recorded | |
| Position, heading, health, cheese carried, three cooldowns, bytecode | Recorded | Once per turn of the unit, after the turn |
| Bites, pickups, deliveries, traps, dirt, throws, stuns, births, deaths | Recorded | In the order in which they happened |
| Totals of a team: cheese, kings, rats, traps, damage to cats | Recorded | Once per round. The engine counts a rat that became a king as a rat too; the app counts it once |
| Debug label, dots and lines | Bot trace | Only builds that call `setIndicatorString` and the like |
| Who carries whom, and in the air or not | Reconstructed | One record means both "picked up" and "let go" |
| Tile of a rat that was just let go | Unavailable | Until its next turn |
| Cheese on the ground | Reconstructed | About 1 of 100 pickups takes less than was there |
| What a unit could see | Reconstructed | With range and cone of the engine, for its place at the shown moment. Within its turn it may have looked elsewhere |
| Last seen, and its age | Reconstructed | Only from what was visible up to then |
| Who could hear a squeak | Reconstructed | Not proof that the bot read it |
| Content of a squeak | Unavailable | Needs a trace |
| Shared array: values, writers, readers | Unavailable | Needs a trace |
| Reason, rule, role, target, turned-down options | Unavailable | Needs a trace, or a debug label |
| Actions that failed | Unavailable | Needs a trace |
| Bytecode inside a turn | Unavailable | Only the sum of the turn is recorded |
| Patterns under "Look here" | Heuristic | Each shows its evidence, and its limits can be changed |

## Rounds

The app counts rounds as the engine does and shows the state at the end of a round. The official viewer calls the same state the start of the next round, so "end of round 48" here is round 49 there. Within a round, units act one after the other. The turn buttons (comma and period) step through them.

## How this was checked

The decoder was compared with the official reading code on 52 saved games: 1,411,583 values, no difference. The board that the app keeps was compared with the totals of the engine in the same games, and 1,280 random jumps gave the same board as playing from the start.
