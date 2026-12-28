const config = require('./config');
const { apiFetch } = require('./personal-notifications');
const { waitForMessageSlot } = require('./message-rate-limiter');

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function runSupportNotifications(bot) {
  if (!config.telegramEnabled || !config.botApiSecret || !config.monitorChatId) return;

  const response = await apiFetch('/telegram/bot/support-notifications?limit=30');
  if (!response.success || !Array.isArray(response.data)) {
    throw new Error('Invalid support notifications response');
  }

  for (const item of response.data) {
    if (!item?.id || !item?.body) continue;
    const text = [
      '<b>✉️ Новое сообщение в поддержку</b>',
      '',
      `👤 <b>${escapeHtml(item.username || 'Пользователь')}</b>`,
      '',
      escapeHtml(item.body),
    ].join('\n');
    await waitForMessageSlot();
    await bot.sendMessage(config.monitorChatId, text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      disable_notification: config.isQuietHours(),
    });
    await apiFetch('/telegram/bot/support-notifications/ack', {
      method: 'POST',
      body: JSON.stringify({ notificationIds: [item.id] }),
    });
  }
}

module.exports = { runSupportNotifications };
