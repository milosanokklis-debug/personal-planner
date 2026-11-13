-- Merged task blocks: the chunks a block carries (JSON array of {ref,title,minutes}) and its colour key.
ALTER TABLE planned_sessions ADD COLUMN items TEXT;
ALTER TABLE planned_sessions ADD COLUMN block_key TEXT;
