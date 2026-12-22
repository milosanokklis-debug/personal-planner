-- Images an agent attached to its own console or job reply (opsctl console attach / opsctl job attach): the caption, and
-- the one chat that may show the image, 'console:<lane>' or 'job:<job id>'. Both NULL for the owner's uploads.
ALTER TABLE ops_attachments ADD COLUMN caption TEXT;
ALTER TABLE ops_attachments ADD COLUMN agent_target TEXT;
CREATE INDEX ops_attachments_agent_target ON ops_attachments(agent_target, created_at) WHERE agent_target IS NOT NULL;
