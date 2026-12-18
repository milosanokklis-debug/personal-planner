# work-tokens: before and after

Work mode screens at 1440x900 and 390x844 (mock hub, work lane), shot with `SHOT=before|after SHOT_DIR=work-tokens npx playwright test screenshots`.

| Screen | Before | After |
|---|---|---|
| Dashboard | before-dashboard-desktop.png, before-dashboard-phone.png | after-dashboard-desktop.png, after-dashboard-phone.png |
| Console | before-console-desktop.png, before-console-phone.png | after-console-desktop.png, after-console-phone.png |
| Projects | before-projects-desktop.png, before-projects-phone.png | after-projects-desktop.png, after-projects-phone.png |
| Job | before-job-desktop.png, before-job-phone.png | after-job-desktop.png, after-job-phone.png |

They match. A pixel diff of each pair shows 100 to 550 differing pixels of 330k to 1.3M (2365 on the dashboard phone, with a channel delta of 2 at most). Those are small areas of text or animation timing, with no colour shift: the change moves only `--wm-dur-hover` and `--wm-dash-radius` onto `--base-*` at equal values. No alpha variant moved.
