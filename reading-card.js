function readingButton(siteUrl, slug, chapterId, guideUrl) {
  let url = siteUrl.replace(/\/$/, '');
  if (slug) {
    url += '/titles/' + encodeURIComponent(slug);
    if (chapterId) url += '/chapter/' + encodeURIComponent(chapterId);
  }
  const rows = [[{ text: '📖 Начать читать', url }]];
  if (guideUrl) rows.push([{ text: 'Как открыть скрытые главы', url: guideUrl }]);
  return { reply_markup: { inline_keyboard: rows } };
}

function chapterCaption(title, number, details = [], { count = 1, debut = false, free = false } = {}) {
  const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const name = escape(title || 'Без названия');
  const chapters = count === 1 ? 'Глава' : 'Главы';
  const label = `<b>${chapters} ${escape(number ?? '?')}</b>`;
  const headline = debut ? `🔥 Новый тайтл «${name}»! ${label}` :
    free ? `🔓 ${label} тайтла «${name}»` :
    `🔥 ${count === 1 ? 'Вышла новая' : 'Вышли новые'} ${label} тайтла «${name}»!`;
  return [
    headline,
    ...details.filter(Boolean),
    'Нажмите кнопку ниже, чтобы начать чтение 👇',
  ].join('\n');
}
// Telegram expects a photo, including when the CDN returns WebP or AVIF.
async function originalCover(urls, download) {
  for (const url of urls) {
    try {
      const bytes = await download(url);
      if (!bytes) continue;
      return await require('sharp')(bytes, { limitInputPixels: 40000000 }).rotate()
        .resize(1600, 2000, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 92 }).toBuffer();
    } catch {
      // Try the next source if a CDN returns a broken file.
    }
  }
  return null;
}
module.exports = { readingButton, chapterCaption, originalCover };
