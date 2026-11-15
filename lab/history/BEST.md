# Best candidate so far

Updated after round 1.

Candidate: production-A1-cd6fe0
Found in round: 1
Quality: 0.53
Phase: A

Why:
Defect: the placement code and the input builder disagree about the task horizon. src/lib/planner/inputs.ts filters tasks using placement config taskHorizonDays, but isTaskProject in src/lib/planner/place/overflow.ts hard-coded 14 days. place.ts uses that function to decide whether a deadline project is scheduled like a task (2x weekly, earliest-deadline-first, as task blocks) or like a weekly project (base plus deadline extra). So any candidate that set taskHorizonDays changed which tasks were included but not how deadline projects were placed, and the two stages disagreed about which projects counted as tasks. Fix: isTaskProject now takes a horizonDays argument that defaults to DEFAULT_PLACEMENT_CONFIG.taskHorizonDays, and both call sites in place.ts pass cfg(input).taskHorizonDays. With the default config the output is unchanged, so all other values stay as in the parent (production). This makes taskHorizonDays a real setting for later phase-B tuning. Tests added (none changed): tests/planner/place.test.ts 'task horizon from config'. A project due in 25 days gets 180 min of project blocks under the default horizon and 240 min of task blocks with taskHorizonDays 30. Checks: npm run typecheck is clean, npm run lint has 0 errors, npx vitest run tests/planner passed (32 files, 408 tests; the two new tests passed again after the typecheck fix).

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
