# Best candidate so far

Updated after round 3.

Candidate: production-A1-9f9dad-A3-0b6cd3
Found in round: 2
Quality: 0.56
Phase: A

Why:
Defect: 10-15 min homework/task fragments that are too short to be useful (homework-blocks in midweek-11-16, weekly-11-23, midweek-11-23, midweek-12-07 and midweek-11-30), plus a '[redacted]' task given 60 min against a saved 2h estimate. To-dos with no estimate default to 30 min, below chunkMin 45. firstFit then drops them into any small gap whenever joinStarts finds no same-kind block to join. Raising defaultEstimateMin to 45 makes un-estimated to-dos full chunks, which are placed as real blocks with recovery tails, not slivers. It also gives a little more margin to tasks whose real effort is underestimated. This is combined with the meal-order code change (mealGapMin 90). Stages and prompts are the same as the parent.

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
    "mealGapMin": 90
  }
}
```
