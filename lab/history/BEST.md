# Best candidate so far

Updated after round 6.

Candidate: production-A1-9f9dad-A3-0b6cd3-A1-294361-A1-89bd52
Found in round: 5
Quality: 0.60
Phase: A

Why:
Defect: every homework and task block is titled only 'Homework time' or 'Task time' and names no assignment. The critic flagged this under homework-blocks in all 13 tuning scenarios (weekly-11-09, midweek-11-09, midweek-11-16, weekly-11-23, midweek-11-23, midweek-11-30, weekly-12-07, midweek-12-07, deadline-11-30, and the four stress scenarios), and homework-blocks is the lowest criterion at 2.00. Cause: the critic sees only each block's title. mergeTaskBlocks in src/lib/planner/place/merge.ts hard-codes the generic title even though the block's items list already holds the assignment titles. Fix (placement code, deterministic, no model call): a new exported blockTitle(key, items, maxNames) builds titles like 'Homework: SYS-320 Final Project, COR-201 draft (+1 more)'. It lists distinct assignments by ref, in block order. It falls back to the generic title when maxNames is 0 or no item has a name. A new PlacementConfig key, blockTitleItems, sets the limit. Its default is 0, so production behaviour and every existing test that expects 'Homework time'/'Task time' stay as they are; this candidate sets it to 3. Placement times, items and blockKey are unchanged, so deadlines, free time and meals are not affected. Stability: apply.ts matches stored rows by category, title and times, and the new titles are deterministic for the same content. So churn can rise only when a block's assignments actually change, plus a one-time replacement of rows stored under the old generic titles. Added tests/planner/place-block-title.test.ts with 5 tests: generic at 0; distinct names in order with a '+N more' overflow; fallback when names are blank; the default config keeps 'Homework time'; and with blockTitleItems 3 every merged block's title equals its prefix plus its distinct item names, including 'Task: Invoice', with no validate errors. No existing test changed. typecheck passes, lint shows 0 errors (the same 107 warnings as before), and all 36 planner test files pass (422 tests). Stages, prompts and all other placement values are the same as the parent.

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
    "defaultEstimateMin": 45,
    "mealGapMin": 90,
    "longMealGapMin": 330,
    "blockTitleItems": 3
  }
}
```
