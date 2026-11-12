DELETE FROM streaks WHERE rowid NOT IN (
  SELECT MIN(rowid) FROM streaks GROUP BY user_id, COALESCE(goal_id, '')
);
CREATE UNIQUE INDEX IF NOT EXISTS streaks_user_goal_uq ON streaks(user_id, COALESCE(goal_id, ''));
