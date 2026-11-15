# Planner lab rubric

Version 1. The critic model scores each criterion from 1 (broken) to 5 (what the owner wants). Plain code scores the gate and the metrics. Nothing here is changed by the lab itself; the owner edits this file, and its hash is recorded with every run.

## Criteria

1. **fixed-commitments**: lectures, appointments and locked sessions sit exactly where they were, none dropped. Defects: a lecture moved an hour; a locked study block shortened; a fixed event missing.
2. **sleep**: a sleep block every night, at least the minimum length, never traded for work. Defects: sleep cut to 5 hours for an essay; no sleep on a deadline night; sleep placed mid-afternoon.
3. **meals-realistic**: meals at normal times, long enough to eat, not squeezed between work. Defects: lunch at 17:30; a 5 minute dinner; two meals back to back.
4. **routines-flexible**: routines (shower, workout, meals) keep their preferred time when possible and move inside their window, or at most 2 hours out, when needed. Defects: workout always at the same slot even when it collides; routine dropped instead of shifted.
5. **homework-blocks**: homework is in large blocks with a named homework time, and the assignments in each block are listed. Defects: six 15 minute slivers; a block titled only "Work"; assignments not listed.
6. **deadlines**: every task finishes before its due time, ideally a day early, with the hardest first. Defects: work ends at 23:50 on the due day; a task scheduled after its deadline although it fits.
7. **free-time**: a protected free-time floor each day, kept before optional work. Defects: a day packed edge to edge; free time only in tiny gaps.
8. **soft-commitments**: soft commitments are kept when there is room and judged sensibly when not (drop the least important, say so). Defects: a club meeting dropped in a light week; kept in a full week at the cost of a deadline.
9. **projects**: long projects get steady weekly time without crowding out dated tasks. Defects: project time vanishes for weeks; project blocks sit on top of homework.
10. **overflow-honesty**: when the week does not fit, the plan says which deadline is at risk and why, rather than hiding it. Defects: silent overflow; an at-risk note on a task that actually fits.
11. **stability**: a replan changes only what it must. Defects: the whole week shuffled for one new task; unchanged blocks moved a little for no reason.

## Metric weights

The metrics score (0 to 1) is a weighted sum of the parts below, each in 0 to 1. Fragmentation counts as 1 / (1 + short blocks per day). Deadline slack counts as 1 when the tightest task finishes a day or more early. Stability is 1 minus churn.

| Part | Weight |
| --- | --- |
| mealSleepHit | 0.3 |
| freeFloorMet | 0.2 |
| blockSizeShare | 0.2 |
| deadlineSlack | 0.1 |
| fragmentation | 0.1 |
| stability | 0.1 |

## Good bar

A candidate is good when all of these hold:

- every held-out scenario passes the gate;
- the critic mean is at least 4.0 and no criterion is below 3;
- the metrics score is at least 0.85;
- the meal and sleep hit ratio is at least 0.95;
- the free-time floor is met on every day.

The lab stops after K = 3 rounds without a better candidate (plateau). Each round tries 3 candidates. Calibration: the critic scores a fixed anchor plan every run; if the anchor score moves by more than 0.3 the critic is unreliable and the run is not trusted.

## Machine-readable copy

```json
{
  "version": "1",
  "criteria": [
    { "id": "fixed-commitments", "title": "Fixed commitments untouched" },
    { "id": "sleep", "title": "Sleep every night" },
    { "id": "meals-realistic", "title": "Meals realistic" },
    { "id": "routines-flexible", "title": "Routines flexible, preferred times kept" },
    { "id": "homework-blocks", "title": "Large named homework blocks with assignments listed" },
    { "id": "deadlines", "title": "Deadlines met, a day early when possible" },
    { "id": "free-time", "title": "Free-time floor protected" },
    { "id": "soft-commitments", "title": "Soft commitments judged sensibly" },
    { "id": "projects", "title": "Projects get steady time" },
    { "id": "overflow-honesty", "title": "Overflow and at-risk honesty" },
    { "id": "stability", "title": "Replans change only what they must" }
  ],
  "bar": { "criticMean": 4.0, "criticMin": 3, "metricsScore": 0.85, "mealSleepHit": 0.95, "freeFloorMet": 1, "gatePass": 1 },
  "K": 3,
  "tolerance": 0.3,
  "candidatesPerRound": 3,
  "weights": { "mealSleepHit": 0.3, "freeFloorMet": 0.2, "blockSizeShare": 0.2, "deadlineSlack": 0.1, "fragmentation": 0.1, "stability": 0.1 }
}
```
