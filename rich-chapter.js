// The bundled Telegram client predates sendRichMessage. Use its authenticated
// multipart transport so the photo and the buttons are part of one message.
function richText(html) {
  const decode = value => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return html.split(/(<b>[^<]*<\/b>|<code>[^<]*<\/code>)/g).filter(Boolean).map(part =>
    part.startsWith('<b>') ? { type: 'bold', text: decode(part.slice(3, -4)) } :
    part.startsWith('<code>') ? { type: 'code', text: decode(part.slice(6,-7)) } : decode(part));
}

function publishRichChapter(bot, { chatId, photoPayload, text, opts, messageId }) {
  const blocks = [];
  const formData = { chat_id: String(chatId) };
  if (messageId) formData.message_id = String(messageId);
  else {
    if (opts.message_thread_id) formData.message_thread_id = String(opts.message_thread_id);
    if (opts.disable_notification) formData.disable_notification = 'true';
  }
  if (photoPayload) {
    if (Buffer.isBuffer(photoPayload)) {
      formData.cover = { value: photoPayload, options: { filename: 'cover.jpg', contentType: 'image/jpeg' } };
    }
    blocks.push({ type: 'photo', photo: { type: 'photo', media: formData.cover ? 'attach://cover' : photoPayload } });
  }
  blocks.push({ type: 'paragraph', text: richText(text) });
  for (const row of opts.reply_markup.inline_keyboard) {
    blocks.push({ type: 'buttons', buttons: row.map(({ text, url }) => ({ text, url })) });
  }
  formData.rich_message = JSON.stringify({ blocks, skip_entity_detection: true });
  return bot._request(messageId ? 'editMessageText' : 'sendRichMessage', { formData });
}

module.exports = { publishRichChapter };
