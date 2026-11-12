-- Keep one streak row per (user, goal) without losing data from the duplicates.
-- The surviving row is MIN(rowid) of each group. Before the other rows are
-- deleted, it takes the group's MAX(best) and MAX(last_day), and the current
-- value from the group's row with the latest last_day (ties: lowest rowid).
UPDATE streaks SET
  best = (
    SELECT MAX(s2.best) FROM streaks s2
    WHERE s2.user_id = streaks.user_id AND COALESCE(s2.goal_id, '') = COALESCE(streaks.goal_id, '')
  ),
  last_day = (
    SELECT MAX(s2.last_day) FROM streaks s2
    WHERE s2.user_id = streaks.user_id AND COALESCE(s2.goal_id, '') = COALESCE(streaks.goal_id, '')
  ),
  "current" = (
    SELECT s2."current" FROM streaks s2
    WHERE s2.user_id = streaks.user_id AND COALESCE(s2.goal_id, '') = COALESCE(streaks.goal_id, '')
    ORDER BY COALESCE(s2.last_day, '') DESC, s2.rowid ASC
    LIMIT 1
  )
WHERE rowid IN (
  SELECT MIN(rowid) FROM streaks GROUP BY user_id, COALESCE(goal_id, '')
);
DELETE FROM streaks WHERE rowid NOT IN (
  SELECT MIN(rowid) FROM streaks GROUP BY user_id, COALESCE(goal_id, '')
);
CREATE UNIQUE INDEX IF NOT EXISTS streaks_user_goal_uq ON streaks(user_id, COALESCE(goal_id, ''));
