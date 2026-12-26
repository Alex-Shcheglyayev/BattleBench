# Benchmarks and ratings

## What is frozen

A benchmark stores the exact opponent builds, the maps by content, both sides, engine and Java, the purpose, and the rules below. The database refuses any later change. To change something, copy the benchmark: the copy starts its own table, and the app lists what is different.

The 2026 engine takes its seed from the map file and offers no other. One matchup is therefore one game. Playing it again gives the same game, so it is never counted twice and never played twice.

## Score

A win is 1, a draw 0.5, a loss 0. Both sides of a matchup are averaged, then the opponents on a map, then the maps. Every map counts the same. Longer survival, cheese or damage give nothing. A build gets a score, a rating and a rank only when it has played every game. Before that the table shows "so far".

## Pool rating

    q = score, kept between 0.005 and 0.995
    rating = 1500 + 400 · log10(q / (1 − q))

50% is 1500, 75% about 1691, 60% about 1570. It is the same score on a familiar scale, for these opponents and maps only. It is not an official rating and does not predict who wins between two of your builds. Direct games between your builds are listed on their pages and stay out of the score.

## Better or worse?

Two builds are compared only on games that both have played: same opponent build, map and side. The difference is averaged like the score.

The 95% interval comes from drawing the maps again 10,000 times, whole maps with all their games, inside each size group, with a fixed random seed. It shows how much the result hangs on the choice of maps. It says nothing about opponents that are not in the benchmark.

| Label | When |
|---|---|
| Improved | the whole interval is above +2 points |
| Regressed | the whole interval is below −2 points |
| Within tolerance | the whole interval is between −2 and +2 |
| Inconclusive | anything else |
| Insufficient evidence | games missing, fewer than 20 maps, fewer than 5 maps with a difference, a size group with one map, or an interval without width |
| No observed difference | every game had the same result |

The 2 points can be changed when a benchmark is made. These limits are choices of this app, not laws of statistics.

## Tuning and holdout

Tuning and holdout benchmarks never share a map, and games of one never count in the other. Only a comparison that was entered when the holdout was made can count as a confirmation. Everything else is marked as exploring. The app counts how often new holdout results were looked at.

## What does not count

Crashes, time limits, cancelled games, speed tests, another engine or Java, games of the other purpose, and games whose repeats disagree. Each is counted on the page of the build. Debug builds are shown on request and never ranked. Results read from a table file never count.

## Only you decide

The app never chooses a champion, and never changes, replaces or deletes a bot.
