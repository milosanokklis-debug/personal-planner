# Best candidate so far

Updated after round 4.

Candidate: production-A1-9f9dad-A3-0b6cd3-A1-294361
Found in round: 4
Quality: 0.59
Phase: A

Why:
Defect: on shift and long-class days lunch lands at 3:40-5:15pm, 6-8.5 h after breakfast. The plan gives no warning about it and no advice about eating during the shift. The critic flagged this in 10 of 11 tuning scenarios: meals-realistic in weekly-11-09, midweek-11-09, midweek-11-16, weekly-11-23, midweek-11-23, midweek-11-30, weekly-12-07, midweek-12-07, deadline-11-30, stress-a441c018 and stress-dbf7bbd0. Overflow-honesty also says 'no warning mentions the long meal gap' in midweek-11-16, deadline-11-30 and stress-a441c018. Cause: placeAndValidate widens the lunch window to 07:30-18:15. Meals may not overlap fixed blocks (validation treats an overlap as an error). So once a shift covers midday, the only slot left is after it, and nothing tells the user. Fix in place.ts: a new warnMealGaps step runs after placeRoutines. It emits a deterministic 'meal-gap' PlaceWarning for each day where consecutive meals are more than longMealGapMin apart (new PlacementConfig key, default 330) and a fixed or soft commitment of 120 min or more fills the gap. The warning names that commitment, gives the local times, and says to pack a meal or snack to eat during it. Placement itself does not change, so there is no churn or deadline risk. These warnings reach the plan summary and the reviewer input, so the reviewer can build on them. Ordinary days (lunch 12:30, dinner 18:30, about 5.25 h apart) do not trigger it. Added tests/planner/place-meal-gap.test.ts with 5 tests: a shift over lunch gives one warning naming the shift; an ordinary day gives none; an afternoon class at the default threshold gives none; the threshold follows longMealGapMin; and a long gap with no long commitment inside it gives none. No existing test changed. typecheck passes, lint shows 0 errors (107 pre-existing warnings, none in the edited files), and all 35 planner test files pass (417 tests). The other placement values, stages and prompts are the same as the parent.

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
    "longMealGapMin": 330
  }
}
```
