# Best candidate so far

Updated after round 1.

Candidate: production-A1-9f9dad
Found in round: 1
Quality: 0.54
Phase: A

Why:
Defect: homework split into slivers. This matches the homework-blocks rubric defect 'six 15 minute slivers' and lowers the blockSizeShare and fragmentation metrics. A to-do shorter than chunkMin (45 min, often the 30 min default estimate) is placed by firstFit at the earliest free slot. When that slot is not right after another homework chunk, mergeTaskBlocks cannot join them, so the short to-do stays a block under 45 min. This happens, for example, when a priority-2 essay must sit in best hours and a priority-1 worksheet takes the 08:00 gap before it. Fix in place.ts: a new joinStarts step lists the end of each placed homework or task chunk's recovery tail on the same day, as long as the joined block would stay within mergedMaxMin. findTaskSlot tries those starts first for a short chunk. Every existing rule still applies: the day-before limit comes before the due-time limit, the best-hours preference, the school holiday rule, the free-time floor guard, and the full chunk plus tail must be free. So the change never makes a deadline later or cuts the free floor. keyOf in merge.ts is now exported so placement can match the homework/task key. Placement config, stages and prompts are the same as the production parent. Added tests/planner/place-join.test.ts: (1) a 20 min to-do joins an essay block, giving one 80 min 'Homework time' block that lists both; (2) a short non-school to-do does not join a homework block. No existing test changed. typecheck passes, lint shows 0 errors (none in the edited files), and all 33 planner test files pass (408 tests). Side note: in lab/score/metrics.ts, freeFloorMet counts 'free' category blocks as busy time. The planner fills every gap with free blocks, so this metric will be near 0 for every candidate. That file is outside this phase and was left unchanged.

Stages and placement:
```json
{
  "stages": {
    "extractor": {
      "enabled": true,
      "model": "sonnet"
    },
    "reviewer": {
      "enabled": true,
      "model": "sonnet"
    },
    "conflict": {
      "enabled": true,
      "model": "sonnet"
    }
  },
  "placement": {
    "travelMin": 15,
    "freeMin": 10,
    "floorMin": 60,
    "weeklyMin": 120,
    "chunkMin": 45,
    "chunkMax": 90,
    "mergedMaxMin": 180,
    "maxFreeMin": 240,
    "freezeMs": 10800000,
    "taskHorizonDays": 14,
    "defaultEstimateMin": 30
  }
}
```
