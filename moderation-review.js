'use strict';

const COMMAND = /^\/(modreport|modqueue|moddone)(?:@(\w+))?(?:\s+([^\n]*))?\s*$/i;
const CHAT = /^-\d{1,15}$/;
const MESSAGE = /^[1-9]\d{0,14}$/;
const ACTOR = /^[1-9]\d{0,15}$/;

function setupModerationReview(bot, { apiFetch, config, waitForMessageSlot, now = Date.now }) {
  if (!config.botApiSecret) return;
  let botName;
  let scope;
  let scopeUntil = 0;
  let scopeRequest;
  const recent = new Map();
  const post = (path, body) => apiFetch(`/telegram/assistant/${path}`, { method: 'POST', body: JSON.stringify(body) });
  const reply = async (id, text) => {
    await waitForMessageSlot();
    await bot.sendMessage(id, text, { link_preview_options: { is_disabled: true } });
  };
  async function getScope() {
    if (scope && scopeUntil > now()) return scope;
    if (!scopeRequest) {
      scopeRequest = (async () => {
        try {
          const value = await apiFetch('/telegram/assistant/moderation-scope');
          scope = { chatIds: value.chatIds ?? [], adminIds: value.adminIds ?? [] };
        } catch { scope = { chatIds: [], adminIds: [] }; }
        scopeUntil = now() + 15_000;
        return scope;
      })().finally(() => { scopeRequest = undefined; });
    }
    return scopeRequest;
  }
  async function onMessage(message) {
    const match = typeof message?.text === 'string' ? COMMAND.exec(message.text.trim()) : null;
    if (!match || message.from?.is_bot || message.sender_chat) return;
    const [, name, target, args = ''] = match;
    const action = name.toLowerCase();
    const chatId = String(message.chat?.id ?? '');
    const actor = String(message.from?.id ?? '');
    if (!ACTOR.test(actor)) return;
    if (action === 'modreport') {
      if (!['group', 'supergroup'].includes(message.chat?.type) ||
          !CHAT.test(chatId) || !MESSAGE.test(String(message.reply_to_message?.message_id ?? ''))) return;
    } else if (message.chat?.type !== 'private' || chatId !== actor) return;
    const { chatIds, adminIds } = await getScope();
    if (!Array.isArray(chatIds) || !Array.isArray(adminIds) || !chatIds.length || !adminIds.length) return;
    if (action === 'modreport' ? !chatIds.includes(chatId) : !adminIds.includes(actor)) return;
    if (target) {
      // Only resolve the name for a valid command in a configured group/admin DM.
      botName ??= (await bot.getMe()).username;
      if (!botName || botName.toLowerCase() !== target.toLowerCase()) return;
    }
    if (action === 'modreport') {
      const current = now();
      for (const [id, until] of recent) if (until <= current) recent.delete(id);
      if (recent.has(actor) || recent.size >= 400) return;
      recent.set(actor, current + 60_000);
      await post('moderation-report', { chatId, messageId: String(message.reply_to_message.message_id) });
      return;
    }
    if (action === 'modqueue') {
      const { reports, remaining } = await post('moderation-queue', { moderatorId: actor });
      const lines = reports.slice(0, 15).filter(item => chatIds.includes(item.chatId) && MESSAGE.test(item.messageId)).map(item => {
        const link = /^-100[1-9]\d+$/.test(item.chatId) ? ` · https://t.me/c/${item.chatId.slice(4)}/${item.messageId}` : '';
        return `${item.chatId} ${item.messageId}${link}`;
      });
      const suffix = Number.isSafeInteger(remaining) && remaining > 0 ? `\nЕщё: ${remaining}.` : '';
      await reply(chatId, lines.length
        ? `Жалобы на проверку:\n${lines.join('\n')}${suffix}\n\nПосле проверки: /moddone ID_чата ID_сообщения`
        : 'Новых жалоб в очереди нет.');
      return;
    }
    const [targetChat, targetMessage, extra] = args.trim().split(/\s+/);
    if (extra || !chatIds.includes(targetChat) || !MESSAGE.test(targetMessage)) return;
    const result = await post('moderation-reviewed', { moderatorId: actor, chatId: targetChat, messageId: targetMessage });
    if (result.reviewed) await reply(chatId, 'Убрал из очереди. Сообщение в чате не изменено.');
  }
  bot.on('message', message => onMessage(message).catch(error => {
    console.warn('[MODERATION] Command failed:', error.status || error.code || 'unknown');
  }));
}
module.exports = { setupModerationReview };
