SET ROLE openfox_migrator;
ALTER TABLE openfox.bots ADD COLUMN memory jsonb NOT NULL DEFAULT '{}';
-- 只允许契约内的枚举值，即使绕过表单也不能把对话或空间原文写入组织记忆。
ALTER TABLE openfox.bots ADD CONSTRAINT bot_memory_preferences CHECK (
    jsonb_typeof(memory) = 'object'
    AND memory - ARRAY['回复语言','日期格式','回复风格'] = '{}'::jsonb
    AND (NOT memory ? '回复语言' OR memory->'回复语言' IN ('"中文"', '"英文"'))
    AND (NOT memory ? '日期格式' OR memory->'日期格式' IN ('"YYYY-MM-DD"', '"DD/MM/YYYY"', '"MM/DD/YYYY"'))
    AND (NOT memory ? '回复风格' OR memory->'回复风格' IN ('"简洁"', '"详细"'))
);
RESET ROLE;
GRANT UPDATE(memory) ON openfox.bots TO openfox_app;
