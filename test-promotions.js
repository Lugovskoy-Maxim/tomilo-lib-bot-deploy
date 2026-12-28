const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const {
  promotion,
  publishPromotion,
  nextPromotion,
  recordPromotion,
} = require("./promotions");
const config = {
  siteUrl: "https://tomilo-lib.ru/",
  googlePlayUrl: "https://play.google.com/apps",
  rustoreUrl: "https://rustore.ru/app",
  donateUrl: "https://boosty.to/test",
  donateUrlTbank: "1234 & <test>",
  notifyDailyAppPromo: true,
  notifyDailySupport: true,
  notifyHiddenChaptersGuide: true,
  supportPromoIntervalMs: 86400000,
  hiddenChaptersGuideIntervalMs: 604800000,
};
for (const id of ["android", "guide", "support"]) {
  test(
    id + " uses one silent rich post with real image and embedded links",
    async () => {
      const post = promotion(id, config);
      const bot = {
        _request: async (method, { formData: f }) => {
          assert.equal(method, "sendRichMessage");
          assert.equal(f.disable_notification, "true");
          assert.equal(f.chat_id, "-100");
          const meta = await sharp(f.cover.value).metadata();
          assert.deepEqual(
            [meta.width, meta.height, meta.format],
            [1080, 620, "jpeg"],
          );
          const blocks = JSON.parse(f.rich_message).blocks;
          assert.equal(blocks[0].photo.media, "attach://cover");
          assert.equal(blocks[1].text[0].type, "bold");
          assert.deepEqual(
            blocks.slice(2).map((b) => b.buttons),
            post.reply_markup.inline_keyboard,
          );
          if (id === "android") {
            assert.equal(
              blocks[2].buttons[0].url,
              "https://tomilo-lib.ru/apps",
            );
            assert.deepEqual(
              blocks[3].buttons.map((b) => b.url),
              [config.googlePlayUrl, config.rustoreUrl],
            );
            assert.match(post.text, /APK/);
            assert.doesNotMatch(post.text, /вышло|GitHub/);
          }
          if (id === "guide")
            assert.match(blocks[2].buttons[0].url, /section=removed-chapters/);
          if (id === "support")
            assert.deepEqual(blocks[1].text.at(-1), {
              type: "code",
              text: config.donateUrlTbank,
            });
          return { message_id: 7 };
        },
      };
      assert.equal(
        (await publishPromotion(bot, -100, post, true)).message_id,
        7,
      );
    },
  );
}
test("support retains transfer link and skips disabled destinations", () => {
  const post = promotion("support", {
    ...config,
    donateUrlTbank: "https://tbank.ru/test",
    donateUrl: "",
  });
  assert.deepEqual(post.reply_markup.inline_keyboard, [
    [{ text: "Т-Банк", url: "https://tbank.ru/test" }],
  ]);
  assert.doesNotMatch(post.text, /<code>/);
});
test("due posts follow a single queue, preserving guide links and prior state", () => {
  const now = Date.now(),
    state = {},
    today = "2026-12-29";
  for (const [index, id] of ["android", "guide", "support"].entries()) {
    assert.equal(nextPromotion(state, config, today, now), id);
    recordPromotion(state, id, 31 + index, today, now, 1200000);
    assert.equal(state.promotionsPauseUntil, now + 1200000);
  }
  assert.equal(nextPromotion(state, config, today, now), null);
  assert.equal(state.hiddenChaptersGuideMessageId, 32);
  assert.equal(state.dailyPromotions.supportMessageId, 33);
  assert.equal(state.dailyPromotions.androidReleaseMessageId, 31);
});
test("never resend after a network timeout and preserve links on API rejection", async () => {
  let fallback = 0;
  const bot = {
    _request: async () => {
      throw Error("timeout");
    },
    sendPhoto: async (_, image, opts) => {
      fallback++;
      return opts;
    },
  };
  const post = promotion("android", config);
  await assert.rejects(publishPromotion(bot, -1, post, true), /timeout/);
  assert.equal(fallback, 0);
  bot._request = async () => {
    throw { response: { body: { error_code: 400 } } };
  };
  const options = await publishPromotion(bot, -1, post, true);
  assert.equal(fallback, 1);
  assert.equal(options.disable_notification, true);
  assert.deepEqual(options.reply_markup, post.reply_markup);
});
