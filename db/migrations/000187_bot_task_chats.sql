SET ROLE openfox_migrator;
ALTER TABLE openfox.conversations ADD COLUMN bot_task_id uuid,
    ADD FOREIGN KEY (organization_id, bot_task_id) REFERENCES openfox.tasks (organization_id, id),
    ADD CHECK (bot_task_id IS NULL OR (bot_id IS NOT NULL AND NOT bot_main AND bot_direct_chat_id IS NULL));
CREATE INDEX bot_task_chats ON openfox.conversations (organization_id,bot_task_id,owner_user_id) WHERE bot_task_id IS NOT NULL;
ALTER TABLE openfox.runs DROP CONSTRAINT runs_actor_shape, ADD CONSTRAINT runs_actor_shape CHECK (
        (bot_id IS NULL AND agent_id IS NOT NULL AND space_id IS NOT NULL AND bot_entry IS NULL)
        OR (bot_id IS NOT NULL AND agent_id IS NULL AND actor_id IS NOT NULL AND bot_entry IS NOT NULL
            AND bot_entry IN ('dm','mention','summon','automation') AND task_id IS NULL AND workspace_selection IS NULL)
    );
RESET ROLE;
