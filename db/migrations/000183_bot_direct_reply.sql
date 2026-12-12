SET ROLE openfox_migrator;
CREATE POLICY bot_reply_chat_select ON openfox.direct_chats FOR SELECT TO openfox_migrator
 USING (organization_id=openfox_private.current_organization_id() AND openfox_private.current_context_source() IN ('device_request','organization_worker'));
CREATE POLICY bot_reply_chat_update ON openfox.direct_chats FOR UPDATE TO openfox_migrator
 USING (organization_id=openfox_private.current_organization_id() AND openfox_private.current_context_source() IN ('device_request','organization_worker'))
 WITH CHECK (organization_id=openfox_private.current_organization_id());
CREATE POLICY bot_reply_message_insert ON openfox.direct_messages FOR INSERT TO openfox_migrator
 WITH CHECK (organization_id=openfox_private.current_organization_id() AND author_bot_id IS NOT NULL AND openfox_private.current_context_source() IN ('device_request','organization_worker'));
CREATE FUNCTION openfox_private.deliver_bot_direct_reply(p_run uuid,p_message uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,openfox,openfox_private AS $$
DECLARE item record; next_seq bigint;
BEGIN
 IF openfox_private.current_context_source() NOT IN ('device_request','organization_worker') THEN RAISE EXCEPTION 'invalid context' USING ERRCODE='42501'; END IF;
 SELECT r.bot_id,r.actor_id,r.organization_id,c.bot_direct_chat_id,m.body INTO item FROM openfox.runs r
 JOIN openfox.conversations c ON c.organization_id=r.organization_id AND c.id=r.conversation_id
 JOIN openfox.messages m ON m.organization_id=r.organization_id AND m.conversation_id=c.id AND m.id=p_message
 WHERE r.organization_id=openfox_private.current_organization_id() AND r.id=p_run AND r.bot_id=c.bot_id AND r.actor_id=c.owner_user_id
 AND r.state IN ('SUCCEEDED','FAILED','CANCELED') AND c.bot_direct_chat_id IS NOT NULL AND (m.author_bot_id=r.bot_id OR m.author_kind='SYSTEM')
 AND (openfox_private.current_context_source()='organization_worker' OR r.computer_id=openfox_private.current_actor_id());
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE openfox.direct_chats SET last_seq=last_seq+1,updated_at=clock_timestamp() WHERE organization_id=item.organization_id AND id=item.bot_direct_chat_id AND item.actor_id IN (user_low,user_high) RETURNING last_seq INTO STRICT next_seq;
 INSERT INTO openfox.direct_messages(organization_id,chat_id,id,seq,author_bot_id,client_message_id,body,request_hash)
 VALUES(item.organization_id,item.bot_direct_chat_id,p_message,next_seq,item.bot_id,p_message,item.body,p_run::text);
 INSERT INTO openfox.organization_events(organization_id,type,entity,entity_id,recipient_user_id,payload)
 SELECT c.organization_id,'direct_chat.changed','direct_chat',c.id,recipient,jsonb_build_object('chat_id',c.id) FROM openfox.direct_chats c CROSS JOIN LATERAL unnest(ARRAY[c.user_low,c.user_high]) recipient WHERE c.organization_id=item.organization_id AND c.id=item.bot_direct_chat_id;
END $$;
REVOKE ALL ON FUNCTION openfox_private.deliver_bot_direct_reply(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION openfox_private.deliver_bot_direct_reply(uuid,uuid) TO openfox_app;
RESET ROLE;
