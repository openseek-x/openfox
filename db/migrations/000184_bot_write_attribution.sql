SET ROLE openfox_migrator;
ALTER TABLE openfox.task_comments ADD COLUMN author_bot_id uuid,
 ADD FOREIGN KEY(organization_id,author_bot_id) REFERENCES openfox.bots(organization_id,id),
 ADD CHECK(author_bot_id IS NULL OR (author_user_id IS NOT NULL AND author_agent_id IS NULL));
RESET ROLE;
