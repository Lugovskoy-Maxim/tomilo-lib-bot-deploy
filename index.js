process.env.NTBA_FIX_350 = true; // убирает DeprecationWarning при отправке Buffer
const TelegramBot = require("node-telegram-bot-api");
const fs = require("fs");
const path = require("path");
const dns = require("dns");
const config = require("./config");
const { loadState, saveState } = require("./state");
const { chapterDestinations, dailyChapterMessages, syncChapterMessages } = require("./chapter-notifications");
const { chapterEvent } = require('./chapter-event');
const { fetchChapterUpdates } = require("./chapter-updates");
const { createMonitor } = require('./server-monitor');
const { setupProfileBot, COMMANDS } = require("./profile-bot");
const { apiFetch, runPersonalNotifications } = require("./personal-notifications");
const { runReportNotifications } = require("./report-notifications");
const { runSupportNotifications } = require('./support-notifications');
const { isMaxEnabled, sendOrEditMaxMessage } = require("./max");
const { waitForMessageSlot } = require("./message-rate-limiter");
const androidReleasePromo = require("./android-release-promo");
const ImageGenerator = require("./image-generator");
const { downloadCover } = require("./cover-source");
const MonthlyLeadersCard = require('./monthly-leaders-card');
const CommunityCard = require('./community-card');
const { runFeedStats } = require('./feed-stats');
const { runCup } = require('./cup-digest');
const { runChronicle, resultLabel, METRICS } = require('./community-chronicle');
const { generateAnimeUpdateCard } = require('./anime-update-card');

const bot = config.telegramEnabled
  ? new TelegramBot(config.telegramBotToken, { polling: { autoStart: false, params: { allowed_updates: ['message', 'callback_query'] } } })
  : null;
const serverMonitor = bot && config.monitorEnabled ? createMonitor({ bot, config }) : null;
function reportMonitorError(category) {
  serverMonitor?.reportError(category).catch(() => console.error('[MONITOR] Error alert delivery failed'));
}
const postImageGenerator = new ImageGenerator({
    cardTheme: config.cardTheme,
  siteName: "Tomilo Lib",
  siteUrl: config.siteUrl,
});
const monthlyLeadersCard = new MonthlyLeadersCard();
const { absoluteMediaUrl, mediaCandidates } = require('./card-media');
const communityCard = new CommunityCard();

const { communitySender } = require('./community-sender');
const sendCommunity = communitySender(bot, config, sendCommunityPhoto);

async function sendCommunityPhoto(channel, payload) {
  const result = await sendPhotoOrMessage(payload);
  if (result?.message_id) {
    console.log('[Community]', channel, result.chat?.username, result.message_id, 'topic', result.message_thread_id || '-',
      result.photo?.length ? 'photo' : 'text', result.reply_markup?.inline_keyboard?.length || 0, 'buttons');
  }
  return result;
}

async function runDailyChronicle(state) {
  const args = {
    state, config, save: () => saveState(config.statePath, state),
    render: story => communityCard.generate(story),
    deliver: async (channel, { image, text, buttons, silent }) => {
      if (channel === 'max') {
        const post = state.communityChronicle.post;
        return sendOrEditMaxMessage({ text, buttons, image, imageToken: post.maxImageToken,
          onImageUploaded: token => { post.maxImageToken = token; saveState(config.statePath, state); } });
      }
      if (silent) {
        const feed = await bot.getChat(config.telegramChatId);
        if (channel !== 'telegram' || feed.type !== 'channel' || feed.username?.toLowerCase() !== 'tomilolib') {
          throw new Error('Expected the Tomilo chapter channel');
        }
      }
      return sendCommunity(channel, { photoPayload: image, text,
        opts: { parse_mode: 'HTML', disable_notification: silent === true, ...dailyPromoButtons(buttons) },
        fileOpts: { filename: 'community.png', contentType: 'image/png' },
      });
    },
  };
  const daily = await runChronicle(args).catch(error => {
    console.error('Chronicle failed:', error.message);
    return false;
  });
  const cup = await runCup(args).catch(error => {
    console.error('Cup failed:', error.message);
    return false;
  });
  await runFeedStats(args).catch(error => console.error('Feed stats failed:', error.message));
  return daily || cup;
}

const DEBUG = process.env.DEBUG === "1" || process.env.DEBUG === "true";

// Маршруты-исключения WireGuard строятся для IPv4 CDN. Приоритет IPv4
// исключает зависание fetch на IPv6-адресе, который VPN-провайдер не ведёт.
dns.setDefaultResultOrder("ipv4first");

// Telegram limits (practical): photo caption <= 1024 chars, message text <= 4096 chars.
const TG_MAX_CAPTION_LEN = 1024;
const TG_MAX_MESSAGE_LEN = 4096;
const POST_REACTION_EMOJIS = ["✨", "🔥", "❤️", "👏", "😍", "🎉"];

function clampText(s, maxLen) {
  if (!s) return "";
  const str = String(s);
  if (str.length <= maxLen) return str;
  return str.slice(0, Math.max(0, maxLen - 1)) + "…";
}

function stripHtmlTags(s) {
  return String(s || "").replace(/<[^>]*>/g, "");
}

function looksLikeCaptionTooLongError(msg) {
  const m = String(msg || "").toLowerCase();
  return (
    m.includes("caption is too long") ||
    m.includes("message caption is too long")
  );
}

async function addRandomPostReaction(message, chatId = config.telegramChatId) {
  if (
    !config.postReactionsEnabled ||
    !message?.message_id ||
    Math.random() * 100 < config.postReactionSkipPercent
  ) {
    return;
  }
  const emoji = POST_REACTION_EMOJIS[
    Math.floor(Math.random() * POST_REACTION_EMOJIS.length)
  ];
  try {
    // node-telegram-bot-api 0.67 ещё не предоставляет публичный метод для
    // свежего API setMessageReaction, поэтому вызываем его штатный request.
    await bot._request("setMessageReaction", {
      form: {
        chat_id: chatId,
        message_id: message.message_id,
        reaction: JSON.stringify([{ type: "emoji", emoji }]),
      },
    });
  } catch (error) {
    // Реакция — необязательное украшение: публикация уже успешна.
    if (DEBUG) console.warn("Post reaction failed:", error.message);
  }
}

async function sendMessageSafe(text, opts, chatId = config.telegramChatId) {
  if (!config.telegramEnabled) return null;
  const raw = String(text || "");
  if (raw.length <= TG_MAX_MESSAGE_LEN) {
    await waitForMessageSlot();
    const result = await bot.sendMessage(chatId, raw, {
      disable_web_page_preview: true,
      ...opts,
      disable_notification: config.isQuietHours() || opts?.disable_notification === true,
    });
    await addRandomPostReaction(result, chatId);
    return result;
  }

  // Если текст слишком длинный, лучше отправить как plain-text, чтобы не словить ошибки HTML entities.
  const plain = clampText(stripHtmlTags(raw), TG_MAX_MESSAGE_LEN);
  const { parse_mode, ...rest } = opts || {};
  if (DEBUG)
    console.log(
      `Message too long (${raw.length}), sending plain-text truncated`,
    );
  await waitForMessageSlot();
  const result = await bot.sendMessage(chatId, plain, {
    disable_web_page_preview: true,
    ...rest,
    disable_notification: config.isQuietHours() || rest.disable_notification === true,
  });
  await addRandomPostReaction(result, chatId);
  return result;
}

async function sendPhotoOrMessage({
  photoPayload,
  text,
  opts,
  fileOpts,
  chatId = config.telegramChatId,
}) {
  if (!config.telegramEnabled) return null;
  const caption = String(text || "");
  const usePhoto = !!photoPayload && caption.length <= TG_MAX_CAPTION_LEN;

  if (!usePhoto) {
    if (photoPayload && caption.length > TG_MAX_CAPTION_LEN && DEBUG) {
      console.log(
        `Caption too long for sendPhoto (${caption.length}), sending text-only`,
      );
    }
    return sendMessageSafe(caption, opts, chatId);
  }

  try {
    await waitForMessageSlot();
    const result = await bot.sendPhoto(
      chatId,
      photoPayload,
      {
        caption,
        ...opts,
        disable_notification: config.isQuietHours() || opts?.disable_notification === true,
      },
      fileOpts,
    );
    await addRandomPostReaction(result, chatId);
    return result;
  } catch (e) {
    const msg =
      e && typeof e === "object" && "message" in e ? String(e.message) : "";
    if (looksLikeCaptionTooLongError(msg)) {
      if (DEBUG)
        console.log(
          "sendPhoto failed: caption too long, retrying as text-only",
        );
      return sendMessageSafe(caption, opts, chatId);
    }
    throw e;
  }
}

/** Публикации с локальной промо-картинкой не теряют текст, если ассет не попал в образ. */
async function sendPromoWithLocalImage(imageName, text, opts) {
  const imagePath = path.join(__dirname, 'assets', imageName);
  if (!fs.existsSync(imagePath)) {
    console.warn(`Promo image is missing: ${imagePath}; sending text only.`);
    return sendMessageSafe(text, opts);
  }
  return sendPhotoOrMessage({
    photoPayload: fs.createReadStream(imagePath),
    text,
    opts,
    fileOpts: { filename: imageName, contentType: 'image/png' },
  });
}

async function syncMaxTitleMessage(state, key, text, titleSlug, today) {
  if (!isMaxEnabled()) return;
  try {
    const previous = state.maxTitleMessages[key];
    const result = await sendOrEditMaxMessage({
      text,
      titleSlug,
      messageId: previous?.date === today ? previous.messageId : undefined,
    });
    if (result?.messageId) {
      state.maxTitleMessages[key] = { messageId: result.messageId, date: today };
    }
    console.log(`MAX ${result?.edited ? 'updated' : 'posted'}: ${key}`);
  } catch (error) {
    console.error(`MAX send error (${key}):`, error.message);
  }
}

async function sendMaxBroadcast(text, titleSlug, buttons = []) {
  if (!isMaxEnabled()) return;
  try {
    await sendOrEditMaxMessage({ text, titleSlug, buttons });
  } catch (error) {
    console.error('MAX broadcast error:', error.message);
  }
}

function getMoscowDate(now = new Date()) {
  const fields = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function dailyPromoButtons(buttons) {
  return { reply_markup: { inline_keyboard: buttons.map((button) => [button]) } };
}

async function runDailyPromotions(state) {
  const today = getMoscowDate();
  let sentAny = false;
  if (!state.dailyPromotions) state.dailyPromotions = {};

  if (config.notifyDailyAppPromo && state.dailyPromotions.androidRelease !== today) {
    const { text, imageName } = androidReleasePromo;
    const buttons = androidReleasePromo.androidReleaseButtons(config);
    const message = await sendPromoWithLocalImage(imageName, text, {
      parse_mode: 'HTML',
      ...dailyPromoButtons(buttons),
    });
    if (message?.message_id) {
      state.dailyPromotions.androidReleaseMessageId = message.message_id;
    }
    await sendMaxBroadcast(text, undefined, buttons);
    state.dailyPromotions.androidRelease = today;
    saveState(config.statePath, state);
    sentAny = true;
    console.log('Posted daily Android release promo');
  }

  const hiddenChaptersGuideWaitMs = Math.max(
    0,
    Number(state.hiddenChaptersGuideLastSentAt || 0) +
      config.hiddenChaptersGuideIntervalMs -
      Date.now(),
  );
  if (config.notifyHiddenChaptersGuide && hiddenChaptersGuideWaitMs === 0) {
    const guideText = [
      '<b>🔒 Не видите скрытые главы?</b>',
      '',
      'Их можно включить за несколько секунд:',
      '1. Нажмите на аватар в правом верхнем углу.',
      '2. В выпадающем меню найдите «Скрытые главы».',
      '3. Переключите параметр в положение «Вкл».',
      '',
      'После этого скрытые главы станут доступны для чтения.',
    ].join('\n');
    const guideImagePath = path.join(__dirname, 'assets', 'hidden-chapters-guide.png');
    const guideOptions = {
      parse_mode: 'HTML',
      ...dailyPromoButtons([
        { text: 'Открыть TOMILO LIB ↗', url: config.siteUrl },
      ]),
    };

    let guideMessage;
    if (fs.existsSync(guideImagePath)) {
      guideMessage = await sendPhotoOrMessage({
        photoPayload: fs.createReadStream(guideImagePath),
        text: guideText,
        opts: guideOptions,
        fileOpts: { filename: 'hidden-chapters-guide.png', contentType: 'image/png' },
      });
    } else {
      console.warn('Hidden chapters guide image is missing; sending text only.');
      guideMessage = await sendMessageSafe(guideText, guideOptions);
    }
    await sendMaxBroadcast(guideText, undefined, [
      { text: 'Открыть TOMILO LIB ↗', url: config.siteUrl },
    ]);
    state.hiddenChaptersGuideLastSentAt = Date.now();
    if (guideMessage?.message_id) {
      state.hiddenChaptersGuideMessageId = guideMessage.message_id;
    }
    saveState(config.statePath, state);
    sentAny = true;
    console.log('Posted hidden chapters guide');
  }

  const supportButtons = [];
  if (config.donateUrl) supportButtons.push({ text: 'Поддержать на Boosty 💙', url: config.donateUrl });
  if (config.donateUrlTbank && /^https?:\/\//i.test(config.donateUrlTbank)) {
    supportButtons.push({ text: 'Поддержать через Т-Банк ↗', url: config.donateUrlTbank });
  }
  const supportWaitMs = Math.max(
    0,
    Number(state.supportPromoLastSentAt || 0) + config.supportPromoIntervalMs - Date.now(),
  );
  if (config.notifyDailySupport && supportButtons.length > 0 && supportWaitMs === 0) {
    const text = [
      '<b>💙 Поддержите Tomilo Lib</b>', '',
      'Ваша поддержка помогает развивать библиотеку, добавлять тайтлы и улучшать приложение.',
      ...(config.donateUrlTbank && !/^https?:\/\//i.test(config.donateUrlTbank)
        ? ['', `Т-Банк: <code>${escapeHtml(config.donateUrlTbank)}</code>`]
        : []),
    ].join('\n');
    await sendPromoWithLocalImage('support-promo.png', text, {
      parse_mode: 'HTML',
      ...dailyPromoButtons(supportButtons),
    });
    await sendMaxBroadcast(text, undefined, supportButtons);
    // Храним timestamp, а не только дату: следующая просьба о поддержке
    // допустима строго спустя четыре часа после этой отправки.
    state.supportPromoLastSentAt = Date.now();
    saveState(config.statePath, state);
    sentAny = true;
    console.log(`Posted support promo; next allowed in ${Math.round(config.supportPromoIntervalMs / 3_600_000)} h`);
  }
  if (sentAny) {
    state.promotionsPauseUntil = Date.now() + config.dailyPromotionPauseMs;
    return config.dailyPromotionPauseMs;
  }
  return 0;
}

function monthLeadersLabel(now = new Date(), period = config.leadersPeriod) {
  if (period === 'week') return 'ЛИДЕРЫ НЕДЕЛИ';
  if (period === 'all') return 'ЛИДЕРЫ · ВСЁ ВРЕМЯ';
  const parts = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', month: 'long', year: 'numeric',
  }).formatToParts(now);
  const month = parts.find((part) => part.type === 'month')?.value || '';
  const year = parts.find((part) => part.type === 'year')?.value || '';
  return `${month} ${year} · лидеры`.toUpperCase();
}

function compactValue(value, suffix) {
  return `${Number(value || 0).toLocaleString('ru-RU')} ${suffix}`;
}

async function fetchMonthlyLeaders() {
  const categoryOptions = {
    level: { metric: 'Уровень и опыт', key: 'level', suffix: 'ур.' , accent: '#e6ba64' },
    chaptersRead: { metric: 'Прочитано глав', key: 'chaptersRead', suffix: 'глав', accent: '#a690ff' },
    ratings: { metric: 'Оценки тайтлов', key: 'ratingsCount', suffix: 'оценок', accent: '#6dd9c3' },
    comments: { metric: 'Комментарии', key: 'commentsCount', suffix: 'комментариев', accent: '#79a8ff' },
    streak: { metric: 'Серия активности', key: 'currentStreak', suffix: 'дней подряд', accent: '#ff6f67' },
    likesReceived: { metric: 'Получено лайков', key: 'likesReceivedCount', suffix: 'лайков', accent: '#e98ab2' },
    developmentHelp: { metric: 'Помощь проекту', key: 'charactersAcceptedCount', suffix: 'персонажей', accent: '#62b8ff' },
    balance: { metric: 'Баланс', key: 'balance', suffix: 'монет', accent: '#ffb84d' },
  };
  const categories = config.leadersCategories.map((category) => ({
    category,
    ...categoryOptions[category],
  }));
  const results = await Promise.all(categories.map(async (item) => {
    const response = await fetch(
      `${config.apiUrl}/users/leaderboard?category=${item.category}&period=${config.leadersPeriod}&limit=1`,
    );
    if (!response.ok) throw new Error(`Monthly leaderboard ${item.category}: HTTP ${response.status}`);
    const payload = await response.json();
    const user = payload?.data?.users?.[0];
    if (!user?.username || user.showStats === false || user.isProfilePublic === false || user.isBanned) return null;
    return {
      ...item,
      ...user,
      avatar: absoluteMediaUrl(user.avatar),
      equippedDecorations: {
        avatar: absoluteMediaUrl(user.equippedDecorations?.avatar),
        frame: absoluteMediaUrl(user.equippedDecorations?.frame),
      },
      valueLabel: item.category === 'level'
        ? `ур. ${Number(user.level || 1)} · ${compactValue(user.experience, 'XP')}`
        : METRICS[item.category] ? resultLabel(user[item.key], item.category) : compactValue(user[item.key], item.suffix),
    };
  }));
  return results.filter(Boolean);
}

async function runMonthlyLeadersPost(state) {
  if (!config.notifyMonthlyLeaders) return false;
  const waitMs = Math.max(
    0,
    Number(state.monthlyLeadersLastSentAt || 0) + config.monthlyLeadersIntervalMs - Date.now(),
  );
  if (waitMs > 0) return false;
  const leaders = await fetchMonthlyLeaders();
  if (leaders.length < 1) {
    console.warn('Leaders post skipped: no non-empty leaderboard categories');
    return false;
  }
  const image = await monthlyLeadersCard.generate(leaders, { period: monthLeadersLabel(new Date(), config.leadersPeriod) });
  const text = [
    `<b>🏆 ${escapeHtml(monthLeadersLabel(new Date(), config.leadersPeriod))} TOMILO LIB</b>`,
    '',
    ...leaders.map(l => escapeHtml(l.metric) + ' · <b>' + escapeHtml(String(l.username).slice(0, 30)) + '</b> — ' + escapeHtml(l.valueLabel)),
  ].join('\n');
  const buttons = [{ text: 'Открыть рейтинг', url: config.siteUrl + '/leaders?category=chaptersRead' }];
  const payload = {
    photoPayload: image, text,
    opts: { parse_mode: 'HTML', ...dailyPromoButtons(buttons) },
    fileOpts: { filename: 'monthly-leaders.png', contentType: 'image/png' },
  };
  const root = state.communityChronicle ||= {};
  const sent = root.leadersSent ||= {};
  if (config.telegramEnabled) {
    for (const key of ['telegram','chat']) {
      if (sent[key]) continue;
      try {
        const result = await sendCommunity(key, payload);
        if (!result?.message_id) throw new Error('Missing receipt');
        sent[key] = result.message_id;
        saveState(config.statePath, state);
        if (key === 'telegram') await bot.pinChatMessage(config.telegramChatId, result.message_id,
          { disable_notification: true }).catch(e => console.warn('Leaders pin:', e.message));
      } catch (e) { console.error('Leaders ' + key, e.message); }
    }
    if (!sent.telegram || !sent.chat) return false;
  }
  await sendMaxBroadcast(text, undefined, buttons);
  delete root.leadersSent;
  state.monthlyLeadersLastSentAt = Date.now();
  saveState(config.statePath, state);
  console.log(`Posted monthly leaders: ${leaders.length} categories`);
  return true;
}

/**
 * Оформление строки глав: обычный релиз (💎), премиум (🔒), открытие по freeAt (🔓) — как updateHighlight в /titles/latest-updates.
 * @param {object} opts - { forceRange?: boolean, maxChaptersShown?: number=20, maxLineLength?: number=200, updateHighlight?: 'premium'|'went_free' }
 */
function formatChaptersLine(chapters, opts = {}) {
  if (!Array.isArray(chapters) || chapters.length === 0) return "Главы —";
  const nums = chapters.map((ch) => ch.chapterNumber).sort((a, b) => a - b);
  const latest = chapters.reduce((acc, ch) => {
    const t = ch.releaseDate ? new Date(ch.releaseDate).getTime() : 0;
    const accT = acc.releaseDate ? new Date(acc.releaseDate).getTime() : 0;
    return t > accT ? ch : acc;
  }, chapters[0]);
  const dateStr = latest.releaseDate
    ? new Date(latest.releaseDate).toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
      })
    : "";
  const maxShown = opts.maxChaptersShown ?? 20;
  const maxLen = opts.maxLineLength ?? 200;
  const highlight = opts.updateHighlight;

  const decorateBody = (body) => {
    const emphasized = `<b>${body}</b>`;
    if (highlight === "premium") {
      return dateStr ? `🔒 ${emphasized} · ${dateStr}` : `🔒 ${emphasized}`;
    }
    if (highlight === "went_free") {
      return dateStr ? `🔓 ${emphasized} · ${dateStr}` : `🔓 ${emphasized}`;
    }
    return dateStr ? `📖 ${emphasized} · ${dateStr}` : `📖 ${emphasized}`;
  };

  if (nums.length === 1) {
    return clampText(decorateBody(`Глава ${nums[0]}`), maxLen);
  }

  const forceRange = opts.forceRange === true;
  const consecutive =
    !forceRange && nums.every((n, i) => i === 0 || n === nums[i - 1] + 1);

  if (forceRange || consecutive) {
    const range = `Главы ${nums[0]}–${nums[nums.length - 1]}`;
    return clampText(decorateBody(range), maxLen);
  }

  // Новое: группировка диапазонов для длинных не-consecutive списков
  if (nums.length > maxShown) {
    const ranges = groupIntoRanges(nums);
    const chaptersStr = formatRanges(ranges, nums.length);
    return clampText(decorateBody(`Главы ${chaptersStr}`), maxLen);
  }

  // Fallback: полный список
  const chaptersStr = nums.join(", ");
  return clampText(decorateBody(`Главы ${chaptersStr}`), maxLen);
}

/** Возрастное ограничение: 0–18 из схемы тайтла → "0+", "6+", "12+", "16+", "18+" */
/** Группирует отсортированные номера глав в диапазоны consecutive чисел */
function groupIntoRanges(nums) {
  if (nums.length === 0) return [];
  const ranges = [];
  let start = nums[0];
  let prev = nums[0];
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] === prev + 1) {
      prev = nums[i];
    } else {
      ranges.push([start, prev]);
      start = prev = nums[i];
    }
  }
  ranges.push([start, prev]);
  return ranges;
}

/** Форматирует диапазоны: "854-950, 2270-2371" или сокращает если много */
function formatRanges(ranges, totalCount, maxRanges = 5, maxLen = 150) {
  if (ranges.length === 1) {
    const [start, end] = ranges[0];
    return start === end ? `${start}` : `${start}–${end}`;
  }
  let str = ranges
    .slice(0, maxRanges)
    .map(([s, e]) => (s === e ? `${s}` : `${s}–${e}`))
    .join(", ");
  if (ranges.length > maxRanges) {
    str += ` (+${totalCount - ranges.slice(0, maxRanges).reduce((sum, r) => sum + (r[1] - r[0] + 1), 0)} глав)`;
  }
  return str.length > maxLen ? str.slice(0, maxLen - 3) + "..." : str;
}

function formatAgeLimit(ageLimit) {
  if (ageLimit === undefined || ageLimit === null) return "";
  const n = Number(ageLimit);
  if (Number.isNaN(n) || n < 0) return "";
  if (n >= 18) return "18+ · NSFW";
  if (n >= 16) return "16+";
  if (n >= 12) return "12+";
  if (n >= 6) return "6+";
  return "0+";
}

const STATUS_LABELS = {
  ongoing: "🟢 Онгоинг",
  completed: "🟣 Завершён",
  pause: "🟠 Пауза",
  cancelled: "🔴 Отменён",
};

const TYPE_LABELS = {
  manhwa: "🇰🇷 Манхва",
  manga: "🇯🇵 Манга",
  manhua: "🇨🇳 Маньхуа",
  webtoon: "🇰🇷 Вебтун",
  webcomic: "🇺🇸 Вебкомикс",
};

function translateType(type) {
  if (!type || typeof type !== "string") return "";
  const key = String(type).trim().toLowerCase();
  return TYPE_LABELS[key] || escapeHtml(type);
}

/**
 * @param {object} opts - { milestoneNumbers?: number[], isNewTitleOnSite?: boolean, updateHighlight?: 'premium'|'went_free' }
 *   isNewTitleOnSite: true — заголовок "Новый тайтл на сайте", главы диапазоном, + короткое описание
 */
function formatChapterMessage(chapters, titleName, titleInfo = {}, opts = {}) {
  const title = titleName || "Без названия";
  const isPlural = (Array.isArray(chapters) ? chapters.length : 1) > 1;
  const isNewTitleOnSite = opts.isNewTitleOnSite === true;
  const uh = opts.updateHighlight;
  const header = opts.isHiddenChapter
    ? isPlural
      ? "<b>🔒 Скрытые главы</b>"
      : "<b>🔒 Скрытая глава</b>"
    : isNewTitleOnSite
    ? "<b>🆕 Новый тайтл на сайте</b>"
    : uh === "went_free"
      ? isPlural
        ? "<b>🔓 Открыты для всех</b>"
        : "<b>🔓 Открыта для всех</b>"
      : uh === "premium"
        ? isPlural
          ? "<b>🔒 Новые премиум-главы</b>"
          : "<b>🔒 Новая премиум-глава</b>"
        : isPlural
          ? "<b>✨ Новые главы</b>"
          : "<b>✨ Новая глава</b>";
  const chaptersArr = Array.isArray(chapters) ? chapters : [chapters];
  const chapterLine = formatChaptersLine(chaptersArr, {
    forceRange: isNewTitleOnSite,
    updateHighlight: isNewTitleOnSite ? undefined : uh,
  });
  const ageStr = formatAgeLimit(titleInfo.ageLimit);
  const titleLine = ageStr
    ? `<b>${escapeHtml(title)}</b> · ${ageStr}`
    : `<b>${escapeHtml(title)}</b>`;

  const typeStr = titleInfo.type ? translateType(titleInfo.type) : "";
  const yearStr =
    titleInfo.releaseYear != null && Number(titleInfo.releaseYear) >= 1900
      ? String(Number(titleInfo.releaseYear))
      : "";
  const statusStr =
    titleInfo.status && STATUS_LABELS[String(titleInfo.status).toLowerCase()];
  const metaParts = [typeStr, yearStr, statusStr].filter(Boolean);
  const metaLine = metaParts.length ? `<i>${metaParts.join(" · ")}</i>` : "";

  let descLine = "";
  if (isNewTitleOnSite) {
    const rawDesc = titleInfo.description || titleInfo.shortDescription || "";
    if (rawDesc && typeof rawDesc === "string") {
      const trimmed = rawDesc.trim();
      if (trimmed) {
        descLine =
          trimmed.length > NEW_TITLE_DESCRIPTION_MAX_LEN
            ? escapeHtml(
                trimmed.slice(0, NEW_TITLE_DESCRIPTION_MAX_LEN).trim(),
              ) + "…"
            : escapeHtml(trimmed);
      }
    }
  }

  const milestoneNumbers =
    opts.milestoneNumbers && Array.isArray(opts.milestoneNumbers)
      ? opts.milestoneNumbers
      : [];
  const milestoneLine =
    milestoneNumbers.length > 0
      ? `🎉 Юбилейная глава! Достигли ${milestoneNumbers.join(", ")} глав.`
      : "";

  const accessHint =
    opts.isHiddenChapter
      ? "<i>Скрытая глава: включите «Скрытые главы» в меню под аватаром.</i>"
      : !isNewTitleOnSite && uh === "went_free"
      ? "<i>По расписанию доступна бесплатно всем читателям.</i>"
      : !isNewTitleOnSite && uh === "premium"
        ? "<i>Премиум: по подписке или бесплатно позже по расписанию на сайте.</i>"
        : "";

  const special = {
    finale: '🏁 Финал истории',
    popular: '💎 Популярное в Tomilo',
    return: '🌙 Возвращение после перерыва',
    batch: '🔥 Новые главы',
    milestone: milestoneLine ? '' : '👑 Юбилейная глава',
  }[opts.event?.kind];
  const lines = [
    titleLine,
    ...(special && !uh && !opts.isHiddenChapter ? ['<b>' + special + '</b>'] : []),
    ...(isNewTitleOnSite || uh || opts.isHiddenChapter ? [header] : []),
    chapterLine,
    ...(accessHint ? [accessHint] : []),
    ...(milestoneLine ? [milestoneLine] : []),
    ...(metaLine ? [metaLine] : []),
    ...(isNewTitleOnSite && descLine ? [descLine] : []),
  ].filter((line) => line !== undefined && line !== null);
  return lines.join("\n");
}

function siteButton(siteUrl, titleSlug, hiddenGuideUrl = null) {
  const url = `${siteUrl}/titles/${titleSlug || ""}`;
  const rows = [[{ text: "Читать на сайте ↗", url }]];
  if (hiddenGuideUrl) rows.push([{ text: "Как открыть скрытые главы ↗", url: hiddenGuideUrl }]);
  return {
    reply_markup: { inline_keyboard: rows },
  };
}

function hiddenChaptersGuidePostUrl(state) {
  if (config.hiddenChaptersGuideUrl) return config.hiddenChaptersGuideUrl;
  const chatId = String(config.telegramChatId || '');
  const messageId = Number(state?.hiddenChaptersGuideMessageId || 0);
  // Ссылки t.me/c работают для private supergroup/channel с id -100… .
  if (/^-100\d+$/.test(chatId) && messageId > 0) {
    return `https://t.me/c/${chatId.slice(4)}/${messageId}`;
  }
  return null;
}

function escapeHtml(s) {
  if (!s) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Дата в формате YYYY-MM-DD (UTC) для сравнения "сегодня". */
function getTodayString() {
  return new Date().toISOString().slice(0, 10);
}

/** true, если дата создания тайтла совпадает с сегодняшним днём (UTC). */
function isTitleCreatedToday(createdAt) {
  if (!createdAt) return false;
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return false;
  return d.toISOString().slice(0, 10) === getTodayString();
}

/** Короткое описание (обрезаем по длине). */
const NEW_TITLE_DESCRIPTION_MAX_LEN = 280;

function formatNewTitleMessage(titleName, titleInfo = {}) {
  const name = titleName || "Без названия";
  const ageStr = formatAgeLimit(titleInfo.ageLimit);
  const titleLine = ageStr
    ? `<b>${escapeHtml(name)}</b> (${ageStr})`
    : `<b>${escapeHtml(name)}</b>`;
  const typeStr = titleInfo.type ? translateType(titleInfo.type) : "";
  const yearStr =
    titleInfo.releaseYear != null && Number(titleInfo.releaseYear) >= 1900
      ? String(Number(titleInfo.releaseYear))
      : "";
  const metaParts = [typeStr, yearStr].filter(Boolean);
  const metaLine = metaParts.length ? `<i>${metaParts.join(" · ")}</i>` : "";
  let descLine = "";
  const rawDesc = titleInfo.description || titleInfo.shortDescription || "";
  if (rawDesc && typeof rawDesc === "string") {
    const trimmed = rawDesc.trim();
    if (trimmed) {
      const short =
        trimmed.length > NEW_TITLE_DESCRIPTION_MAX_LEN
          ? trimmed.slice(0, NEW_TITLE_DESCRIPTION_MAX_LEN).trim() + "…"
          : trimmed;
      descLine = escapeHtml(short);
    }
  }
  const lines = [
    "<b>🆕 Новый тайтл на сайте</b>",
    "",
    titleLine,
    ...(metaLine ? [metaLine] : []),
    ...(descLine ? ["", descLine] : []),
  ].filter((line) => line !== undefined && line !== null);
  return lines.join("\n");
}

/** Номера глав, о которых уже уходило уведомление (по slug тайтла). */
function getNotifiedChapterSet(state, titleKey) {
  const list = state.notifiedChapters?.[titleKey];
  return new Set(
    Array.isArray(list)
      ? list.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
      : [],
  );
}

function recordNotifiedChapters(state, titleKey, chapterNumbers) {
  if (!titleKey || !Array.isArray(chapterNumbers) || chapterNumbers.length === 0)
    return;
  if (!state.notifiedChapters) state.notifiedChapters = {};
  const prev = state.notifiedChapters[titleKey] || [];
  const merged = [
    ...new Set([
      ...prev.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0),
      ...chapterNumbers
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n > 0),
    ]),
  ].sort((a, b) => a - b);
  // Не раздуваем state: храним последние 200 номеров
  state.notifiedChapters[titleKey] =
    merged.length > 200 ? merged.slice(-200) : merged;
}

function normalizeTitleForNotification(titleSlug, titleName) {
  const source = String(titleSlug || titleName || "");
  return source.trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ");
}

function chapterNotificationKey(titleSlug, titleName, chapterNumber) {
  return `${normalizeTitleForNotification(titleSlug, titleName)}#${Number(chapterNumber)}`;
}

function hasSentChapterEvent(state, titleSlug, titleName, chapterNumber) {
  return Boolean(
    state.sentChapterEvents?.[
      chapterNotificationKey(titleSlug, titleName, chapterNumber)
    ],
  );
}

/**
 * Фиксирует доставку немедленно, а не в конце всего прохода. Это закрывает
 * окно, в котором контейнер мог быть перезапущен после Telegram send.
 */
function recordAndPersistChapterNotifications(
  state,
  titleSlug,
  titleName,
  chapterNumbers,
) {
  const titleKey = titleSlug || titleName;
  recordNotifiedChapters(state, titleKey, chapterNumbers);
  if (!state.sentChapterEvents) state.sentChapterEvents = {};
  if (!state.announcedTitleImports) state.announcedTitleImports = {};
  const sentAt = new Date().toISOString();
  for (const chapterNumber of chapterNumbers) {
    state.sentChapterEvents[
      chapterNotificationKey(titleSlug, titleName, chapterNumber)
    ] = sentAt;
  }
  // Одна отметка на тайтл закрывает повторные «Новый тайтл на сайте» при
  // повторной выдаче API всего импортированного диапазона глав.
  if (!state.announcedTitleImports) state.announcedTitleImports = {};
  state.announcedTitleImports[titleKey] = sentAt;
  saveState(config.statePath, state);
}

/**
 * API в latest-updates отдаёт несколько «недавних» глав тайтла разом (группировка на сервере).
 * Для премиум / went_free оставляем только реально новые номера; старые из пачки отбрасываем.
 */
function resolveChapterNumbersToNotify(row, sortedNums, alreadyNotified) {
  let fresh = sortedNums.filter((n) => !alreadyNotified.has(n));
  if (fresh.length === 0) return [];

  const highlight =
    row.updateHighlight === "premium" || row.updateHighlight === "went_free"
      ? row.updateHighlight
      : undefined;

  if (!highlight) return fresh;

  // В ленте к премиум-событию часто «прилипают» старые номера тайтла — берём только главу из chapterNumber.
  const maxFromApi =
    row.chapterNumber != null ? Number(row.chapterNumber) : NaN;
  if (Number.isFinite(maxFromApi) && fresh.includes(maxFromApi)) {
    return [maxFromApi];
  }
  return [Math.max(...fresh)];
}

/** Объединяет уже показанные главы с новыми, без дубликатов по chapterNumber. */
function mergeChapters(existing, newChapters) {
  const byNum = new Map(existing.map((c) => [c.chapterNumber, c]));
  for (const c of newChapters) {
    byNum.set(c.chapterNumber, {
      chapterNumber: c.chapterNumber,
      releaseDate: c.releaseDate,
    });
  }
  return [...byNum.values()].sort(
    (a, b) => (a.chapterNumber || 0) - (b.chapterNumber || 0),
  );
}

/** Склеивает повторяющиеся строки API в одно уведомление на тайтл. */
function coalesceTitleBundles(bundles) {
  const byTitle = new Map();
  for (const bundle of bundles) {
    const key = bundle.titleSlug || bundle.titleName;
    const current = byTitle.get(key);
    if (!current) {
      byTitle.set(key, { ...bundle, newChapters: [...bundle.newChapters] });
      continue;
    }
    current.newChapters = mergeChapters(current.newChapters, bundle.newChapters);
    if (bundle.releaseTime >= current.releaseTime) {
      current.releaseTime = bundle.releaseTime;
      current.updateHighlight = bundle.updateHighlight;
      current.isHiddenChapter = bundle.isHiddenChapter === true;
      if (bundle.title?.coverImage) current.title = bundle.title;
    }
  }
  return [...byTitle.values()].sort((a, b) => a.releaseTime - b.releaseTime);
}

/**
 * Возвращает один URL обложки (для обратной совместимости и логов).
 * Предпочтение: сервер (imageBaseUrl), если передан только один вариант.
 */
function getImageUrl(title) {
  const urls = getImageUrls(title);
  return urls.length > 0 ? urls[0] : null;
}

/**
 * Возвращает массив URL обложки для проверки: с сервера и/или из облака.
 * Если coverImage — полный URL (http/https), возвращается только он.
 * В облаке нет папки uploads: при сборке облачного URL префикс uploads/ или /uploads/ убирается.
 */
function getImageUrls(title) {
  const raw = title && title.coverImage;
  if (!raw || typeof raw !== "string") return [];
  const path = raw.trim();
  if (!path) return [];
  if (path.startsWith("http://") || path.startsWith("https://")) return [path];
  const serverBase = config.imageBaseUrl.replace(/\/$/, "");
  const serverUrl = path.startsWith("/")
    ? serverBase + path
    : serverBase + "/" + path;
  const urls = [];
  if (config.imageCloudBaseUrl) {
    let cloudPath = path.startsWith("/") ? path : "/" + path;
    if (cloudPath.startsWith("/uploads/"))
      cloudPath = cloudPath.slice("/uploads".length);
    else if (cloudPath.startsWith("uploads/"))
      cloudPath = "/" + cloudPath.slice("uploads".length);
    const cloudUrl = cloudPath.startsWith("/")
      ? config.imageCloudBaseUrl + cloudPath
      : config.imageCloudBaseUrl + "/" + cloudPath;
    urls.push(cloudUrl);
  }
  urls.push(serverUrl);
  return urls;
}

/** Скачиваем картинку по одному URL, возвращаем буфер или null. */
async function fetchImageBuffer(url, timeoutMs = 15000) {
  try {
    return await downloadCover(url, timeoutMs);
  } catch (e) {
    console.warn("Cover download failed:", e && e.message, url.split("?")[0].slice(0, 120));
    return null;
  }
}

/** Пробует скачать картинку по списку URL (сервер, облако); возвращает буфер первого успешного. */
async function fetchImageBufferFromUrls(urls, timeoutMs = 15000) {
  if (!Array.isArray(urls) || urls.length === 0) return null;
  for (const url of urls) {
    const buf = await fetchImageBuffer(url, timeoutMs);
    if (buf) return buf;
  }
  return null;
}

function coverCachePath(titleSlug, titleName, chapterNumber, ageLimit) {
  const safeTitle = String(titleSlug || titleName || "title")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, "-")
    .replace(/^-+|-+$/g, "") || "title";
  return path.join(config.coverCacheDir, `v10-${config.cardTheme}-${parseInt(ageLimit, 10) >= 18 ? 'nsfw' : 'lib'}-${safeTitle}-${Number(chapterNumber) || "latest"}.jpg`);
}

function readCachedCover(titleSlug, titleName, chapterNumber, ageLimit) {
  try {
    const cachePath = coverCachePath(titleSlug, titleName, chapterNumber, ageLimit);
    return fs.existsSync(cachePath) ? fs.readFileSync(cachePath) : null;
  } catch (error) {
    if (DEBUG) console.warn("Cover cache read failed:", error.message);
    return null;
  }
}

function saveCachedCover(titleSlug, titleName, chapterNumber, image, ageLimit) {
  if (!Buffer.isBuffer(image)) return;
  try {
    fs.mkdirSync(config.coverCacheDir, { recursive: true });
    fs.writeFileSync(coverCachePath(titleSlug, titleName, chapterNumber, ageLimit), image);
  } catch (error) {
    console.warn("Cover cache save failed:", error.message);
  }
}

/**
 * Лента как на сайте: lastUpdate учитывает freeAt (открытие всем) и премиум (updatedAt до freeAt),
 * плюс updateHighlight — см. GET /titles/latest-updates на сервере.
 */
async function fetchLatestUpdatesTitles() {
  const q = new URLSearchParams({
    page: "1",
    limit: "100",
    includeAdult: "true",
  });
  const url = `${config.apiUrl}/titles/latest-updates?${q}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`API latest-updates ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (!json.success || !Array.isArray(json.data)) {
    throw new Error("Invalid API response (latest-updates)");
  }
  return json.data;
}

async function fetchHiddenChapterUpdatesTitles() {
  if (!config.botApiSecret) return [];
  const res = await fetch(`${config.apiUrl}/telegram/bot/hidden-chapter-updates?limit=100`, {
    headers: { "X-Bot-Api-Secret": config.botApiSecret },
  });
  if (!res.ok) throw new Error(`API hidden-chapter-updates ${res.status}`);
  const json = await res.json();
  if (!json.success || !Array.isArray(json.data)) throw new Error("Invalid hidden chapter updates response");
  return json.data;
}

function fetchAllChapterUpdates() {
  return fetchChapterUpdates({
    fetchPublic: fetchLatestUpdatesTitles,
    fetchHidden: fetchHiddenChapterUpdatesTitles,
  });
}

function animeEpisodeKey(row) {
  const slug = String(row?.titleSlug || '').trim();
  const number = Number(row?.episodeNumber);
  return slug && Number.isFinite(number) && number > 0 ? `${slug}:${number}` : '';
}

function formatAnimeUpdateMessage(row) {
  const title = escapeHtml(row.titleName || 'Новое аниме');
  const number = escapeHtml(String(row.episodeNumber));
  const episodeName = String(row.episodeName || '').trim();
  const source = String(row.sourceLabel || '').trim();
  const lines = [`<b>${title}</b> · серия ${number}`];
  const generic = /^(?:episode|серия|эпизод)\s*#?([\d.]+)$/i.exec(episodeName);
  if (episodeName && generic?.[1] !== String(row.episodeNumber)) lines.push(`<i>${escapeHtml(episodeName)}</i>`);
  if (source) lines.push('', escapeHtml(source));
  return lines.join('\n');
}

async function fetchLatestAnimeUpdates() {
  const res = await fetch(`${config.apiUrl}/anime/updates?limit=48`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`API anime updates ${res.status}`);
  const payload = await res.json();
  const rows = Array.isArray(payload) ? payload
    : payload?.success === true && Array.isArray(payload.data) ? payload.data : null;
  if (!rows) throw new Error('Invalid API response (anime updates)');
  return rows;
}

async function runAnimeNotifications(state) {
  if (!config.telegramEnabled || !config.notifyAnimeUpdates || !config.telegramAnimeChatId) return;
  try {
    const updates = await fetchLatestAnimeUpdates();
    const valid = updates.filter(row => animeEpisodeKey(row));
    if (!state.notifiedAnimeEpisodes || typeof state.notifiedAnimeEpisodes !== 'object')
      state.notifiedAnimeEpisodes = {};

    // Первый опрос только создаёт baseline, иначе после установки бот разошлёт старые серии.
    if (!state.animeUpdatesInitialized) {
      for (const row of valid) state.notifiedAnimeEpisodes[animeEpisodeKey(row)] = Date.now();
      state.animeUpdatesInitialized = true;
      saveState(config.statePath, state);
      console.log(`Anime updates baseline initialized (${valid.length} current episodes)`);
      return;
    }

    const fresh = valid
      .filter(row => !state.notifiedAnimeEpisodes[animeEpisodeKey(row)])
      .sort((a, b) => new Date(a.updatedAt || 0).getTime() - new Date(b.updatedAt || 0).getTime());
    for (const row of fresh) {
      const key = animeEpisodeKey(row);
      const slug = String(row.titleSlug);
      const text = formatAnimeUpdateMessage(row);
      const opts = {
        parse_mode: 'HTML',
        message_thread_id: config.telegramAnimeThreadId,
        reply_markup: { inline_keyboard: [[{
          text: 'Смотреть на TOMILO ANI ↗',
          url: `${config.animeSiteUrl}/${encodeURIComponent(slug)}/watch/${encodeURIComponent(String(row.episodeNumber))}`,
        }]] },
      };
      let poster = null;
      for (const url of new Set([...mediaCandidates(row.poster), ...getImageUrls({ coverImage: row.poster })])) {
        const bytes = await downloadCover(url, 7000, { original: false }).catch(() => null);
        if (!bytes) continue;
        try {
          poster = await require('sharp')(bytes).rotate().resize(840, 1204, { fit: 'cover' }).png().toBuffer();
          break;
        } catch { /* Try the next source if a proxy returned HTML or corrupt art. */ }
      }
      let photoPayload = poster;
      let generatedCard = false;
      try {
        photoPayload = await generateAnimeUpdateCard({
          poster, title: row.titleName, episodeNumber: row.episodeNumber,
          episodeName: row.episodeName, sourceLabel: row.sourceLabel,
        });
        generatedCard = true;
      } catch (error) {
        console.warn('Не удалось создать карточку серии:', error.message);
      }
      await sendPhotoOrMessage({
        photoPayload,
        text,
        opts,
        chatId: config.telegramAnimeChatId,
        fileOpts: generatedCard ? { filename: 'anime-update.jpg', contentType: 'image/jpeg' } : undefined,
      });
      state.notifiedAnimeEpisodes[key] = Date.now();
      saveState(config.statePath, state);
      // Keep persistent state compact while retaining ample duplicate protection.
      const keys = Object.keys(state.notifiedAnimeEpisodes);
      if (keys.length > 3000) {
        for (const oldKey of keys.sort((a, b) => state.notifiedAnimeEpisodes[a] - state.notifiedAnimeEpisodes[b]).slice(0, keys.length - 3000))
          delete state.notifiedAnimeEpisodes[oldKey];
      }
      console.log(`Anime update sent: ${row.titleName}, episode ${row.episodeNumber}`);
    }
  } catch (error) {
    console.error('[ANIME] Update check failed:', error.message);
  }
}

/** Подгружаем тайтл по slug — в списке глав не всегда есть coverImage. */
async function fetchTitleBySlug(slug) {
  if (!slug) return null;
  try {
    const url = `${config.apiUrl}/titles/slug/${encodeURIComponent(slug)}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json();
    if (!json.success || !json.data) return null;
    return json.data;
  } catch {
    return null;
  }
}

/**
 * Ночью Telegram не получает сообщений, но заранее готовим небольшую очередь
 * карточек. Файлы лежат в persistent volume и будут использованы утром даже
 * при недоступном в тот момент CDN обложек.
 */
async function prewarmQuietHoursCovers() {
  if (!config.useEnhancedCovers) return;
  const updates = await fetchAllChapterUpdates();
  let prepared = 0;
  for (const row of updates) {
    if (prepared >= config.maxPublicNotificationsPerRun) break;
    const numbers = (Array.isArray(row.chapters) && row.chapters.length
      ? row.chapters
      : [row.chapterNumber])
      .map(Number)
      .filter((number) => Number.isFinite(number) && number > 0);
    const chapterNumber = numbers.length ? Math.max(...numbers) : null;
    const titleName = row.title || "Без названия";
    if (!chapterNumber) continue;

    const fullTitle = row.slug ? await fetchTitleBySlug(row.slug) : null;
    const title = fullTitle || { name: titleName, coverImage: row.cover };
    if (readCachedCover(row.slug, titleName, chapterNumber, title.ageLimit)) continue;
    const source = await fetchImageBufferFromUrls([...new Set([...mediaCandidates(title.coverImage), ...getImageUrls(title)])]);
    try {
      const card = await postImageGenerator.generateTitleCover({
        ...title,
        name: titleName,
        coverImage: source,
        event: chapterEvent({},[chapterNumber],{milestones:[]}),
        chapterNumber,
      });
      // В кэш сохраняем только карточку с настоящей обложкой. Если CDN был
      // временно недоступен, следующий запуск сможет повторить загрузку.
      if (source) {
        saveCachedCover(row.slug, titleName, chapterNumber, card, title.ageLimit);
        prepared += 1;
      }
    } catch (error) {
      console.warn(`Quiet-hours cover generation failed (${titleName}):`, error.message);
    }
  }
  if (prepared > 0) console.log(`Prepared ${prepared} cover card(s) during quiet hours`);
}

/** Лидерборд: топ тайтлов по рейтингу или просмотрам. Возвращает [{ slug, name, position, value }]. */
async function fetchLeaderboard(sortBy, limit) {
  const url = `${config.apiUrl}/titles?page=1&limit=${limit}&sortBy=${encodeURIComponent(sortBy)}&sortOrder=desc`;
  const res = await fetch(url);
  if (!res.ok)
    throw new Error(`API leaderboard ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (!json.success || !json.data || !Array.isArray(json.data.titles))
    return [];
  const list = [];
  const valueKey = sortBy === "views" ? "viewsCount" : "rating";
  json.data.titles.forEach((t, i) => {
    const slug = t.slug || "";
    const name = t.name || "Без названия";
    const value = t[valueKey] != null ? Number(t[valueKey]) : 0;
    list.push({ slug, name, position: i + 1, value });
  });
  return list;
}

/** Сообщение об изменениях в таблице лидеров (кто поднялся/опустился). */
function formatLeaderboardChangesMessage(changes, sortLabel) {
  const lines = ["<b>📊 Изменения в рейтинге</b>", ""];
  for (const c of changes) {
    const name = escapeHtml(c.name);
    if (c.prevPosition != null && c.newPosition != null) {
      if (c.newPosition < c.prevPosition) {
        lines.push(`🟢 ${name}: ${c.prevPosition} → ${c.newPosition} место`);
      } else {
        lines.push(`🔴 ${name}: ${c.prevPosition} → ${c.newPosition} место`);
      }
    } else if (c.prevPosition == null) {
      lines.push(`🆕 ${name}: ${c.newPosition} место (новый в топе)`);
    }
  }
  if (sortLabel) lines.push("", `<i>${escapeHtml(sortLabel)}</i>`);
  return lines.join("\n");
}

async function run() {
  const state = loadState(config.statePath);
  const remainingPromotionPause = Math.max(0, Number(state.promotionsPauseUntil) - Date.now());
  if (remainingPromotionPause > 0)
    console.log(`Promotions paused for ${Math.ceil(remainingPromotionPause / 60_000)} min; title updates remain active`);
  let lastProcessed = state.lastProcessedReleaseDate
    ? new Date(state.lastProcessedReleaseDate).getTime()
    : null;
  const initialLastProcessedStr =
    state.lastProcessedReleaseDate &&
    typeof state.lastProcessedReleaseDate.toISOString === "function"
      ? state.lastProcessedReleaseDate.toISOString()
      : state.lastProcessedReleaseDate
        ? String(state.lastProcessedReleaseDate)
        : null;

  const today = getTodayString();
  // Daily chronicle has its own schedule; title traffic must not starve it all day.
  let chronicleSent = false;
  try { chronicleSent = await runDailyChronicle(state); }
  catch (error) { console.error('Daily chronicle failed:', error.message); }
  if (chronicleSent) state.promotionsPauseUntil = Date.now() + config.dailyPromotionPauseMs;
  if (!state.titleMessages) state.titleMessages = {};
  if (!state.maxTitleMessages) state.maxTitleMessages = {};
  if (!state.notifiedChapters) state.notifiedChapters = {};
  if (!state.sentChapterEvents) state.sentChapterEvents = {};
  await runAnimeNotifications(state);

  // ======== Обработка новых глав ========
  // Сообщения отправляем как обычно. Если тайтл создан сегодня — в сообщении пишем "Новый тайтл на сайте"
  // и в течение дня обновляем это сообщение при добавлении новых глав.
  const updates = await fetchAllChapterUpdates();
  const toPost = [];
  let maxSeen = lastProcessed;
  let maxNotified = lastProcessed;

  // После чистой установки или утраты тома API отдаёт уже опубликованные
  // обновления. Считаем их исходной точкой, а не новыми сообщениями.
  const isFirstUpdatesScan = lastProcessed == null;

  for (const row of updates) {
    const activityTime = row.lastUpdate ? new Date(row.lastUpdate).getTime() : 0;
    if (!Number.isFinite(activityTime) || activityTime <= 0) continue;
    if (activityTime > 0) maxSeen = Math.max(maxSeen || 0, activityTime);
    if (isFirstUpdatesScan) continue;
    // Не отбрасываем строку только из-за временного курсора. API может
    // пересортировать события или вернуть обновление с прежним lastUpdate.
    // Фактическую доставку определяют сохранённые пары «тайтл + глава» ниже.
    const numsRaw =
      Array.isArray(row.chapters) && row.chapters.length > 0
        ? row.chapters
        : row.chapterNumber != null
          ? [row.chapterNumber]
          : [];
    const nums = numsRaw
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (nums.length === 0) continue;

    const sortedNums = [...new Set(nums)].sort((a, b) => a - b);
    const titleKey = row.slug || row.title || "";
    const alreadyNotified = getNotifiedChapterSet(state, titleKey);
    const numsToNotify = resolveChapterNumbersToNotify(
      row,
      sortedNums,
      alreadyNotified,
    ).filter(
      (chapterNumber) =>
        !hasSentChapterEvent(
          state,
          row.slug,
          row.title,
          chapterNumber,
        ),
    );
    if (numsToNotify.length === 0) {
      if (activityTime > 0) maxNotified = Math.max(maxNotified || 0, activityTime);
      continue;
    }

    const lastIso = row.lastUpdate
      ? typeof row.lastUpdate === "string"
        ? row.lastUpdate
        : new Date(row.lastUpdate).toISOString()
      : null;
    const newChapters = numsToNotify.map((chapterNumber) => ({
      chapterNumber,
      releaseDate: lastIso,
    }));
    const highlight =
      row.updateHighlight === "premium" || row.updateHighlight === "went_free"
        ? row.updateHighlight
        : undefined;

    toPost.push({
      titleName: row.title || "Без названия",
      titleSlug: row.slug || "",
      title: {
        name: row.title,
        slug: row.slug,
        coverImage: row.cover,
      },
      releaseTime: activityTime,
      updateHighlight: highlight,
      isHiddenChapter: row.isHiddenChapter === true,
      newChapters,
    });
  }

  if (isFirstUpdatesScan) {
    const baseline = maxSeen > 0 ? new Date(maxSeen).toISOString() : undefined;
    saveState(config.statePath, {
      ...state,
      lastProcessedReleaseDate: baseline,
    });
    console.log(
      baseline
        ? `Updates baseline initialized at ${baseline}; historical chapters skipped`
        : "Updates baseline initialized; no chapter updates found",
    );
    return;
  }

  // API может вернуть несколько строк одного тайтла после ночной паузы.
  // Склеиваем их до отправки, чтобы вышел один пост с диапазоном глав.
  const uniqueToPost = coalesceTitleBundles(toPost);
  let publicNotificationAttempts = 0;
  let sentPublicUpdate = false;
  let deliveryIncomplete = false;

  for (const bundle of uniqueToPost) {
    if (
      config.notifyNewChapters &&
      publicNotificationAttempts >= config.maxPublicNotificationsPerRun
    ) {
      deliveryIncomplete = true;
      console.log(`Public notification limit reached (${config.maxPublicNotificationsPerRun}); remaining updates will be sent later`);
      break;
    }
    const {
      titleName,
      titleSlug,
      title,
      releaseTime: groupMaxReleaseTime,
      updateHighlight,
      newChapters,
    } = bundle;
    const key = titleSlug || titleName;
    const destinations = config.telegramEnabled ? chapterDestinations(config) : [];
    const dailyMessages = dailyChapterMessages(state, key, today, destinations);

    let chaptersToShow;
    let isEdit = false;

    // Подгружаем тайтл по slug (coverImage и createdAt могут быть только в полном ответе)
    let titleForCover = title;
    if (titleSlug) {
      const full = await fetchTitleBySlug(titleSlug);
      if (full) titleForCover = full;
    }
    const t = titleForCover ?? title;
    const titleInfo = {
      ageLimit: t?.ageLimit,
      releaseYear: t?.releaseYear,
      type: t?.type,
      status: t?.status,
      genres: t?.genres,
      author: t?.author,
      artist: t?.artist,
      totalChapters: t?.totalChapters,
      description: t?.description,
      shortDescription: t?.shortDescription,
    };

    // Для каждого тайтла держим одно сообщение в сутки и обновляем его при
    // выходе следующих глав — канал не получает дубли одного тайтла.
    const isNewTitleOnSite =
      isTitleCreatedToday(t?.createdAt) &&
      config.notifyNewTitles &&
      !state.announcedTitleImports[key];

    chaptersToShow = newChapters;
    for (const existing of dailyMessages) {
      chaptersToShow = mergeChapters(existing.chapters || [], chaptersToShow);
    }
    isEdit = dailyMessages.length > 0;

    if (config.notifyNewChapters) {
      publicNotificationAttempts += 1;
      const keyCh = titleSlug || titleName;
      let milestoneNumbers = [];
      if (
        config.notifyMilestoneChapters &&
        config.milestoneChapters.length > 0
      ) {
        const notified = state.notifiedMilestones[keyCh] || [];
        milestoneNumbers = chaptersToShow
          .map((c) => c.chapterNumber)
          .filter(
            (num) =>
              config.milestoneChapters.includes(num) && !notified.includes(num),
          );
      }
      // При редактировании за сегодня подтягиваем свежие данные тайтла (totalChapters и т.д.)
      let finalTitleInfo = titleInfo;
      let eventTitle = t;
      if (isEdit && titleSlug) {
        const updatedTitle = await fetchTitleBySlug(titleSlug);
        if (updatedTitle) {
          eventTitle = updatedTitle;
          finalTitleInfo = {
            ageLimit: updatedTitle?.ageLimit ?? titleInfo.ageLimit,
            releaseYear: updatedTitle?.releaseYear ?? titleInfo.releaseYear,
            type: updatedTitle?.type ?? titleInfo.type,
            status: updatedTitle?.status ?? titleInfo.status,
            genres: updatedTitle?.genres ?? titleInfo.genres,
            author: updatedTitle?.author ?? titleInfo.author,
            artist: updatedTitle?.artist ?? titleInfo.artist,
            totalChapters:
              updatedTitle?.totalChapters != null
                ? updatedTitle.totalChapters
                : chaptersToShow.length || titleInfo.totalChapters,
            description: updatedTitle?.description ?? titleInfo.description,
            shortDescription:
              updatedTitle?.shortDescription ?? titleInfo.shortDescription,
          };
        }
      }
      const event = chapterEvent(eventTitle,chaptersToShow,{
        newTitle:isNewTitleOnSite,
        hidden:bundle.isHiddenChapter === true,
        highlight:updateHighlight,
        milestones:config.milestoneChapters,
      });
      const text = formatChapterMessage(
        chaptersToShow,
        titleName,
        finalTitleInfo,
        {
          milestoneNumbers, event,
          isNewTitleOnSite,
          updateHighlight,
          isHiddenChapter: bundle.isHiddenChapter === true,
        },
      );
      const imageUrls = [...new Set([...mediaCandidates(titleForCover.coverImage),...getImageUrls(titleForCover),
        ...mediaCandidates(title.coverImage)])];
      if (DEBUG && imageUrls.length > 0)
        console.log("Image URLs:", imageUrls[0].slice(0, 80) + "…");
      const latestChapterNumber = chaptersToShow[chaptersToShow.length - 1]?.chapterNumber;
      // Nightly cache contains only normal chapter artwork. Never reuse it for event cards.
      const cacheable = event.kind === 'single' && !event.free;
      const cachedPhoto = config.useEnhancedCovers && cacheable
        ? readCachedCover(titleSlug, titleName, latestChapterNumber, finalTitleInfo.ageLimit)
        : null;
      let photoPayload = cachedPhoto;
      let sourceCover = null;
      if (photoPayload && DEBUG) console.log(`Using cached cover: ${titleName} ch.${latestChapterNumber}`);
      if (!photoPayload && imageUrls.length > 0) {
        sourceCover = await fetchImageBufferFromUrls(imageUrls);
        photoPayload = sourceCover;
        if (sourceCover) {
          if (DEBUG)
            console.log("Cover downloaded, size:", photoPayload.length);
        } else {
          if (DEBUG) console.log("Image fetch failed for all URLs");
          else
            console.log(
              "Cover fetch failed (check IMAGE_BASE_URL / IMAGE_CLOUD_BASE_URL):",
              imageUrls[0].slice(0, 60) + "…",
            );
        }
      } else if (!photoPayload && imageUrls.length === 0) {
        console.log(
          "No cover for this title (set cover in admin for the title)",
        );
      }
      // Даже если исходная обложка недоступна, отправляем фирменную карточку,
      // а не текст без изображения.
      if (config.useEnhancedCovers && !cachedPhoto) {
        try {
          photoPayload = await postImageGenerator.generateTitleCover({
            ...finalTitleInfo, event, views:eventTitle.views, averageRating:eventTitle.averageRating,
            name: titleName,
            coverImage: photoPayload,
            chapterNumber: latestChapterNumber,
            chapterLabel: formatChaptersLine(chaptersToShow, { forceRange: isNewTitleOnSite })
              .match(/<b>([^<]+)<\/b>/)?.[1],
          });
          if (sourceCover && cacheable) {
            saveCachedCover(titleSlug, titleName, latestChapterNumber, photoPayload, finalTitleInfo.ageLimit);
          }
        } catch (coverError) {
          console.warn("Enhanced cover generation failed; sending original:", coverError.message);
        }
      }
      const opts = {
        parse_mode: "HTML",
        ...siteButton(
          config.siteUrl,
          titleSlug,
          bundle.isHiddenChapter ? hiddenChaptersGuidePostUrl(state) : null,
        ),
      };

      // Последняя проверка перед запросом к Telegram. При любом повторе от API
      // эта пара «тайтл + глава» уже не сможет уйти вторым сообщением.
      const chaptersStillNew = newChapters.filter(
        (chapter) =>
          !hasSentChapterEvent(
            state,
            titleSlug,
            titleName,
            chapter.chapterNumber,
          ),
      );
      if (chaptersStillNew.length === 0) {
        console.log(`Skipped duplicate: ${titleName} ch.${newChapters.map((c) => c.chapterNumber).join(", ")}`);
        if (groupMaxReleaseTime > 0)
          maxNotified = Math.max(maxNotified || 0, groupMaxReleaseTime);
        continue;
      }
      try {
        await syncChapterMessages({
          state, key, today, destinations, chapters: chaptersToShow,
          photoPayload, text, opts, bot, sendPhotoOrMessage, waitForMessageSlot,
          persist: () => saveState(config.statePath, state),
        });
        if (milestoneNumbers.length > 0) {
          state.notifiedMilestones[keyCh] = [
            ...(state.notifiedMilestones[keyCh] || []), ...milestoneNumbers,
          ];
        }
        if (groupMaxReleaseTime > 0)
          maxNotified = Math.max(maxNotified || 0, groupMaxReleaseTime);
        recordAndPersistChapterNotifications(
          state, titleSlug, titleName, newChapters.map((c) => c.chapterNumber),
        );
        sentPublicUpdate = true;
        console.log(`Synced to both chats: ${titleName} ch.${chaptersToShow.map((c) => c.chapterNumber).join(", ")}`);
        await syncMaxTitleMessage(state, key, text, titleSlug, today);
      } catch (error) {
        deliveryIncomplete = true;
        console.error("Title update delivery failed; will retry:", error.message);
        // Не продвигаем курсор мимо недоставленного обновления.
        break;
      }
    } else {
      if (groupMaxReleaseTime > 0)
        maxNotified = Math.max(maxNotified || 0, groupMaxReleaseTime);
    }
  }

  // ======== Таблица лидеров: изменения позиций в рейтинге ========
  if (config.notifyLeaderboard && config.leaderboardSize > 0) {
    try {
      const newList = await fetchLeaderboard(
        config.leaderboardSort,
        config.leaderboardSize,
      );
      const oldBySlug = new Map(
        (state.lastLeaderboard || []).map((e) => [e.slug, e]),
      );
      const changes = [];
      for (let i = 0; i < newList.length; i++) {
        const curr = newList[i];
        const prev = oldBySlug.get(curr.slug);
        if (prev && prev.position !== curr.position) {
          changes.push({
            name: curr.name,
            prevPosition: prev.position,
            newPosition: curr.position,
          });
        } else if (!prev && curr.position <= config.leaderboardSize) {
          changes.push({
            name: curr.name,
            prevPosition: null,
            newPosition: curr.position,
          });
        }
      }
      if (changes.length > 0) {
        const sortLabel =
          config.leaderboardSort === "views" ? "По просмотрам" : "По рейтингу";
        const text = formatLeaderboardChangesMessage(changes, sortLabel);
        await sendMessageSafe(text, { parse_mode: "HTML" });
        await sendMaxBroadcast(text);
        console.log(`Posted (leaderboard): ${changes.length} изменений`);
      }
      state.lastLeaderboard = newList;
    } catch (e) {
      console.error("Leaderboard error:", e.message);
    }
  }

  // ======== Тайтл набрал за день N+ просмотров (требует views в API) ========
  if (config.notifyDailyViews) {
    try {
      const titlesWithViews = await fetchLeaderboard("views", 200);
      const todayViews = {};
      for (const t of titlesWithViews) {
        if (t.slug && t.value != null) todayViews[t.slug] = t.value;
      }
      const prevDate = state.lastViewsDate;
      const prevBySlug = state.lastViewsBySlug || {};
      const isNewDay = prevDate !== today;
      if (isNewDay && Object.keys(prevBySlug).length > 0) {
        for (const [slug, viewsNow] of Object.entries(todayViews)) {
          const viewsPrev =
            prevBySlug[slug] != null ? Number(prevBySlug[slug]) : 0;
          const delta = Math.max(0, viewsNow - viewsPrev);
          if (delta >= config.dailyViewsMin) {
            const name =
              titlesWithViews.find((x) => x.slug === slug)?.name || slug;
            const text = [
              "<b>🔥 Рекорд просмотров за день</b>",
              "",
              `<b>${escapeHtml(name)}</b> набрал <b>${delta.toLocaleString("ru-RU")}</b> просмотров за сутки.`,
              "",
              `Минимум для оповещения: ${config.dailyViewsMin.toLocaleString("ru-RU")}`,
            ].join("\n");
            await sendMessageSafe(text, {
              parse_mode: "HTML",
              ...siteButton(config.siteUrl, slug),
            });
            await sendMaxBroadcast(text, slug);
            console.log(`Posted (daily views): ${name} +${delta}`);
          }
        }
      }
      state.lastViewsDate = today;
      state.lastViewsBySlug = todayViews;
    } catch (e) {
      console.error("Daily views check error:", e.message);
    }
  }

  // Служебные промо не конкурируют с обновлениями тайтлов: в проходе с
  // новыми главами и во время промо-паузы они ждут следующего цикла.
  const promotionPauseMs = sentPublicUpdate || remainingPromotionPause > 0 || chronicleSent
    ? 0
    : await runDailyPromotions(state);
  // Не публикуем недельный дайджест в одной волне с ежедневными промо-постами.
  // Если сегодня уже вышло промо, карточка лидеров спокойно дождётся следующего опроса.
  const monthlyLeadersSent = promotionPauseMs > 0 || remainingPromotionPause > 0 || chronicleSent
    ? false
    : await runMonthlyLeadersPost(state);

  // Оставляем в state только сообщения за сегодня, чтобы не раздувать файл
  const prunedTitleMessages = {};
  for (const [k, v] of Object.entries(state.titleMessages || {})) {
    if (v && v.date === today) prunedTitleMessages[k] = v;
  }
  const prunedMaxTitleMessages = {};
  for (const [k, v] of Object.entries(state.maxTitleMessages || {})) {
    if (v && v.date === today) prunedMaxTitleMessages[k] = v;
  }

  const lastProcessedStr =
    !deliveryIncomplete && maxNotified > 0
      ? new Date(maxNotified).toISOString()
      : initialLastProcessedStr;
  saveState(config.statePath, {
    ...state,
    lastProcessedReleaseDate: lastProcessedStr || undefined,
    titleMessages: prunedTitleMessages,
    maxTitleMessages: prunedMaxTitleMessages,
    telegramTitleMessages: Object.fromEntries(Object.entries(state.telegramTitleMessages || {}).filter(([, message]) => message.date === today)),
  });
  const pauseMs = promotionPauseMs > 0
    ? promotionPauseMs
    : monthlyLeadersSent || chronicleSent
      ? config.dailyPromotionPauseMs
      : 0;
  return pauseMs > 0 ? { pauseMs } : undefined;
}

async function loop() {
  console.log("Checking for new titles and chapters...");
  if (config.isQuietHours()) {
    console.log('Quiet hours (Moscow): Telegram messages will be sent without sound.');
  }
  try {
    const result = await run();
    if (result?.pauseMs > 0) {
      console.log(`Notifications paused after daily promos for ${Math.ceil(result.pauseMs / 60_000)} min`);
      setTimeout(loop, result.pauseMs);
      return;
    }
  } catch (e) {
    console.error("Run error:", e.message);
    reportMonitorError('Рассылка новых глав');
  }
  setTimeout(loop, config.pollIntervalMs);
}

async function personalLoop() {
  try {
    await runPersonalNotifications(bot, serverMonitor?.afterBookmarks);
  } catch (error) {
    console.error('[PERSONAL] Run error:', error.message);
    reportMonitorError('Личные уведомления');
  }
  setTimeout(personalLoop, config.pollIntervalMs);
}

async function reportsLoop() {
  try {
    await runReportNotifications(bot);
  } catch (e) {
    console.error('[REPORTS] Run error:', e.message);
    reportMonitorError('Доставка жалоб');
  }
  setTimeout(reportsLoop, config.reportsPollIntervalMs);
}

async function supportNotificationsLoop() {
  try {
    await runSupportNotifications(bot);
  } catch (error) {
    console.error('[SUPPORT] Notification delivery failed:', error.message);
  }
  setTimeout(supportNotificationsLoop, config.reportsPollIntervalMs);
}

async function checkChat() {
  if (!config.telegramEnabled) return true;
  try {
    await bot.getChat(config.telegramChatId);
    console.log("Chat OK:", config.telegramChatId);
    return true;
  } catch (e) {
    console.error("\n  TELEGRAM_CHAT_ID недоступен (chat not found).");
    console.error("  Текущее значение:", config.telegramChatId);
    console.error("\n  Как получить правильный Chat ID:");
    console.error(
      "  • Личный чат: напиши боту /start, затем открой в браузере:",
    );
    console.error("    https://api.telegram.org/bot<ТВОЙ_ТОКЕН>/getUpdates");
    console.error(
      '    В ответе найди "chat":{"id": ЧИСЛО} — это и есть TELEGRAM_CHAT_ID.',
    );
    console.error(
      "  • Канал: добавь бота в канал как админа, затем в getUpdates",
    );
    console.error(
      '    будет запись с "chat":{"id": -100...} — используй этот id.',
    );
    console.error(
      "  • Убедись, что в .env нет кавычек и пробелов: TELEGRAM_CHAT_ID=-1001234567890\n",
    );
    return false;
  }
}

async function main() {
  console.log("Tomilo Lib Bot — new chapters notifier");
  console.log(
    "API:",
    config.apiUrl,
    "| Site:",
    config.siteUrl,
    "| Poll:",
    config.pollIntervalMs / 1000,
    "s",
    "| Personal bookmarks:",
    config.telegramEnabled && config.notifyPersonalBookmarks && config.botApiSecret ? "on" : "off",
  );
  console.log(
    "Delivery:",
    [config.telegramEnabled && "Telegram", config.maxEnabled && "MAX"].filter(Boolean).join(" + "),
  );
  if (!(await checkChat())) process.exit(1);
  serverMonitor?.start();
  if (config.telegramEnabled) {
    const forward = require('./assistant-stream').assistantStream(config.telegramBotToken);
    setupProfileBot(bot, { apiFetch, config, waitForMessageSlot, forward });
    bot.on('message', msg => { if (msg.chat?.type !== 'private') forward(msg); });
    bot.on('polling_error', error => console.error('[PROFILE] Polling error:', error.code || 'unknown'));
    await bot.setMyCommands(COMMANDS, { scope: { type: 'all_private_chats' } });
    bot.startPolling().catch(error => {
      console.error('[PROFILE] Polling failed:', error.code || 'unknown');
    });
    personalLoop();
    if (config.botApiSecret && config.monitorChatId) supportNotificationsLoop();
  }
  if (config.telegramEnabled && config.notifyReports && config.telegramReportsChatId) {
    console.log(
      `Reports: ${config.telegramReportsChatId}, topic ${config.telegramReportsThreadId}, poll ${config.reportsPollIntervalMs / 1000}s`,
    );
    reportsLoop();
  }
  loop();
}
main().catch(error => { console.error('[BOT] Startup failed:', error.message); process.exit(1); });
