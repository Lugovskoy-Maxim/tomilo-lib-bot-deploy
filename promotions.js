const fs = require("node:fs/promises");
const path = require("node:path");
const { publishRichChapter } = require("./rich-chapter");

function escape(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function link(text, url) {
  return /^https?:\/\//i.test(url || "") ? { text, url } : null;
}
function promotion(id, c) {
  const site = c.siteUrl.replace(/\/+$/, "");
  let text, rows;
  switch (id) {
    case "android":
      text =
        "<b>Tomilo Lib для Android</b>\n\nСкачайте APK с сайта или установите приложение из магазина. Войдите под тем же аккаунтом, чтобы продолжить чтение с того же места.";
      rows = [
        [link("Скачать с сайта", site + "/apps")],
        [link("Google Play", c.googlePlayUrl), link("RuStore", c.rustoreUrl)],
      ];
      break;
    case "guide":
      text =
        "<b>В списке не хватает глав?</b>\n\nВойдите в аккаунт и включите «Скрытые главы» в настройках профиля. Затем вернитесь к тайтлу и обновите страницу. Premium для этого не нужен.";
      rows = [
        [
          link(
            "Открыть настройки",
            site + "/profile?tab=settings&section=removed-chapters",
          ),
        ],
      ];
      break;
    case "support": {
      const bank = link("Т-Банк", c.donateUrlTbank);
      text =
        "<b>Как поддержать Tomilo Lib</b>\n\nС вашей помощью мы оплачиваем серверы и развиваем приложение. Спасибо, что читаете с нами!";
      if (!bank && c.donateUrlTbank)
        text += "\n\nТ-Банк · <code>" + escape(c.donateUrlTbank) + "</code>";
      rows = [
        [link(bank ? "Boosty" : "Поддержать на Boosty", c.donateUrl), bank],
      ];
      break;
    }
    default:
      throw Error("Unknown promotion");
  }
  const inline_keyboard = rows
    .map((row) => row.filter(Boolean))
    .filter((row) => row.length);
  return { id, text, reply_markup: { inline_keyboard } };
}
async function artwork(id) {
  return fs.readFile(path.join(__dirname, "assets", "promo-" + id + ".jpg"));
}

async function publishPromotion(bot, chatId, post, silent) {
  const photoPayload = await artwork(post.id).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    console.warn("Missing promo JPEG", post.id);
    return null;
  });
  const opts = {
    reply_markup: post.reply_markup,
    disable_notification: silent,
  };
  try {
    return await publishRichChapter(bot, {
      chatId,
      photoPayload,
      text: post.text,
      opts,
    });
  } catch (error) {
    // An ambiguous timeout may mean Telegram accepted the first send.
    if (![400, 404].includes(error.response?.body?.error_code)) throw error;
    const fallback = { ...opts, parse_mode: "HTML" };
    return photoPayload
      ? bot.sendPhoto(
          chatId,
          photoPayload,
          { ...fallback, caption: post.text },
          { filename: "promo.jpg", contentType: "image/jpeg" },
        )
      : bot.sendMessage(chatId, post.text, fallback);
  }
}

function nextPromotion(state, c, today, now) {
  if (c.controls?.android !== false && c.releaseDate !== today && c.notifyDailyAppPromo && state.dailyPromotions?.androidRelease !== today)
    return "android";
  if (
    c.controls?.guide !== false && c.notifyHiddenChaptersGuide &&
    now - (state.hiddenChaptersGuideLastSentAt || 0) >=
      c.hiddenChaptersGuideIntervalMs
  )
    return "guide";
  if (
    c.controls?.support !== false && c.notifyDailySupport &&
    now - (state.supportPromoLastSentAt || 0) >= c.supportPromoIntervalMs &&
    (link("Boosty", c.donateUrl) || link("Т-Банк", c.donateUrlTbank))
  )
    return "support";
  return null;
}
function recordPromotion(state, id, messageId, today, now, pause) {
  state.dailyPromotions ??= {};
  if (id === "android") state.dailyPromotions.androidRelease = today;
  if (id === "support") state.supportPromoLastSentAt = now;
  if (id === "guide") state.hiddenChaptersGuideLastSentAt = now;
  if (messageId) {
    if (id === "guide") state.hiddenChaptersGuideMessageId = messageId;
    else
      state.dailyPromotions[
        id === "android" ? "androidReleaseMessageId" : "supportMessageId"
      ] = messageId;
  }
  state.promotionsPauseUntil = now + pause;
}
module.exports = {
  promotion,
  artwork,
  publishPromotion,
  nextPromotion,
  recordPromotion,
};
