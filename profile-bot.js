/** Личный кабинет Telegram. Канальные публикации остаются в index.js. */
const COMMANDS = [
  { command: 'library', description: 'Моя библиотека' },
  { command: 'daily', description: 'Задания и награды' },
  { command: 'start', description: 'Начать работу' },
  { command: 'link', description: 'Привязать профиль' },
  { command: 'profile', description: 'Информация о профиле' },
  { command: 'notifications', description: 'Уведомления и звук' },
];
const LINK_CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/i;
function profileText(info) {
  if (!info.linked) return '👤 Профиль не привязан.\n\nПолучите код на сайте: Профиль → Настройки → Telegram. Отправьте /link КОД или откройте ссылку привязки.';
  return ['👤 Профиль', '', `Имя: ${info.username || '—'}`,
    `Уровень: ${info.level ?? '—'}`, `Монеты активности: ${info.balance ?? '—'}`,
    `Премиум: ${info.isPremium ? 'активен' : 'не активен'}`, '',
    `🔔 Новые главы в закладках: ${info.notificationsEnabled !== false ? 'включены' : 'выключены'}`,
    `🔊 Звук: ${info.soundEnabled !== false ? 'включён' : 'выключен'}`].join('\n');
}
function profileKeyboard(info, siteUrl) {
  const rows = [];
  if (siteUrl.startsWith('https://')) rows.push([{ text: '📚 Моя библиотека', style: 'primary', web_app: { url: siteUrl + '/telegram' } }]);
  if (info.linked) {
    rows.push([{ style: info.notificationsEnabled === false ? 'success' : 'danger', text: info.notificationsEnabled !== false ? '🔕 Выключить уведомления' : '🔔 Включить уведомления', callback_data: `profile:enabled:${info.notificationsEnabled !== false ? 0 : 1}` }]);
    rows.push([{ style: info.soundEnabled === false ? 'success' : 'danger', text: info.soundEnabled !== false ? '🔇 Выключить звук' : '🔊 Включить звук', callback_data: `profile:sound:${info.soundEnabled !== false ? 0 : 1}` }]);
  }
  rows.push([{ style: 'primary', text: info.linked ? 'Профиль на сайте' : 'Привязать профиль', url: `${siteUrl}/profile?tab=settings&section=telegram` }]);
  return { inline_keyboard: rows };
}
function setupProfileBot(bot, { forward, apiFetch, config, waitForMessageSlot = async () => {} }) {
  const unwrap = json => json.data ?? json;
  const send = async (chatId, text, options = {}) => {
    await waitForMessageSlot();
    return bot.sendMessage(chatId, text, options);
  };
  const show = async (chatId, info) => send(chatId, profileText(info), { reply_markup: profileKeyboard(info, config.siteUrl) });
  const get = async id => unwrap(await apiFetch(`/telegram/bot/user/${id}`));
  const privateChat = (msg, from) => msg?.chat?.type === 'private' && msg.chat.id === from?.id;
  const fail = async (chatId, error) => {
    console.warn('[PROFILE] Request failed:', error.status || error.code || 'unknown');
    await send(chatId, [400, 409].includes(error.status) && error.apiMessage
      ? String(error.apiMessage)
      : 'Не удалось выполнить действие. Попробуйте позже.').catch(() => {});
  };
  async function subscription(id, titleId, action, messageId) {
    if (config.controls?.follow === false && action !== 'mute')
      return send(id, 'Подписки из постов временно отключены.');
    const info = unwrap(await apiFetch('/telegram/bot/follow', {
      method: 'POST', body: JSON.stringify({ telegramUserId: id, titleId, action }),
    }));
    if (!info.linked) {
      const keyboard = profileKeyboard(info, config.siteUrl);
      keyboard.inline_keyboard.push([{ text: 'Проверить привязку', callback_data: 'follow:check:' + titleId }]);
      return send(id, profileText(info), { reply_markup: keyboard });
    }
    const text = ['«' + info.title + '»', info.active
      ? 'Вы подписаны на новые главы.' : 'Отдельная подписка на главы выключена. Настройки закладок остаются прежними.',
      info.muted && 'Общие уведомления выключены. Проверьте /notifications и настройки на сайте.',
    ].filter(Boolean).join('\n');
    const reply_markup = { inline_keyboard: [[{
      text: info.active ? 'Отписаться' : 'Подписаться на главы',
      callback_data: 'follow:' + (info.active ? 'mute' : 'follow') + ':' + titleId,
    }]] };
    if (!messageId) return send(id, text, { reply_markup });
    await bot.editMessageText(text, { chat_id: id, message_id: messageId, reply_markup }).catch(e => {
      if (!String(e.message).includes('message is not modified')) throw e;
    });
  }
  async function onMessage(msg) {
    if (!privateChat(msg, msg.from) || typeof msg.text !== 'string') return;
    try {
      const command = msg.text.trim().match(/^\/(start|daily|library|link|profile|notifications|status|help)(?:@\w+)?(?:\s+(.*))?$/i);
      const name = command?.[1].toLowerCase();
      const argument = command?.[2]?.trim() || '';
      if (name === 'start' && /^follow_[a-f0-9]{24}$/i.test(argument))
        return await subscription(msg.from.id, argument.slice(7), 'check');
      if (name === 'daily' || (name === 'start' && argument === 'daily'))
        return await send(msg.chat.id, 'Выполняйте задания на сайте и забирайте награды в библиотеке.', {
          reply_markup: { inline_keyboard: [[{ text: 'Задания на сегодня', web_app: { url: config.siteUrl + '/telegram?tab=daily' } }]] },
        });
      if (name === 'library' || (name === 'start' && argument === 'library')) return send(msg.chat.id, 'Закладки и история чтения', { reply_markup: { inline_keyboard: [profileKeyboard({linked:false}, config.siteUrl).inline_keyboard[0]] } });
      if (name === 'start' && ['notifications','profile'].includes(argument)) return show(msg.chat.id, await get(msg.from.id));
      const plainCode = !command && LINK_CODE_RE.test(msg.text.trim()) ? msg.text.trim() : '';
      const code = name === 'link'
        ? argument
        : name === 'start' && argument.toLowerCase().startsWith('link_')
          ? argument.slice(5)
          : plainCode;
      if (code) {
        await apiFetch('/telegram/bot/link', { method: 'POST', body: JSON.stringify({ code: code.toUpperCase(), telegramUserId: msg.from.id, chatId: msg.chat.id, username: msg.from.username }) });
        await send(msg.chat.id, '✅ Профиль привязан. Здесь будут приходить персональные уведомления о новых главах в закладках.', { reply_markup: { remove_keyboard: true } });
      } else if (name === 'link') {
        return show(msg.chat.id, { linked: false });
      } else if (['👤 Профиль', '🔔 Уведомления'].includes(msg.text.trim())) {
        await send(msg.chat.id, 'Настройки теперь под сообщением профиля.', { reply_markup: { remove_keyboard: true } });
      } else if (name === 'start' || name === 'help') {
        await send(msg.chat.id, 'Tomilo Lib\n\nЧтобы привязать аккаунт, отправьте сюда 8-значный код с сайта или команду /link КОД.\n\n/profile — профиль\n/notifications — уведомления и звук', { reply_markup: { remove_keyboard: true } });
      } else if (!command) {
        if (!/^\/(?:link|start)\b/i.test(msg.text.trim()) && forward?.(msg)) return;
        return send(msg.chat.id, 'Отправьте 8-значный код привязки из профиля на сайте или откройте /profile.');
      }
      await show(msg.chat.id, await get(msg.from.id));
    } catch (error) { await fail(msg.chat.id, error); }
  }
  async function onCallback(query) {
    if (query.data?.startsWith('quiz:')) return;
    if (!privateChat(query.message, query.from)) {
      await bot.answerCallbackQuery(query.id, { text: 'Откройте личный чат с ботом.' }).catch(() => {});
      return;
    }
    try {
      const follow = query.data?.match(/^follow:(follow|mute|check):([a-f0-9]{24})$/i);
      if (follow) {
        await bot.answerCallbackQuery(query.id);
        return await subscription(query.from.id, follow[2], follow[1], query.message.message_id);
      }
      const match = query.data?.match(/^profile:(enabled|sound):([01])$/);
      await bot.answerCallbackQuery(query.id, match ? {} : { text: 'Меню устарело. Откройте /profile.' });
      if (!match) return;
      const settings = match[1] === 'enabled' ? { enabled: match[2] === '1' } : { soundEnabled: match[2] === '1' };
      const info = unwrap(await apiFetch('/telegram/bot/notifications', { method: 'POST', body: JSON.stringify({ telegramUserId: query.from.id, ...settings }) }));
      try {
        await bot.editMessageText(profileText(info), { chat_id: query.message.chat.id, message_id: query.message.message_id, reply_markup: profileKeyboard(info, config.siteUrl) });
      } catch (error) {
        if (!String(error.message).includes('message is not modified')) throw error;
      }
    } catch (error) { await fail(query.message.chat.id, error); }
  }
  bot.on('message', onMessage);
  bot.on('callback_query', onCallback);
  return { onMessage, onCallback };
}
module.exports = { setupProfileBot, profileText, profileKeyboard, COMMANDS };
