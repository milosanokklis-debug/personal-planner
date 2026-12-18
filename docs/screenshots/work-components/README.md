# work-components: before and after

Work mode screens at 1440x900 and 390x844 (mock hub, work lane), shot with
`SHOT=before|after SHOT_DIR=work-components SHOT_PAGES="dashboard=/ops/work-mode?lane=work,console=/ops/work-mode/console?lane=work,projects=/ops/work-mode/projects?lane=work,job=/ops/work-mode/job/job-w1,new=/ops/work-mode/new?lane=work" npx playwright test screenshots`.
Before is `src/components` at origin/main (4c262d7); after is this branch.

| Screen | Before | After |
|---|---|---|
| Dashboard | before-dashboard-desktop.png, before-dashboard-phone.png | after-dashboard-desktop.png, after-dashboard-phone.png |
| Console | before-console-desktop.png, before-console-phone.png | after-console-desktop.png, after-console-phone.png |
| Projects | before-projects-desktop.png, before-projects-phone.png | after-projects-desktop.png, after-projects-phone.png |
| Job | before-job-desktop.png, before-job-phone.png | after-job-desktop.png, after-job-phone.png |
| New job | before-new-desktop.png, before-new-phone.png | after-new-desktop.png, after-new-phone.png |

What changes: buttons, inputs and selects come from `WmButton`/`WmInput`/`WmTextarea`/`WmSelect`
(`src/components/work-mode/controls.tsx`). On phones every control is 44px tall (32px from md up), so phone forms
and headers grow a little; button labels use the 13.5px `text-md` token instead of 13px. The job and project header
chips are `StatusChip`. Colours are the same `wm-*` tokens.
