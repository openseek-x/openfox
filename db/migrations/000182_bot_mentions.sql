SET ROLE openfox_migrator;
ALTER TABLE openfox.conversation_inputs ADD COLUMN target_bot_id uuid,
 ADD FOREIGN KEY (organization_id,target_bot_id) REFERENCES openfox.bots(organization_id,id),
 ADD CHECK (num_nonnulls(target_agent_id,target_bot_id)<=1);
ALTER TABLE openfox.conversations ADD COLUMN bot_direct_chat_id uuid,
 ADD FOREIGN KEY (organization_id,bot_direct_chat_id) REFERENCES openfox.direct_chats(organization_id,id),
 ADD CHECK (bot_direct_chat_id IS NULL OR (bot_id IS NOT NULL AND NOT bot_main));
CREATE UNIQUE INDEX bot_direct_chat_thread ON openfox.conversations(organization_id,bot_direct_chat_id,bot_id,owner_user_id) WHERE bot_direct_chat_id IS NOT NULL;
ALTER TABLE openfox.direct_messages ALTER COLUMN author_id DROP NOT NULL, ADD COLUMN author_bot_id uuid,
 ADD FOREIGN KEY (organization_id,author_bot_id) REFERENCES openfox.bots(organization_id,id),
 ADD CHECK (num_nonnulls(author_id,author_bot_id)=1);
RESET ROLE;
