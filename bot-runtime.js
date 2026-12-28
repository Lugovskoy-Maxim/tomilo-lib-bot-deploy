const fs = require('node:fs/promises');
const { promotion, publishPromotion } = require('./promotions');

function trackedPromo(post, config) {
  if (post.id !== 'android') return post;
  const site = config.siteUrl.replace(/\/+$/, '');
  const links = new Map([
    [site + '/apps', site + '/apps?utm_source=telegram'],
    [config.googlePlayUrl, site + '/api/telegram/metrics/store/google-play'],
    [config.rustoreUrl, site + '/api/telegram/metrics/store/rustore'],
  ]);
  const rows = post.reply_markup.inline_keyboard.map(row =>
    row.map(b => ({ ...b, url: links.get(b.url) || b.url })));
  return { ...post, reply_markup: { inline_keyboard: rows } };
}

function apkPost(config, apk) {
  const post = trackedPromo(promotion('android', config), config);
  const escape = s => String(s).replaceAll('&', '&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const notes = String(apk.changes || '').slice(0,800).split(/\r?\n/)
    .map(line => line.trim().replace(/^[-•*]\s+/, '')).filter(Boolean);
  post.text = '<b>Tomilo Lib для Android · v' + escape(apk.version) + '</b>\n\n' +
    (notes.length ? notes.map(line => '• ' + escape(line)).join('\n') : 'Обновление уже можно скачать с сайта.');
  return post;
}

async function refreshRuntime({ bot, apiFetch, config, waitForMessageSlot, getMoscowDate }) {
  const { data } = await apiFetch('/telegram/bot/runtime');
  config.controls = data.controls || {};
  const apk = data.apk;
  if (!apk?.version || !apk.url || !config.telegramEnabled) return;
  const file = config.statePath + '.apk.json';
  const history = await fs.readFile(file, 'utf8').then(JSON.parse).catch(err => {
    if (err.code !== 'ENOENT') throw err;
    return { seen: [] };
  });
  config.releaseDate = history.lastPost;
  if (history.seen.includes(apk.version)) return;
  const save = async () => {
    await fs.writeFile(file + '.tmp', JSON.stringify(history), { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
  };
  if (config.controls.apk !== false) {
    await waitForMessageSlot();
    const message = await publishPromotion(bot, config.telegramChatId, apkPost(config, apk), config.isQuietHours());
    if (!message?.message_id) throw new Error('Missing APK message ID');
    history.lastPost = config.releaseDate = getMoscowDate();
  }
  history.seen = [...history.seen.slice(-199), apk.version];
  await save();
}

async function startRuntime(deps) {
  const tick = async () => {
    try { await refreshRuntime(deps); }
    catch (e) { console.warn('[RUNTIME] Settings or release unavailable', e.status || e.code || e.name); }
    finally { setTimeout(tick, 60000).unref(); }
  };
  await tick();
}
module.exports = { trackedPromo, apkPost, refreshRuntime, startRuntime };
