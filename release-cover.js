const { createCanvas, registerFont, loadImage } = require("canvas");
const { drawWordmark } = require("./card-wordmark");
registerFont(require.resolve("./fonts/Exo2-900.ttf"), {
  family: "Release Text",
});
registerFont(require.resolve("./fonts/Anton.ttf"), {
  family: "Release Number",
});

function layout(numbers, count) {
  const parts = numbers.split(/, */);
  if (parts.length === 1) return [numbers];
  if (parts.length <= 3 && numbers.length <= 22 && !numbers.includes("(+")) {
    const a = parts.slice(0, -1).join(", ");
    return numbers.length <= 9 ? [numbers] : [a + ",", parts.at(-1)];
  }
  const [first, end = first] = parts[0].split("–").map(Number);
  const extra = count - Math.round(end - first + 1);
  const word =
    extra % 100 >= 11 && extra % 100 <= 14
      ? "глав"
      : extra % 10 === 1
        ? "глава"
        : [2, 3, 4].includes(extra % 10)
          ? "главы"
          : "глав";
  return [parts[0], "ещё " + extra + " " + word];
}
async function releaseCover(cover, numbers, count, adult = false) {
  if (!cover || !numbers) return cover;
  const image = await loadImage(cover);
  const { width, height } = image;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  // Anchor the overlay to the lower edge without cropping or stretching the original.
  const scale = Math.min(width / 720, height / 850);
  ctx.translate(0, height - 1020 * scale);
  ctx.scale(scale, scale);
  const right = width / scale;
  const gradient = ctx.createLinearGradient(0, 670, 0, 1020);
  gradient.addColorStop(0, "#08091000");
  gradient.addColorStop(0.55, "#08091099");
  gradient.addColorStop(1, "#080910fa");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 670, right, 350);
  await drawWordmark(ctx, adult ? "nsfw" : "lib", 35, 930, adult ? 26 : 31);
  if (adult) {
    ctx.fillStyle = "#ff7765";
    ctx.beginPath();
    ctx.roundRect(35, 853, 90, 52, 10);
    ctx.fill();
    ctx.font = '34px "Release Text"';
    ctx.fillStyle = "#101321";
    ctx.fillText("18+", 47, 891);
  }
  ctx.fillStyle = "#ff594e";
  ctx.fillRect(35, 978, adult ? 235 : 222, 6);
  ctx.textAlign = "right";
  ctx.shadowColor = "#080a15";
  ctx.shadowBlur = 10 * scale;
  ctx.shadowOffsetY = 4 * scale;
  ctx.font = '31px "Release Text"';
  ctx.fillStyle = "#fff";
  ctx.fillText(count === 1 ? "НОВАЯ ГЛАВА" : "НОВЫЕ ГЛАВЫ", right - 34, 839);
  ctx.fillStyle = "#ff7765";
  ctx.font = '132px "Release Number"';
  const lines = layout(numbers, count);
  if (lines.length === 1) ctx.fillText(lines[0], right - 36, 987, right - 335);
  else {
    ctx.font = '69px "Release Number"';
    ctx.fillText(lines[0], right - 36, 913, right - 335);
    if (lines[1].startsWith("ещё")) {
      ctx.font = '42px "Release Text"';
      ctx.fillStyle = "#fff";
    }
    ctx.fillText(lines[1], right - 36, 987, right - 335);
  }
  return canvas.toBuffer("image/jpeg", { quality: 0.93 });
}
module.exports = { releaseCover, layout };
