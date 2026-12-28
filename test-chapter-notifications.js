const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadState, saveState } = require('./state');
const { chapterDestinations, dailyChapterMessages, syncChapterMessages } = require('./chapter-notifications');
const destinations = chapterDestinations({ telegramChatId: '-1', telegramChaptersChatId: '-2', telegramChaptersThreadId: 44 });
function fixture() {
  const calls = [];
  const state = { titleMessages: {} };
  let id = 10;
  const args = { state, key: 'title', today: '2026-09-07', destinations,
    chapters: [{ chapterNumber: 1 }], photoPayload: Buffer.from('cover'), text: 'Chapter 1',
    opts: { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Read', url: 'https://tomilo-lib.ru' }]] } },
    waitForMessageSlot: async () => {}, persist: () => {},
    sendPhotoOrMessage: async (payload) => { calls.push(['send', payload]); return { message_id: ++id, photo: payload.photoPayload ? [{}] : undefined }; },
    bot: {
      forwardMessage: async (...params) => {
        calls.push(['forward', ...params]);
        return { message_id: ++id, reply_markup: args.opts.reply_markup };
      },
      editMessageReplyMarkup: async (...params) => calls.push(['markup', ...params]),
      editMessageMedia: async (media, opts) => { calls.push(['media', media, opts]); return { message_id: opts.message_id }; },
      editMessageCaption: async (text, opts) => { calls.push(['caption', text, opts]); return { message_id: opts.message_id }; },
      editMessageText: async (text, opts) => { calls.push(['text', text, opts]); return { message_id: opts.message_id }; },
      deleteMessage: async (...args) => calls.push(['delete', ...args]),
    },
  };
  return { args, calls, state };
}

test('publishes in channel first and forwards its message ID to topic 44', async () => {
  const { args, calls } = fixture();
  await syncChapterMessages(args);
  assert.equal(calls[0][1].chatId, '-1');
  assert.equal(calls[0][1].opts.message_thread_id, undefined);
  assert.deepEqual(calls.slice(1), [['forward', '-2', '-1', 11, {message_thread_id:44, disable_notification:false}]]);
});

test('missing buttons are repaired without duplicating a forward on retry', async () => {
  const { args, calls } = fixture();
  args.bot.forwardMessage = async () => { calls.push(['forward']); return { message_id: 12 }; };
  const repair = args.bot.editMessageReplyMarkup;
  args.bot.editMessageReplyMarkup = async () => { throw Error('429'); };
  await assert.rejects(syncChapterMessages(args), /429/);
  args.bot.editMessageReplyMarkup = repair;
  await syncChapterMessages(args);
  await syncChapterMessages(args);
  assert.deepEqual(calls.map(c => c[0]), ['send','forward','markup']);
  assert.deepEqual(calls[2].slice(1), [args.opts.reply_markup, {chat_id:'-2', message_id:12}]);
});

test('later chapters update the channel and replace its daily forward', async () => {
  const { args, calls, state } = fixture();
  await syncChapterMessages(args); calls.length = 0;
  await syncChapterMessages({ ...args, photoPayload: Buffer.from('new card'), text: 'Chapters 1–2', chapters: [{ chapterNumber: 1 }, { chapterNumber: 2 }] });
  assert.deepEqual(calls.map(c => c[0]), ['media','forward','delete']);
  assert.equal(calls[1][3], 11);
  assert.deepEqual(calls[2], ['delete','-2',12]);
  assert.equal(dailyChapterMessages(state, 'title', args.today, destinations).length, 2);
});

test('partial delivery survives restart and only retries the failed chat', async () => {
  const { args, calls, state } = fixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'title-delivery-'));
  try {
    const file = path.join(dir, 'state.json');
    args.persist = () => saveState(file, state);
    const bot = { ...args.bot, forwardMessage: async () => { throw new Error('timeout'); } };
    await assert.rejects(syncChapterMessages({ ...args, bot }), /timeout/);
    assert.equal(calls.length, 1);
    const restored = loadState(file);
    calls.length = 0;
    await syncChapterMessages({ ...args, state: restored, persist: () => {} });
    assert.equal(calls.length, 1); assert.deepEqual(calls[0].slice(0,4), ['forward','-2','-1',11]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('legacy topic post is replaced only after successful forwarding', async () => {
  const { args, calls, state } = fixture();
  state.titleMessages.title = { chatId: '-2', messageId: 9, date: args.today, hasPhoto: true, chapters: [{ chapterNumber: 1 }] };
  await syncChapterMessages(args);
  assert.deepEqual(calls.map((call) => call[0]), ['send', 'forward', 'delete']);
  assert.deepEqual(calls[2], ['delete','-2',9]);
});

test('transient caption edit errors do not create duplicate posts', async () => {
  const { args, calls } = fixture();
  await syncChapterMessages(args); calls.length = 0;
  args.bot.editMessageCaption = async () => { throw new Error('429 retry later'); };
  await assert.rejects(syncChapterMessages({ ...args, text: 'Chapter 2' }), /429/);
  assert.equal(calls.length, 0);
});

test('not modified is successful; identical retries do nothing; next day posts again', async () => {
  const { args, calls } = fixture();
  await syncChapterMessages(args); calls.length = 0;
  await syncChapterMessages(args); assert.equal(calls.length, 0);
  args.bot.editMessageCaption = async () => { throw new Error('Bad Request: message is not modified'); };
  await syncChapterMessages({ ...args, text: 'Chapter 2' });
  assert.deepEqual(calls.map(c=>c[0]), ['forward','delete']); calls.length = 0;
  await syncChapterMessages({ ...args, today: '2026-09-08' });
  assert.equal(calls.length, 2);
});

test('long captions use text in both chats and repeated updates stay text', async () => {
  const { args, calls } = fixture();
  args.text = 'a'.repeat(1100);
  await syncChapterMessages(args);
  assert.equal(calls[0][1].photoPayload, null); calls.length = 0;
  await syncChapterMessages({ ...args, text: 'b'.repeat(1100) });
  assert.deepEqual(calls.map((call) => call[0]), ['text', 'forward', 'delete']);
});

test('deduplicates identical destinations but keeps separate topics', () => {
  assert.equal(chapterDestinations({ telegramChatId: '-1', telegramChaptersChatId: '-1' }).length, 1);
  assert.equal(chapterDestinations({ telegramChatId: '-1', telegramChaptersChatId: '-1', telegramChaptersThreadId: 44 }).length, 2);
});
test('reading button falls back to title and keeps hidden guide', () => {
  const { readingButton } = require('./reading-card');
  const rows = readingButton('https://example.org/', 'a b', null, 'https://t.me/guide').reply_markup.inline_keyboard;
  assert.equal(rows[0][0].url, 'https://example.org/titles/a%20b');
  assert.equal(rows[1][0].url, 'https://t.me/guide');
});
test('new title uses the original portrait and a two-line caption for a batch', async () => {
  const { originalCover, chapterCaption } = require('./reading-card');
  const sharp = require('sharp');
  const bytes = await sharp({ create: { width: 400, height: 600, channels: 3, background: 'blue' } }).webp().toBuffer();
  const cover = await originalCover(['bad', 'good'], url => url === 'bad' ? Buffer.from('broken') : bytes);
  const { width, height, format } = await sharp(cover).metadata();
  assert.deepEqual([width, height, format], [400, 600, 'jpeg']);
  assert.equal(chapterCaption('Вторая жизнь злодейки', '1–2', [], { count: 2, debut: true }),
    '🔥 Новый тайтл «Вторая жизнь злодейки»! <b>Главы 1–2</b>\nНажмите кнопку ниже, чтобы начать чтение 👇');
});

test('rich releases keep the URL inside the post through edits and forwards', async () => {
  const { args, calls } = fixture();
  args.rich = true;
  let rich;
  args.bot._request = async (method, { formData }) => {
    calls.push([method]);
    assert.equal(formData.chat_id, '-1');
    assert.equal(formData.reply_markup, undefined);
    assert.deepEqual(formData.cover.value, args.photoPayload);
    rich = JSON.parse(formData.rich_message);
    assert.deepEqual(rich.blocks.map(b => b.type), ['photo', 'paragraph', 'buttons']);
    assert.equal(rich.blocks[0].photo.media, 'attach://cover');
    assert.deepEqual(rich.blocks[2].buttons, args.opts.reply_markup.inline_keyboard[0]);
    if (method === 'editMessageText') assert.equal(formData.message_id, '77');
    return { message_id: 77, rich_message: rich };
  };
  args.bot.forwardMessage = async (to, from, id, options) => {
    assert.equal(id, 77);
    assert.equal(options.message_thread_id, 44);
    calls.push(['forward']);
    return { message_id: 80 + calls.length, rich_message: rich };
  };
  args.text = '🔥 <b>Глава 121</b> «A &amp; B &lt;b&gt;»';
  await syncChapterMessages(args);
  assert.deepEqual(rich.blocks[1].text, ['🔥 ', { type: 'bold', text: 'Глава 121' }, ' «A & B <b>»']);
  await syncChapterMessages(args);
  await syncChapterMessages({ ...args, text: 'Главы 121–123, 123.5' });
  assert.deepEqual(calls.map(c => c[0]), ['sendRichMessage', 'forward', 'editMessageText', 'forward', 'delete']);
});

test('rich messages without cover keep the reading and hidden guide links', async () => {
  const { publishRichChapter } = require('./rich-chapter');
  const { readingButton } = require('./reading-card');
  const opts = readingButton('https://tomilo-lib.ru', 'demo', 'chapter-id', 'https://t.me/guide');
  const bot = { _request: (_, { formData }) => JSON.parse(formData.rich_message).blocks };
  const blocks = await publishRichChapter(bot, { chatId: 1, text: 'Глава', opts });
  assert.deepEqual(blocks.map(b => b.type), ['paragraph', 'buttons', 'buttons']);
  assert.ok(blocks[1].buttons[0].url.endsWith('/chapter/chapter-id'));
  assert.equal(blocks[2].buttons[0].url, 'https://t.me/guide');
});

test('discussion goes to the delivered topic message once, without changing the forwarded buttons', async () => {
  const {args,calls} = fixture();
  args.rich = true;
  args.discussionUsername = 'tomilo_lib_ru';
  args.bot._request = async (method, {formData}) => {
    calls.push([method, JSON.parse(formData.rich_message).blocks.at(-1).buttons]);
    return { message_id: 35 };
  };
  await syncChapterMessages(args);
  await syncChapterMessages(args);
  assert.deepEqual(calls.map(c=>c[0]), ['sendRichMessage','forward','editMessageText']);
  assert.equal(calls[2][1][0].url, 'https://t.me/tomilo_lib_ru/44/11');
  assert.equal(args.opts.reply_markup.inline_keyboard.length, 1);
});
