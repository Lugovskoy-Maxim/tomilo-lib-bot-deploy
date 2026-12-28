const { publishRichChapter } = require('./rich-chapter');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');

function chapterDestinations(config) {
  const destinations = [
    { chatId: config.telegramChatId },
    { chatId: config.telegramChaptersChatId, threadId: config.telegramChaptersThreadId },
  ].filter((target) => target.chatId);
  return destinations.filter((target, index) => destinations.findIndex((other) =>
    String(other.chatId) === String(target.chatId) && other.threadId === target.threadId) === index);
}

function destinationKey(key, target) {
  return JSON.stringify([String(target.chatId), target.threadId || null, key]);
}

function dailyMessage(state, key, today, target) {
  const saved = state.telegramTitleMessages?.[destinationKey(key, target)];
  if (saved?.date === today) return saved;
  // Совместимость с сообщением в топике, сохранённым предыдущей версией.
  const legacy = state.titleMessages?.[key];
  if (!saved && target.threadId && legacy?.date === today &&
      String(legacy.chatId) === String(target.chatId)) return legacy;
  return null;
}

function dailyChapterMessages(state, key, today, destinations) {
  return destinations.map((target) => dailyMessage(state, key, today, target)).filter(Boolean);
}

function isNotModified(error) {
  return /message is not modified/i.test(error?.message || '');
}

function isMissingMessage(error) {
  return /message to edit not found/i.test(error?.message || '');
}

// A forwarded post is a snapshot. Replace it only after the new channel revision
// has reached the topic. A failed markup repair must never resend the post.
async function forwardChapter({ state, storageKey, existing, source, target, today,
  bot, opts, waitForMessageSlot, persist }) {
  let saved = existing;
  if (!saved || saved.forwardedFrom !== source.messageId || saved.fingerprint !== source.fingerprint) {
    await waitForMessageSlot();
    const result = await bot.forwardMessage(target.chatId, source.chatId, source.messageId, {
      ...(target.threadId ? { message_thread_id: target.threadId } : {}),
      disable_notification: opts.disable_notification === true,
    });
    if (!result?.message_id) throw new Error('No message_id returned for chapter forward');
    const markup = opts.reply_markup;
    const richRows = result.rich_message?.blocks?.filter(block => block.type === 'buttons');
    const needsButtons = markup?.inline_keyboard?.some((row, i) => row.some((button, j) =>
      richRows?.[i]?.buttons?.[j]?.url !== button.url &&
      result.reply_markup?.inline_keyboard?.[i]?.[j]?.url !== button.url));
    saved = {
      ...target, date: today, messageId: result.message_id, forwardedFrom: source.messageId,
      fingerprint: source.fingerprint, chapters: source.chapters, hasPhoto: source.hasPhoto,
      pendingButtons: !!needsButtons, previousId: existing?.messageId,
    };
    state.telegramTitleMessages[storageKey] = saved;
    persist();
    console.log('[CHAPTER] Forwarded', source.messageId, 'to topic', target.threadId,
      'message', saved.messageId, 'buttons retained:', !needsButtons);
  }
  if (saved.pendingButtons) {
    await waitForMessageSlot();
    try {
      await bot.editMessageReplyMarkup(opts.reply_markup, {
        chat_id: target.chatId, message_id: saved.messageId,
      });
    } catch (error) {
      if (!isNotModified(error)) throw error;
    }
    saved.pendingButtons = false;
    persist();
  }
  if (saved.previousId && saved.previousId !== saved.messageId) {
    try { await bot.deleteMessage(target.chatId, saved.previousId); }
    catch (error) { console.warn('Old chapter forward cleanup failed:', error.message); }
    delete saved.previousId;
    persist();
  }
}

async function syncChapterMessages({ state, key, today, destinations, chapters,
  photoPayload, text, opts, bot, sendPhotoOrMessage, waitForMessageSlot, persist, rich = false, discussionUsername, onPublished }) {
  state.telegramTitleMessages ||= {};
  // Одинаковый формат для обоих получателей, включая лимиты Telegram.
  const photo = photoPayload && (rich || text.length <= 1024) ? photoPayload : null;
  const photoHash = photo && createHash('sha256').update(photo).digest('hex');
  const fingerprint = createHash('sha256').update(text)
    .update(JSON.stringify(opts.reply_markup || {}))
    .update(photo || '').digest('hex');
  for (const target of destinations) {
    const storageKey = destinationKey(key, target);
    const existing = dailyMessage(state, key, today, target);
    const channel = destinations[0];
    if (String(target.chatId) !== String(channel.chatId)) {
      const source = dailyMessage(state, key, today, channel);
      if (!source?.messageId || source.fingerprint !== fingerprint) throw new Error('Channel post missing');
      await forwardChapter({ state, storageKey, existing, source, target, today,
        bot, opts, waitForMessageSlot, persist });
      const copy = state.telegramTitleMessages[storageKey];
      if (source.rich && discussionUsername && copy?.messageId && source.discussionId !== copy.messageId) {
        const path = [discussionUsername, target.threadId, copy.messageId].filter(Boolean).join('/');
        const rows = opts.reply_markup.inline_keyboard.map(row => [...row]);
        const button = { text: 'Обсудить', url: 'https://t.me/' + path };
        if (rows.at(-1)?.[0]?.url.includes('?start=follow_')) rows.at(-1).push(button);
        else rows.push([button]);
        try {
          await waitForMessageSlot();
          await publishRichChapter(bot, { chatId: source.chatId, messageId: source.messageId,
            photoPayload: photo, text, opts: { ...opts, reply_markup: { inline_keyboard: rows } } });
          source.discussionId = copy.messageId;
          persist();
        } catch (e) {
          console.warn('[CHAPTER] Discussion shortcut unavailable', e.code);
        }
      }
      continue;
    }
    if (existing?.fingerprint === fingerprint) continue;
    const { message_thread_id, ...commonOpts } = opts;
    const sendOpts = { ...commonOpts,
      ...(target.threadId ? { message_thread_id: target.threadId } : {}) };
    let result;
    let hasPhoto = !!photo;
    if (existing?.messageId) {
      const editOpts = { ...sendOpts, chat_id: target.chatId, message_id: existing.messageId };
      try {
        await waitForMessageSlot();
        if (existing.rich) {
          result = await publishRichChapter(bot, { chatId: target.chatId, messageId: existing.messageId,
            photoPayload: photo, text, opts: sendOpts });
        } else if (Buffer.isBuffer(photo) && existing.photoHash !== photoHash) {
          const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tomilo-card-'));
          try {
            const file = path.join(dir, 'cover.jpg');
            await fs.writeFile(file, photo);
            result = await bot.editMessageMedia(
              { type: 'photo', media: `attach://${file}`, caption: text, parse_mode: commonOpts.parse_mode },
              { chat_id: target.chatId, message_id: existing.messageId, reply_markup: JSON.stringify(commonOpts.reply_markup) });
          } finally {
            await fs.rm(dir, { recursive: true, force: true });
          }
        } else if (photo && typeof photo === 'string') {
          result = await bot.editMessageMedia(
            { type: 'photo', media: photo, caption: text, parse_mode: commonOpts.parse_mode },
            editOpts, { filename: 'cover.jpg', contentType: 'image/jpeg' });
        } else if (existing.hasPhoto && text.length <= 1024) {
          result = await bot.editMessageCaption(text, editOpts);
          hasPhoto = true;
        } else if (!existing.hasPhoto) {
          result = await bot.editMessageText(text, { ...editOpts, disable_web_page_preview: true });
        } else {
          // Подпись больше лимита: заменяем фото текстовым сообщением.
          throw new Error('Photo must be replaced with text');
        }
        result ||= { message_id: existing.messageId };
      } catch (error) {
        if (isNotModified(error)) result = { message_id: existing.messageId };
        else if (!isMissingMessage(error) && error.message !== 'Photo must be replaced with text') throw error;
      }
    }
    if (!result) {
      if (rich) {
        await waitForMessageSlot();
        result = await publishRichChapter(bot, { chatId: target.chatId, photoPayload: photo, text, opts: sendOpts });
      } else {
        result = await sendPhotoOrMessage({ photoPayload: photo, text, opts: sendOpts,
          chatId: target.chatId,
          fileOpts: Buffer.isBuffer(photo) ? { filename: 'cover.jpg', contentType: 'image/jpeg' } : undefined });
      }
      if (!result?.message_id) throw new Error('No message_id returned');
      hasPhoto = rich ? !!photo : Array.isArray(result.photo) && result.photo.length > 0;
      const previousId = existing?.messageId;
      state.telegramTitleMessages[storageKey] = {
        messageId: result.message_id, ...target, date: today, hasPhoto, chapters, fingerprint, photoHash, rich,
      };
      // Сохраняем доставку до следующего чата и необязательной очистки старого поста.
      persist();
      if (rich) await onPublished?.(result, target.chatId);
      if (previousId && previousId !== result.message_id) {
        try { await bot.deleteMessage(target.chatId, previousId); }
        catch (error) { console.warn('Old title post cleanup failed:', error.message); }
      }
    } else {
      state.telegramTitleMessages[storageKey] = {
        messageId: result.message_id || existing.messageId, rich: existing.rich, ...target, date: today, hasPhoto, chapters, fingerprint, photoHash,
      };
      persist();
    }
  }
}

module.exports = { chapterDestinations, dailyChapterMessages, syncChapterMessages };
