function readingButton(siteUrl, slug, chapterId, guideUrl) {
  let url = siteUrl.replace(/\/$/, '');
  if (slug) {
    url += '/titles/' + encodeURIComponent(slug);
    if (chapterId) url += '/chapter/' + encodeURIComponent(chapterId);
  }
  const rows = [[{ text: '📖 Начать читать', style: 'primary', url }]];
  if (guideUrl) rows.push([{ text: 'Как открыть скрытые главы', url: guideUrl }]);
  return { reply_markup: { inline_keyboard: rows } };
}

function chapterCaption(title, number, details = []) {
  const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return [
    `🔥 Вышла новая <b>Глава ${escape(number ?? '?')}</b> тайтла «${escape(title || 'Без названия')}»!`,
    ...details.filter(Boolean),
    'Нажмите кнопку ниже, чтобы начать чтение 👇',
  ].join('\n');
}
module.exports = { readingButton, chapterCaption };
