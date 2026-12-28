const fs = require("node:fs"),
  path = require("node:path");
const { randomInt, randomBytes } = require("node:crypto");
const { rank, card, badge } = require("./reader-card");
const { absoluteMediaUrl } = require("./card-media");
const { downloadCover } = require("./cover-source");
const commands = {
  library: "Открыть библиотеку",
  profile: "Показать свою карточку в чате",
  quiz: "Угадать тайтл по обложке",
  notifications: "Уведомления о главах",
  top: "Топ дня или /top week",
  search: "Поиск по названию",
};
const menu = Object.entries(commands).map(([command, description]) => ({
  command,
  description,
}));
function launch(me, action = "library") {
  const url = "https://t.me/" + me.username;
  return action === "library" && me.has_main_web_app
    ? url + "?startapp=library"
    : url + "?start=" + action;
}
function keyboard(text, url) {
  return { reply_markup: { inline_keyboard: [[{ text, url }]] } };
}
function schedule(now) {
  const iso = new Date(now + 10800000).toISOString();
  const hour = iso.slice(11, 13);
  if (
    hour !== "19" &&
    !(hour === "17" && new Date(now + 10800000).getUTCDay() === 0)
  )
    return null;
  return { date: iso.slice(0, 10), period: hour === "17" ? "week" : "day" };
}
function floodGuard() {
  const recent = new Map();
  return (msg) => {
    const now = Date.now(),
      id = msg.from.id;
    const text = (msg.text || msg.caption || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return false;
    const rows = (recent.get(id) || []).filter((r) => now - r.time < 20000);
    rows.push({ time: now, text: text.slice(0, 512) });
    recent.set(id, rows.slice(-10));
    if (recent.size > 3000) recent.delete(recent.keys().next().value);
    return (
      rows.filter((r) => now - r.time < 5000).length >= 8 ||
      (text.length >= 12 &&
        rows.filter((r) => r.text === text.slice(0, 512)).length >= 3) ||
      (/https?:\/\/|t\.me\//.test(text) &&
        /быстрый заработок|гарантированный доход|удвою депозит|раздача крипты/.test(
          text,
        ))
    );
  };
}
function award(state, id, choice, now) {
  const q = state.quiz;
  if (!q || now >= q.until) return "Раунд завершён.";
  if (Object.hasOwn(q.answers, id)) return "Ответ уже принят.";
  q.answers[id] = choice;
  if (q.correct !== choice) return "Мимо. Попробуйте в следующем раунде!";
  const points = (state.scores[id] = (state.scores[id] || 0) + 1);
  return "Верно! +1 ★  •  " + badge(points) + "  •  Всего " + points;
}
async function setupClub(
  bot,
  { apiFetch, config, forward, waitForMessageSlot },
) {
  let me = await bot.getMe();
  const group = await bot.getChat(config.telegramChaptersChatId);
  if (group.type !== "supergroup") {
    bot.on("message", (msg) => {
      if (msg.chat.type !== "private") forward(msg);
    });
    return;
  }
  config.groupUsername = group.username;
  const chat = group.id;
  const file = path.join(path.dirname(config.statePath), "reader-club.json");
  const state = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : { scores: {}, tags: {} };
  function save() {
    fs.writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(file + ".tmp", file);
  }
  function log(e) {
    console.warn("[CLUB]", e.status || e.code || e.name);
  }
  const run =
    (fn) =>
    (...args) =>
      fn(...args).catch(log);
  const info = async (id) => {
    const r = await apiFetch("/telegram/bot/user/" + id);
    return r.data ?? r;
  };
  const catalog = async (route) => {
    const r = await apiFetch("/titles/" + route, {
      signal: AbortSignal.timeout(6000),
    });
    return (r.data || []).filter(
      (t) => t.title && t.slug && !t.isAdult && parseInt(t.ageLimit) !== 18,
    );
  };
  const url = (t) => config.siteUrl + "/titles/" + encodeURIComponent(t.slug);
  const search = (q) =>
    catalog("search?limit=8&q=" + encodeURIComponent(q.slice(0, 100)));
  const top = (p) => catalog("top/" + p + "?limit=25");
  const library = () => keyboard("📚 Моя библиотека", launch(me));
  const tags = new Map(),
    spam = floodGuard();
  async function sync(id) {
    if (Date.now() - (tags.get(id) || 0) < 3600000) return;
    tags.set(id, Date.now());
    const user = await info(id);
    if (!user.linked && !state.tags[id]) return;
    const member = await bot.getChatMember(chat, id);
    if (
      member.status !== "member" ||
      (member.tag && member.tag !== state.tags[id])
    )
      return;
    const tag = user.linked ? rank(user.level) : "";
    if (tag === (member.tag || "")) return;
    await bot._request("setChatMemberTag", {
      form: { chat_id: chat, user_id: id, tag },
    });
    if (tag) state.tags[id] = tag;
    else delete state.tags[id];
    save();
  }
  async function publish(period, target, opts = {}) {
    const rows = (await top(period)).filter((t) => t.views > 0).slice(0, 5);
    if (!rows.length) throw Error("Empty top");
    const lines = rows.map(
      (t, i) =>
        ["🥇", "🥈", "🥉", "④", "⑤"][i] +
        '  <a href="' +
        url(t) +
        '">' +
        t.title
          .slice(0, 90)
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;") +
        "</a>  ·  " +
        Number(t.views).toLocaleString("ru-RU"),
    );
    await waitForMessageSlot();
    return bot.sendMessage(
      target,
      [
        "<b>Что читают " +
          (period === "week" ? "на этой неделе" : "сегодня") +
          "</b>",
        "Tomilo Lib  ·  просмотры",
        "",
        ...lines,
      ].join("\n"),
      {
        ...opts,
        ...library(),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        disable_notification: true,
      },
    );
  }
  let busy = false;
  async function quiz(opts) {
    if (busy || state.quiz || Date.now() < state.nextQuiz) return;
    busy = true;
    try {
      const pool = (await top("week")).filter((t) => t.cover);
      if (pool.length < 3) throw Error("Insufficient covers");
      const choices = [];
      while (choices.length < 3)
        choices.push(pool.splice(randomInt(pool.length), 1)[0]);
      const correct = randomInt(3),
        key = randomBytes(6).toString("hex");
      const src = absoluteMediaUrl(choices[correct].cover);
      if (!/^https:\/\/(cdn\.)?tomilo-lib\.ru\//.test(src))
        throw Error("Unknown cover source");
      const photo = await require("sharp")(await downloadCover(src, 6000))
        .resize(700, 300)
        .jpeg()
        .toBuffer();
      const names = choices.map((t) => t.title.slice(0, 95));
      const message = await bot.sendPhoto(
        chat,
        photo,
        {
          ...opts,
          caption:
            "Угадаете тайтл по фрагменту обложки?\n\n" +
            names.map((n, i) => i + 1 + ". " + n).join("\n") +
            "\n\nОдна попытка · 5 минут · +1 ★",
          reply_markup: {
            inline_keyboard: [
              names.map((_, i) => ({
                text: String(i + 1),
                callback_data: "quiz:" + key + ":" + i,
              })),
            ],
          },
        },
        { filename: "quiz.jpg", contentType: "image/jpeg" },
      );
      state.nextQuiz = Date.now() + 1800000;
      state.quiz = {
        key,
        correct,
        names,
        id: message.message_id,
        until: Date.now() + 300000,
        answers: {},
      };
      save();
    } finally {
      busy = false;
    }
  }
  bot.on(
    "callback_query",
    run(async (q) => {
      if (!q.data?.startsWith("quiz:")) return;
      const [, key, n] = q.data.split(":");
      const valid = () =>
        q.message?.chat.id === chat &&
        state.quiz?.key === key &&
        state.quiz.id === q.message.message_id &&
        /^[012]$/.test(n);
      if (!valid())
        return bot.answerCallbackQuery(q.id, { text: "Раунд завершён." });
      const user = await info(q.from.id);
      if (!user.linked)
        return bot.answerCallbackQuery(q.id, {
          text: "Сначала привяжите профиль Tomilo в личном чате бота.",
          show_alert: true,
        });
      const text = valid()
        ? award(state, user.userId, Number(n), Date.now())
        : "Раунд завершён.";
      save();
      await bot.answerCallbackQuery(q.id, { text, show_alert: true });
    }),
  );
  bot.on(
    "inline_query",
    run(async (q) => {
      const term = q.query.trim();
      const rows = await (term ? search(term) : top("day")).catch(() => []);
      await bot.answerInlineQuery(
        q.id,
        rows
          .slice(0, 8)
          .map((t, i) => ({
            type: "article",
            id: String(i),
            title: t.title,
            description: [t.type, t.releaseYear].filter(Boolean).join(" · "),
            input_message_content: { message_text: t.title + "\n" + url(t) },
            ...keyboard("Читать", url(t)),
          })),
        { cache_time: 60 },
      );
    }),
  );
  const cooldown = new Map();
  bot.on(
    "message",
    run(async (msg) => {
      if (msg.chat.id !== chat) {
        if (msg.chat.type !== "private") forward(msg);
        return;
      }
      if (!msg.from || msg.sender_chat || msg.from.is_bot) return;
      const id = msg.from.id;
      if (config.controls?.moderation !== false && spam(msg)) {
        const member = await bot.getChatMember(chat, id);
        if (["member", "restricted"].includes(member.status))
          return bot.deleteMessage(chat, msg.message_id);
      }
      sync(id).catch(log);
      const match = msg.text?.trim().match(/^\/(\w+)(?:@(\w+))?(?:\s+(.+))?$/i);
      if (
        !match ||
        !Object.hasOwn(commands, match[1]) ||
        (match[2] && match[2].toLowerCase() !== me.username.toLowerCase())
      )
        return forward(msg);
      const [, cmd, , arg = ""] = match;
      if (Date.now() - (cooldown.get(id) || 0) < 4000) return;
      cooldown.set(id, Date.now());
      const opts = {
        disable_notification: true,
        ...(msg.message_thread_id && msg.is_topic_message
          ? { message_thread_id: msg.message_thread_id }
          : {}),
      };
      const say = (text, extra) =>
        bot.sendMessage(chat, text, { ...opts, ...extra });
      try {
        if (cmd === "library")
          return await say("Закладки и история чтения", library());
        if (cmd === "notifications")
          return await say(
            "Настроить уведомления о главах из закладок можно в личном чате.",
            keyboard("Уведомления", launch(me, cmd)),
          );
        if ((cmd === "top" && config.controls?.tops === false) ||
            (cmd === "quiz" && config.controls?.quizzes === false))
          return await say("Сейчас эта команда отключена.");
        if (cmd === "top")
          return await publish(arg === "week" ? "week" : "day", chat, opts);
        if (cmd === "quiz") return await quiz(opts);
        if (cmd === "search") {
          if (arg.length < 2)
            return await say("Например, /search Поднятие уровня");
          const rows = (await search(arg)).slice(0, 5);
          return await say(
            rows.length ? "Нашлось в Tomilo" : "Ничего не нашлось",
            rows.length
              ? {
                  reply_markup: {
                    inline_keyboard: rows.map((t) => [
                      { text: t.title.slice(0, 60), url: url(t) },
                    ]),
                  },
                }
              : {},
          );
        }
        const user = await info(id);
        if (!user.linked)
          return await say(
            "Сначала привяжите профиль Tomilo.",
            keyboard("Привязать", launch(me, "profile")),
          );
        await bot.sendPhoto(
          chat,
          card(user, state.scores[user.userId]),
          { ...opts, ...library() },
          { filename: "reader.png", contentType: "image/png" },
        );
      } catch (e) {
        log(e);
        await say("Не получилось загрузить данные. Попробуйте чуть позже.");
      }
    }),
  );
  let ticking = false;
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const q = state.quiz;
      if (q && Date.now() >= q.until) {
        delete state.quiz;
        save();
        await bot
          .editMessageCaption(
            "Ответ · " +
              q.names[q.correct] +
              "\nУгадали: " +
              Object.values(q.answers).filter((a) => a === q.correct).length,
            {
              chat_id: chat,
              message_id: q.id,
              reply_markup: { inline_keyboard: [] },
            },
          )
          .catch(log);
      }
      const slot = schedule(Date.now());
      if (config.controls?.tops !== false && slot && slot.date + slot.period !== state.posted) {
        await publish(slot.period, config.telegramChatId);
        state.posted = slot.date + slot.period;
        save();
      }
    } finally {
      ticking = false;
    }
  }
  setInterval(run(tick), 30000).unref();
  setInterval(
    run(async () => {
      me = await bot.getMe();
    }),
    600000,
  ).unref();
  setInterval(() => {
    cooldown.clear();
    tags.clear();
  }, 3600000).unref();
  await bot.setMyCommands(menu, { scope: { type: "chat", chat_id: chat } });
  console.log(
    "[CLUB] ready",
    me.username,
    "inline",
    me.supports_inline_queries,
    "main",
    !!me.has_main_web_app,
  );
}
module.exports = { setupClub, award, schedule, launch, floodGuard };
