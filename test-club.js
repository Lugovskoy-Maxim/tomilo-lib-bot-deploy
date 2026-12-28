const test = require("node:test"),
  assert = require("node:assert/strict");
const { setupClub, award, schedule, launch, floodGuard } = require("./club");
const { rank, card } = require("./reader-card");
test("Moscow schedules include daily and Sunday weekly slots", () => {
  const at = (h) => schedule(Date.parse("2026-12-27T" + h + ":00:00Z"));
  assert.equal(at(14).period, "week");
  assert.equal(at(16).period, "day");
  assert.equal(at(15), null);
});
test("Main App and private fallback", () => {
  const me = { username: "reader" };
  assert.equal(launch(me), "https://t.me/reader?start=library");
  assert.equal(
    launch({ ...me, has_main_web_app: true }),
    "https://t.me/reader?startapp=library",
  );
});
test("one attempt per linked site account and expiry", () => {
  const s = { scores: {}, quiz: { correct: 2, answers: {}, until: 200 } };
  award(s, "abc", 2, 1);
  award(s, "abc", 2, 2);
  award(s, "def", 0, 1);
  award(s, "def", 2, 3);
  award(s, "ghi", 2, 200);
  assert.deepEqual(s.scores, { abc: 1 });
});
test("member tags and PNG", () => {
  assert.equal(rank(90), "Боевой император");
  for (let i = 0; i <= 200; i++) assert.ok(rank(i).length <= 16);
  assert.equal(
    card({ username: "Читатель", level: 3 }).subarray(1, 4).toString(),
    "PNG",
  );
});
test("repeated messages isolated by sender", () => {
  const check = floodGuard(),
    m = { from: { id: 1 }, text: "одно и то же сообщение" };
  assert.equal(check(m), false);
  assert.equal(check(m), false);
  assert.equal(check(m), true);
  assert.equal(check({ ...m, from: { id: 2 } }), false);
});
test("group command routing, tags, manual overrides and inline links", async (t) => {
  const fs = require("node:fs"),
    dir = fs.mkdtempSync("/tmp/club-");
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const handlers = {},
    calls = [];
  const bot = {
    on: (k, f) => (handlers[k] = f),
    getMe: async () => ({ username: "test" }),
    getChat: async () => ({ id: -1, type: "supergroup" }),
    getChatMember: async (_, id) => ({
      status: "member",
      tag: id === 1 ? "Мой тег" : undefined,
    }),
    setMyCommands: async () => {},
    _request: async (_, o) => calls.push(o.form),
    sendMessage: async (...a) => calls.push(a),
    answerInlineQuery: async (_, a) => calls.push(a),
  };
  await setupClub(bot, {
    config: { siteUrl: "https://tomilo-lib.ru", statePath: dir + "/state" },
    apiFetch: async (p) => ({
      data: p.startsWith("/titles")
        ? [{ title: "Book", slug: "a" }]
        : { linked: true, level: 10 },
    }),
  });
  for (const id of [1, 2])
    await handlers.message({
      chat: { id: -1 },
      from: { id },
      text: "/library",
    });
  await handlers.inline_query({ id: 42, query: "Book" });
  assert.deepEqual(
    calls.filter((r) => r.tag),
    [{ chat_id: -1, user_id: 2, tag: "Воин" }],
  );
  assert.equal(
    calls[0][2].reply_markup.inline_keyboard[0][0].url,
    "https://t.me/test?start=library",
  );
  assert.match(calls.at(-1)[0].input_message_content.message_text, /titles\/a/);
});
