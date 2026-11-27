const imageName = 'android-release-promo.png';
const text = [
  '<b>📱 Приложение Tomilo Lib для Android вышло!</b>',
  '',
  'Читайте мангу в приложении и продолжайте с сохранённого места.',
  'Установите Tomilo Lib из Google Play или RuStore.',
].join('\n');

function androidReleaseButtons(config) {
  return [
    { text: 'Скачать в Google Play ↗', url: config.googlePlayUrl },
    { text: 'Скачать в RuStore ↗', url: config.rustoreUrl },
  ];
}

module.exports = { imageName, text, androidReleaseButtons };
