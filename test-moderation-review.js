'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setupModerationReview } = require('./moderation-review');
const groupId = '-10012345';
const make = ({ enabled = true, secret = 'fixture' } = {}) => {
  const calls = [], replies = [];
  let onMessage;
  const bot = {
    on(event, handler) { assert.equal(event, 'message'); onMessage = handler; },
    getMe: async () => ({ username: 'testbot' }),
    sendMessage: async (...args) => { replies.push(args); },
  };
  const apiFetch = async (path, opts) => {
    calls.push([path, opts && JSON.parse(opts.body)]);
    if (path.endsWith('moderation-scope')) {
      if (!enabled) throw Object.assign(new Error('not available'), { status: 404 });
      return { chatIds: [groupId], adminIds: ['72'] };
    }
    if (path.endsWith('moderation-queue')) return { reports: [{ chatId: groupId, messageId: '4' }], remaining: 0 };
    return { reviewed: true };
  };
  setupModerationReview(bot, { apiFetch, config: { botApiSecret: secret }, waitForMessageSlot: async () => {} });
  return { onMessage, calls, replies };
};
const group = (text = '/modreport@TestBot', id = groupId, actor = 100) => ({
  chat: { id, type: 'supergroup' }, from: { id: actor }, text,
  reply_to_message: { message_id: 4, text: 'do not copy', from: { id: 501 } },
});
const dm = (text, id = 72) => ({ chat: { id, type: 'private' }, from: { id }, text });

test('active poller uses its existing handler and forwards report IDs only once', async () => {
  const h = make();
  await h.onMessage(group('ordinary text'));
  assert.equal(h.calls.length, 0);
  await h.onMessage(group('/modreport@OtherBot'));
  await h.onMessage(group());
  await h.onMessage(group());
  await h.onMessage(group('/modreport', '-10099999'));
  assert.deepEqual(h.calls, [
    ['/telegram/assistant/moderation-scope', undefined],
    ['/telegram/assistant/moderation-report', { chatId: groupId, messageId: '4' }],
  ]);
  assert.equal(h.replies.length, 0);
});

test('only allowlisted administrator DMs can see or acknowledge the queue', async () => {
  const h = make();
  await h.onMessage(dm('/modqueue', 101));
  await h.onMessage(group('/modqueue', groupId, 72));
  await h.onMessage(dm('/modqueue'));
  await h.onMessage(dm(`/moddone ${groupId} 4`));
  assert.deepEqual(h.calls.map(([path]) => path), [
    '/telegram/assistant/moderation-scope',
    '/telegram/assistant/moderation-queue',
    '/telegram/assistant/moderation-reviewed',
  ]);
  assert.equal(h.replies.length, 2);
  assert.match(h.replies[0][1], /t\.me\/c\/12345\/4/);
  assert.match(h.replies[1][1], /Сообщение в чате не изменено/);
});

test('no registration without secret; no action on a disabled or undeployed backend', async () => {
  assert.equal(make({ secret: '' }).onMessage, undefined);
  const h = make({ enabled: false });
  await h.onMessage(group());
  await h.onMessage(dm('/modqueue'));
  assert.equal(h.calls.length, 1);
  assert.equal(h.replies.length, 0);
});
