// Compatibility for callers that still import the Android-only template.
const { promotion } = require("./promotions");
const { text } = promotion("android", { siteUrl: "https://tomilo-lib.ru" });
module.exports = {
  imageName: "promo-android.jpg",
  text,
  androidReleaseButtons: (config) =>
    promotion("android", {
      siteUrl: "https://tomilo-lib.ru",
      ...config,
    }).reply_markup.inline_keyboard.flat(),
};
