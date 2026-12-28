require('dotenv').config();

const optional = (name) => String(process.env[name] || '').trim();

const parseBool = (v, def) => {
  if (v === undefined || v === '') return def;
  return v === '1' || String(v).toLowerCase() === 'true' || v === 'yes';
};

const parseMilestoneChapters = (v) => {
  if (!v || typeof v !== 'string') return [50, 100, 200, 500, 1000];
  return v
    .split(/[,\s]+/)
    .map((n) => parseInt(n, 10))
    .filter((n) => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b)
    .filter((n, i, arr) => arr.indexOf(n) === i);
};

const parseTimeOfDay = (v, fallback) => {
  const value = String(v || fallback);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return fallback;
  return value;
};

const parseBoundedInt = (v, fallback, min, max) => {
  const parsed = parseInt(v, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

const leaderboardCategories = new Set([
  'level', 'chaptersRead', 'ratings', 'comments', 'streak',
  'likesReceived', 'developmentHelp', 'balance',
]);
const configuredLeaderboardCategories = optional('LEADERS_CATEGORIES')
  .split(/[ ,]+/)
  .map((value) => value.trim())
  .filter((value, index, values) => leaderboardCategories.has(value) && values.indexOf(value) === index);

const MOSCOW_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Moscow',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function isMoscowQuietHours(start, end, now = new Date()) {
  if (start === end) return false;
  const values = Object.fromEntries(
    MOSCOW_TIME.formatToParts(now)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  const current = values.hour * 60 + values.minute;
  const [startHour, startMinute] = start.split(':').map(Number);
  const [endHour, endMinute] = end.split(':').map(Number);
  const startMinutes = startHour * 60 + startMinute;
  const endMinutes = endHour * 60 + endMinute;
  return startMinutes < endMinutes
    ? current >= startMinutes && current < endMinutes
    : current >= startMinutes || current < endMinutes;
}

const telegramBotToken = optional('TELEGRAM_BOT_TOKEN');
const telegramChatId = optional('TELEGRAM_CHAT_ID');
const rawReportsChatId = optional('TELEGRAM_CHAT_ID2');
const reportsChatMatch = rawReportsChatId.match(/^(-?\d+|@[A-Za-z0-9_]+?)(?:_(\d+))?$/);
if (rawReportsChatId && !reportsChatMatch) {
  throw new Error('TELEGRAM_CHAT_ID2 must be a chat id, @username, or chatId_topicId');
}
const telegramReportsChatId = reportsChatMatch?.[1] || '';
const telegramReportsThreadId = parseBoundedInt(
  reportsChatMatch?.[2] || process.env.TELEGRAM_REPORTS_THREAD_ID,
  3,
  1,
  Number.MAX_SAFE_INTEGER,
);
const telegramChaptersChatId =
  optional('TELEGRAM_CHAPTERS_CHAT_ID') || telegramReportsChatId || telegramChatId;
const telegramChaptersThreadId = parseBoundedInt(
  process.env.TELEGRAM_CHAPTERS_THREAD_ID,
  44,
  1,
  Number.MAX_SAFE_INTEGER,
);
const telegramAnimeChatId = optional('TELEGRAM_ANIME_CHAT_ID') || telegramChaptersChatId;
const telegramAnimeThreadId = parseBoundedInt(
  process.env.TELEGRAM_ANIME_THREAD_ID,
  4097,
  1,
  Number.MAX_SAFE_INTEGER,
);
const maxBotToken = optional('MAX_BOT_TOKEN');
const maxChatId = optional('MAX_CHAT_ID');
const maxEnabled = parseBool(process.env.MAX_ENABLED, false);
const telegramEnabled = parseBool(
  process.env.TELEGRAM_ENABLED,
  Boolean(telegramBotToken && telegramChatId),
);

if (telegramEnabled && (!telegramBotToken || !telegramChatId)) {
  throw new Error('TELEGRAM_ENABLED=true requires TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID');
}
if (maxEnabled && (!maxBotToken || !maxChatId)) {
  throw new Error('MAX_ENABLED=true requires MAX_BOT_TOKEN and MAX_CHAT_ID');
}
if (!telegramEnabled && !maxEnabled) {
  throw new Error('Enable at least one delivery: TELEGRAM_ENABLED or MAX_ENABLED');
}

module.exports = {
  telegramEnabled,
  telegramBotToken,
  telegramChatId,
  telegramCommunityChatId: optional('TELEGRAM_COMMUNITY_CHAT_ID') || '@tomilo_lib_ru',
  notifyFeedStats: parseBool(process.env.NOTIFY_FEED_STATS, true),
  notifyCup: parseBool(process.env.NOTIFY_CUP, true),
  cupEarlyDate: optional('CUP_EARLY_DATE'),
  cupTime: parseTimeOfDay(process.env.CUP_TIME, '18:00'),
  telegramChaptersChatId,
  telegramChaptersThreadId,
  telegramAnimeChatId,
  telegramAnimeThreadId,
  telegramReportsChatId,
  telegramReportsThreadId,
  /** Публичные уведомления в MAX. Поддерживается самостоятельный MAX-only режим. */
  maxEnabled,
  maxBotToken,
  maxChatId,
  apiUrl: (process.env.API_URL || 'http://localhost:3001/api').replace(/\/$/, ''),
  siteUrl: (process.env.SITE_URL || 'https://tomilo-lib.ru').replace(/\/$/, ''),
  animeSiteUrl: (process.env.ANI_SITE_URL || 'https://tomilo-ani.ru').replace(/\/$/, ''),
  /** Базовый URL для картинок с сервера. По умолчанию = siteUrl. */
  imageBaseUrl: (process.env.IMAGE_BASE_URL || process.env.SITE_URL || 'https://tomilo-lib.ru').replace(/\/$/, ''),
  /** CDN для загрузок и декораций пользователей. */
  mediaBaseUrl: (process.env.MEDIA_BASE_URL || 'https://cdn.tomilo-lib.ru').replace(/\/$/, ''),
  /** Базовый URL для картинок из облака (например S3). Если задан, при относительном coverImage пробуем оба варианта. */
  imageCloudBaseUrl: process.env.IMAGE_CLOUD_BASE_URL
    ? String(process.env.IMAGE_CLOUD_BASE_URL).replace(/\/$/, '')
    : 'https://s3.regru.cloud/tomilolib',
  pollIntervalMs: Math.max(60_000, parseInt(process.env.POLL_INTERVAL_MS || '300000', 10)),
  /** Ночные тихие часы по Москве. В это время Telegram отправляет сообщения без звука. */
  quietHoursStart: parseTimeOfDay(process.env.QUIET_HOURS_START, '00:00'),
  quietHoursEnd: parseTimeOfDay(process.env.QUIET_HOURS_END, '08:00'),
  isQuietHours(now) {
    return isMoscowQuietHours(
      parseTimeOfDay(process.env.QUIET_HOURS_START, '00:00'),
      parseTimeOfDay(process.env.QUIET_HOURS_END, '08:00'),
      now,
    );
  },
  /** Ограничение одной волны, чтобы накопившиеся обновления не стали спамом. */
  maxPublicNotificationsPerRun: parseBoundedInt(process.env.MAX_PUBLIC_NOTIFICATIONS_PER_RUN, 5, 1, 20),
  maxPersonalNotificationsPerRun: parseBoundedInt(process.env.MAX_PERSONAL_NOTIFICATIONS_PER_RUN, 5, 1, 20),
  notifyDailyAppPromo: parseBool(process.env.NOTIFY_DAILY_APP_PROMO, true),
  notifyDailySupport: parseBool(process.env.NOTIFY_DAILY_SUPPORT, true),
  /** Еженедельная карточка с пятью лидерами; отключается без изменения кода. */
  notifyMonthlyLeaders: parseBool(process.env.NOTIFY_MONTHLY_LEADERS, true),
  notifyDailyChronicle: parseBool(process.env.NOTIFY_DAILY_CHRONICLE, true),
  chronicleTime: parseTimeOfDay(process.env.CHRONICLE_TIME, '12:00'),
  leadersPeriod: ['week', 'month', 'all'].includes(optional('LEADERS_PERIOD'))
    ? optional('LEADERS_PERIOD') : 'month',
  leadersCategories: configuredLeaderboardCategories.length
    ? configuredLeaderboardCategories : ['chaptersRead', 'ratings', 'comments', 'streak', 'likesReceived'],
  monthlyLeadersIntervalMs: parseBoundedInt(
    process.env.MONTHLY_LEADERS_INTERVAL_HOURS,
    168,
    24,
    24 * 31,
  ) * 60 * 60_000,
  /** Подсказка, как включить отображение скрытых глав; по умолчанию раз в неделю. */
  notifyHiddenChaptersGuide: parseBool(process.env.NOTIFY_HIDDEN_CHAPTERS_GUIDE, true),
  hiddenChaptersGuideIntervalMs: parseBoundedInt(
    process.env.HIDDEN_CHAPTERS_GUIDE_INTERVAL_HOURS,
    168,
    24,
    24 * 30,
  ) * 60 * 60_000,
  /** Публичная ссылка на пост-инструкцию о скрытых главах (необязательно для private-канала). */
  hiddenChaptersGuideUrl: optional('HIDDEN_CHAPTERS_GUIDE_URL'),
  /** Пост поддержки — не чаще одного раза в сутки. */
  supportPromoIntervalMs: parseBoundedInt(
    process.env.SUPPORT_PROMO_INTERVAL_MINUTES,
    1440,
    1440,
    10080,
  ) * 60_000,
  dailyPromotionPauseMs: parseBoundedInt(process.env.DAILY_PROMOTION_PAUSE_MINUTES, 20, 1, 180) * 60_000,
  postReactionsEnabled: parseBool(process.env.POST_REACTIONS_ENABLED, true),
  /** Небольшая доля постов остаётся без реакции, чтобы канал выглядел естественно. */
  postReactionSkipPercent: parseBoundedInt(process.env.POST_REACTION_SKIP_PERCENT, 15, 0, 90),
  rustoreUrl: process.env.RUSTORE_URL || 'https://www.rustore.ru/catalog/app/ru.tomilo.lib.mobile',
  googlePlayUrl: process.env.GOOGLE_PLAY_URL || 'https://play.google.com/store/apps/details?id=ru.tomilolib.mobile&hl=ru',
  donateUrl: (process.env.DONATE_URL || '').trim(),
  donateUrlTbank: (process.env.DONATE_URL_TBANK || '').trim(),
  statePath: process.env.STATE_PATH || '.bot-state.json',
  // v2 не использует старые fallback-карточки с TL как кэш настоящей обложки.
  coverCacheDir: process.env.COVER_CACHE_DIR || '/data/cover-cache-v2',

  // --- Оповещения (вкл/выкл в конфиге) ---
  /** Оповещения о новых главах в канал */
  notifyNewChapters: parseBool(process.env.NOTIFY_NEW_CHAPTERS, true),
  /** Публичные уведомления о новых сериях аниме. */
  notifyAnimeUpdates: parseBool(process.env.NOTIFY_ANIME_UPDATES, true),
  /** Личные уведомления о главах в закладках (очередь API) */
  notifyPersonalBookmarks: parseBool(process.env.NOTIFY_PERSONAL_BOOKMARKS, true),
  /** Жалобы из очереди API отправляются этим контейнером через VPN. */
  notifyReports: parseBool(process.env.NOTIFY_REPORTS, true),
  reportsPollIntervalMs: parseBoundedInt(process.env.REPORTS_POLL_INTERVAL_MS, 15000, 10000, 300000),
  /** Секрет для /telegram/bot/* (тот же, что TELEGRAM_BOT_API_SECRET на API) */
  botApiSecret: (process.env.BOT_API_SECRET || process.env.TELEGRAM_BOT_API_SECRET || '').trim(),
  monitorEnabled: parseBool(process.env.MONITOR_ENABLED, true),
  monitorChatId: optional('MONITOR_CHAT_ID'),
  monitorUsername: optional('MONITOR_USERNAME') || 'tomilodev',
  monitorStatePath: optional('MONITOR_STATE_PATH') || '/data/server-monitor-state.json',
  monitorMetricsPath: optional('MONITOR_METRICS_PATH') || '/host-metrics/metrics.json',
  monitorTargets: [
    { key: 'lib', label: 'Tomilo Lib', url: 'https://tomilo-lib.ru/' },
    { key: 'ani', label: 'Tomilo Ani', url: 'https://tomilo-ani.ru/' },
    { key: 'api', label: 'API, MongoDB, Redis, worker', url: 'https://tomilo-lib.ru/api/health/ready' },
    { key: 'ani-health', label: 'Ani health', url: 'https://tomilo-ani.ru/health' },
  ],
  /** Оповещения «Новый тайтл на сайте» — когда к тайтлу, созданному сегодня, добавляются главы */
  notifyNewTitles: parseBool(process.env.NOTIFY_NEW_TITLES, true),
  /** Таблица лидеров: уведомлять об изменении позиций в рейтинге (sortBy: rating или views) */
  notifyLeaderboard: parseBool(process.env.NOTIFY_LEADERBOARD, false),
  leaderboardSize: Math.min(50, Math.max(5, parseInt(process.env.LEADERBOARD_SIZE || '10', 10))),
  leaderboardSort: (process.env.LEADERBOARD_SORT || 'rating').toLowerCase() === 'views' ? 'views' : 'rating',
  /** Юбилейные главы: уведомлять при выходе 50-й, 100-й, 200-й и т.д. */
  notifyMilestoneChapters: parseBool(process.env.NOTIFY_MILESTONE_CHAPTERS, false),
  milestoneChapters: parseMilestoneChapters(process.env.MILESTONE_CHAPTERS),
  /** Тайтл набрал за день не меньше N просмотров (требует поддержки views в API) */
  notifyDailyViews: parseBool(process.env.NOTIFY_DAILY_VIEWS, false),
  dailyViewsMin: Math.max(1, parseInt(process.env.DAILY_VIEWS_MIN || '1000', 10)),

  /** Использовать улучшенные обложки с информацией о сайте */
  cardTheme: process.env.CHAPTER_CARD_THEME === 'dark' ? 'dark' : 'light',
  useEnhancedCovers: parseBool(process.env.USE_ENHANCED_COVERS, true),
};
