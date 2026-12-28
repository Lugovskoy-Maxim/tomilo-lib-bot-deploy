// Never retry a rejected topic post in General.
function communitySender(bot, config, send) {
  let target;
  return async (channel, payload) => {
    if (channel !== 'chat') return send(channel, payload);
    if (!target) {
      const chat = await bot.getChat(config.telegramCommunityChatId);
      if (!chat.is_forum || chat.type !== 'supergroup') throw new Error('Community forum unavailable');
      target = chat.id;
    }
    return send(channel, {
      ...payload, chatId: target,
      opts: { ...payload.opts, message_thread_id: 7 },
    });
  };
}
module.exports = { communitySender };
