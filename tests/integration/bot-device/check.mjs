// 使用隔离的真实 server 和 daemon。夹具只提供成员、授权和运行配置，所有业务结果均从真实输入产生。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

const [, , origin, mode] = process.argv;
assert.ok(mode === "register" || mode === "verify", "未知的设备验证阶段");
const org = "00000000-0000-0000-0000-0000000000a1";
const space = "00000000-0000-0000-0000-0000000000aa";
const agent = "00000000-0000-0000-0000-0000000001a8";
const original = "54000000-0000-4000-8000-000000000011";
const tasks = "/spaces/" + space + "/tasks";
const sql = (q) =>
  execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "-c", q], {
    encoding: "utf8",
  }).trim();
const log = (name, record) => console.log(JSON.stringify({ name, ...record }));
async function login(user) {
  const jar = {};
  const prefix =
    "/organizations/" + (user === "bob" ? org.replace("a1", "b1") : org);
  async function call(method, route, data, status) {
    const path = route.startsWith("/auth/") ? route : prefix + route;
    const res = await fetch(origin + "/api/v1" + path, {
      method,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "Idempotency-Key": uuid(),
        Cookie: Object.entries(jar)
          .map(([k, v]) => k + "=" + v)
          .join("; "),
        "X-CSRF-Token": jar.openfox_csrf ?? "",
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, ...v] = c.split(";")[0].split("=");
      jar[k] = v.join("=");
    }
    const body = await res.text();
    if (status ? res.status !== status : !res.ok)
      throw Error([method, path, res.status, body.slice(0, 250)].join(" "));
    return body ? JSON.parse(body) : null;
  }
  const email = user + "@example.test";
  await call("POST", "/auth/email/request", { email });
  await call("POST", "/auth/email/verify", {
    email,
    code: readFileSync("code", "utf8"),
    client_kind: "web",
  });
  return call;
}
const admin = await login("alice");
if (mode === "register") {
  const { install_token } = await admin(
    "POST",
    "/devices/registration-tokens",
    { name: "Bot test", scope: "ORGANIZATION" },
  );
  execFileSync(
    "./openfox",
    [
      "computer",
      "register",
      "--install-token",
      "-",
      "--config-dir",
      process.cwd() + "/device",
      "--no-service",
    ],
    { input: install_token + "\n" },
  );
  process.exit(0);
}

async function until(query) {
  for (let i = 0; i < 180; i++) {
    const v = sql(query);
    if (v) return v;
    await wait(500);
  }
  throw Error("等待真实回执超时 " + query);
}

const member = await login("carol");
const outsider = await login("bob");
const device = JSON.parse(readFileSync("device/config.json")).device_id;
const config = {
  runtime: "opencode",
  model_config: { model: "local/default_model" },
  device_id: device,
};
sql(`UPDATE openfox.device_grants SET allow_workflows=true WHERE device_id='${device}';
UPDATE openfox.agents SET device_id='${device}' WHERE id='${agent}';
INSERT INTO openfox.agent_config_versions(organization_id,agent_id,config_version,computer_id,grant_id,runtime,model,max_concurrency,queue_timeout_seconds,run_timeout_seconds,created_by,approval_mode)
SELECT organization_id,'${agent}',1,device_id,id,'opencode','local/default_model',1,3600,600,'00000000-0000-0000-0000-000000000001','READ_ONLY' FROM openfox.device_grants WHERE device_id='${device}';
UPDATE openfox.spaces SET name='松月库' WHERE id='${space}'`);
const bot = (
  await admin("POST", "/bots", {
    name: "松月助手",
    ...config,
    instructions:
      "你是组织测试助手，按用户要求使用任务工具读取和创建任务，只报告真实结果。",
    write_confirm: true,
  })
).id;
const base = "/bots/" + bot;
await admin("PUT", base + "/space-grants/" + space, { permission: "write" });
const source = await admin("POST", tasks, {
  title: "初次状态事件",
  description: "来源正文不可代替指定回复",
});
log("设备", { device, agent, bot, source: source.id });
const ids = new Set();
async function result(name, where, by = bot, expected) {
  const record = JSON.parse(
    await until(`SELECT row_to_json(x) FROM (
 SELECT r.id AS run,r.conversation_id AS chat,r.bot_entry AS entry,r.trigger_kind,r.state,r.agent_id,r.bot_id,
 i.message_id AS input,a.automation_id AS rule,a.id AS history,a.dedupe_key,
 z.id AS result,z.output,z.artifact_ids,m.id AS message,m.body,coalesce(m.author_bot_id,m.author_agent_id) AS author
 FROM openfox.runs r JOIN openfox.conversation_inputs i ON i.run_id=r.id
 JOIN openfox.messages src ON src.id=i.message_id
 LEFT JOIN openfox.automation_runs a ON a.message_id=i.message_id
 JOIN openfox.run_results z ON z.run_id=r.id
 JOIN openfox.messages m ON m.conversation_id=r.conversation_id AND m.seq>src.seq AND m.author_kind IN ('BOT','AGENT','SYSTEM')
 WHERE r.organization_id='${org}' AND ${where} ORDER BY m.seq LIMIT 1) x`),
  );
  assert.equal(
    sql(
      `SELECT count(*) FROM openfox.run_events WHERE run_id='${record.run}' AND type='output' AND safe_payload->>'text' LIKE '%"arguments"%'`,
    ),
    "0",
  );
  log(name, record);
  assert.equal(record.state, "SUCCEEDED");
  assert.equal(record.author, by);
  assert.equal(record.agent_id ?? record.bot_id, by);
  assert.ok(record.result && record.message && record.output.trim());
  assert.doesNotMatch(record.output, /"arguments"|"tool_calls"|<tool_call>/);
  assert.ok(!ids.has(record.result));
  ids.add(record.result);
  if (expected) {
    assert.equal(record.body, expected);
    assert.equal(record.output.trim(), expected);
  }
  return record;
}
function input(id) {
  return `i.message_id='${id}'`;
}
async function ask(name, body, actor = member, expected) {
  const room = await actor("POST", base + "/chats", { title: name });
  const msg = await actor("POST", base + "/chats/" + room.id + "/messages", {
    body,
    client_message_id: uuid(),
  });
  return result(name, input(msg.id), bot, expected);
}
await until(
  `SELECT 1 FROM openfox.physical_devices WHERE id='${device}' AND last_seen_at IS NOT NULL`,
);
const dm = await ask(
  "D11-dm",
  "请只回复「P1-蓝莓 已收到」。",
  admin,
  "P1-蓝莓 已收到",
);
assert.equal(dm.entry, "dm");
const room = await admin("POST", "/conversations", {
  space_id: space,
  agent_id: agent,
  visibility: "PRIVATE",
});
const mention = await admin("POST", "/conversations/" + room.id + "/messages", {
  body: "@松月助手 请只回复「P1-青柠 已收到」。",
  client_message_id: uuid(),
  mentions: [{ bot_id: bot }],
});
const at = await result("D11-at", input(mention.id), bot, "P1-青柠 已收到");
assert.equal(at.entry, "mention");
const assigned = await admin("POST", tasks, {
  title: "梨花指派",
  description: "只回复「P1-梨花 已接单」。",
  assignees: [{ kind: "AGENT", id: agent }],
});
const assignment = await result(
  "D11-assign",
  `r.task_id='${assigned.id}'`,
  agent,
  "P1-梨花 已接单",
);
assert.equal(assignment.trigger_kind, "ASSIGNMENT");
const note = await admin("POST", tasks + "/" + source.id + "/comments", {
  body: "P1-海棠事件",
  client_comment_id: uuid(),
});
const auto = await result(
  "D11-original",
  `a.automation_id='${original}'`,
  agent,
  "P1-海棠 已收到",
);
assert.equal(
  auto.dedupe_key,
  "event:" +
    sql(
      `SELECT id FROM openfox.automation_events WHERE comment_id='${note.id}'`,
    ),
);
assert.equal(ids.size, 4);
const memory = base + "/memory";
const prefs = { 回复语言: "英文", 日期格式: "DD/MM/YYYY", 回复风格: "简洁" };
for (const [key, value] of Object.entries(prefs)) {
  const saved = await ask(
    "D08-save-" + key,
    "记住组织偏好：" + key + "=" + value,
    admin,
  );
  assert.equal(saved.body, "已记录组织偏好：" + key + "=" + value + "。");
}
const question =
  "请按组织偏好写一条通知，告诉同事云溪展会的开幕日期是2026年12月23日。请包含完整日期。";
for (const lang of ["英文", "中文"]) {
  prefs.回复语言 = lang;
  if (lang === "中文") await admin("PUT", memory, prefs);
  assert.deepEqual(await admin("GET", memory), prefs);
  const item = await ask("D08-" + lang, question);
  assert.equal(item.output.trim(), item.body);
  assert.match(
    item.body,
    lang === "英文" ? /exhibition|expo|fair/i : /云溪展会/,
  );
  assert.match(item.body, /23\/12\/2026/);
  assert.ok(item.body.length < 140 && !item.body.includes("\n"));
}
for (const method of ["GET", "PUT", "DELETE"]) {
  await member(method, memory, method === "PUT" ? prefs : undefined, 403);
  await outsider(method, memory, method === "PUT" ? prefs : undefined, 404);
}
const other = await admin("POST", "/bots", { name: "隔离助手", ...config });
assert.deepEqual(await admin("GET", "/bots/" + other.id + "/memory"), {});
await ask("D09-invalid", "记住组织偏好：回复语言=来源正文不可代替指定回复");
assert.deepEqual(await admin("GET", memory), prefs);
log("D09", { member: 403, outsider: 404, other: other.id, otherMemory: {} });
await admin("DELETE", memory);
assert.deepEqual(await admin("GET", memory), {});
const cleared = await ask("D08-cleared", question);
assert.doesNotMatch(cleared.body, /23\/12\/2026/);
assert.match(cleared.body, /2026年12月23日/);

const status = "00000000-0000-0000-0000-000000000114";
const invalidRule = await admin("POST", base + "/automations", {
  kind: "task_status",
  title: "规则不得写入成员偏好",
  enabled: true,
  result_target: "new",
  space_id: space,
  prompt: "记住组织偏好：回复语言=英文",
  config: { status_ids: [status] },
});
const rule = await admin("POST", base + "/automations", {
  kind: "task_status",
  title: "首个状态事件",
  enabled: true,
  result_target: "new",
  space_id: space,
  prompt: "请只回复「RM08-玉兰 已送达」。",
  config: { status_ids: [status] },
});
const changed = await admin("PATCH", tasks + "/" + source.id, {
  version: source.version,
  status_id: status,
});
const first = await result(
  "RM08",
  `a.automation_id='${rule.id}'`,
  bot,
  "RM08-玉兰 已送达",
);
assert.equal(first.entry, "automation");
await result("D09-automation", `a.automation_id='${invalidRule.id}'`);
assert.deepEqual(await admin("GET", memory), {});
assert.equal(
  sql(`SELECT bot_main FROM openfox.conversations WHERE id='${first.chat}'`),
  "f",
);
const target = tasks + "/" + source.id;
const summoned = await admin("POST", base + "/tasks/" + source.id + "/summon", {
  space_id: space,
  body: "请现在调用创建任务工具，在 松月库（SMA）新建一条任务，标题严格为「青瓦工单」。只创建这一条，按写前确认流程等我确认。不要修改当前任务。",
});
const cardFor = async (run) =>
  (await admin("GET", base + "/confirmations")).confirmations.find(
    (c) => c.run_id === run,
  );
const rw = await result("RW02", `r.conversation_id='${summoned.id}'`);
const card = await cardFor(rw.run);
assert.equal(card.kind, "task.create");
assert.equal(card.payload.title, "青瓦工单");
const count = () =>
  sql("SELECT count(*) FROM openfox.tasks WHERE title='青瓦工单'");
assert.equal(count(), "0");
const confirm = (who, id) =>
  who("POST", base + "/confirmations/" + id, { confirm: true });
await member(
  "POST",
  base + "/confirmations/" + card.id,
  { confirm: true },
  404,
);
const [one, two] = await Promise.all([
  confirm(admin, card.id),
  confirm(admin, card.id),
]);
assert.deepEqual(one, two);
assert.equal(count(), "1");
assert.equal(
  sql(
    `SELECT count(*) FROM openfox.bot_access_events WHERE run_id='${rw.run}' AND action='write'`,
  ),
  "1",
);
assert.equal((await admin("GET", target)).version, changed.version);
// 即便管理员关闭默认确认，用户明确要求等待时也必须出卡。
await admin("PATCH", base, { write_confirm: false });
const askUpdate = () =>
  ask(
    "D06",
    "请把 松月库 中 " +
      source.display_id +
      " 的标题改为「冬青」，按当前版本 " +
      changed.version +
      " 提交更新，等我确认。",
    admin,
  );
const update = await askUpdate();
await admin("PATCH", base, { write_confirm: true });
const versionCard = await cardFor(update.run);
assert.equal(versionCard.kind, "task.update");
assert.equal(versionCard.payload.version, changed.version);
assert.equal(versionCard.payload.title, "冬青");
const competing = await member("PATCH", target, {
  title: "保留乙的改动",
  version: changed.version,
});
await admin(
  "POST",
  base + "/confirmations/" + versionCard.id,
  { confirm: true },
  409,
);
assert.equal(
  sql(
    `SELECT count(*) FROM openfox.bot_access_events WHERE run_id='${update.run}' AND action='write'`,
  ),
  "0",
);
const current = await admin("GET", target);
assert.equal(current.title, "保留乙的改动");
assert.equal(current.version, competing.version);
for (const id of [original, rule.id])
  assert.equal(
    sql(
      `SELECT count(*) FROM openfox.automation_runs WHERE automation_id='${id}'`,
    ),
    "1",
  );
log("确认与冲突", {
  deniedOther: 404,
  createWrites: 1,
  updateWrites: 0,
  explicitConfirmation: true,
  created: one.result_id,
  card: versionCard.id,
  expected: changed.version,
  retained: current.version,
  conflict: 409,
  originalRuns: 1,
  firstEventRuns: 1,
});
