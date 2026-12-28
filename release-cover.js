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
// Group saturated pixels by hue. A light tint keeps numbers legible on the dark fade.
function accentFor(image) {
  const sampler = createCanvas(32, 32).getContext("2d");
  sampler.drawImage(image, 0, 0, 32, 32);
  const pixels = sampler.getImageData(0, 0, 32, 32).data;
  const bins = Array.from({length: 12}, () => [0, 0, 0, 0]);
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = pixels.subarray(i, i + 3);
    const hi = Math.max(r,g,b), lo = Math.min(r,g,b), d = hi - lo;
    if (hi < 65 || d < 36 || pixels[i + 3] < 128) continue;
    const hue = hi === r ? (g-b)/d : hi === g ? 2+(b-r)/d : 4+(r-g)/d;
    const bin = bins[(Math.round(hue * 2) + 12) % 12];
    bin[0] += d;
    bin[1] += r - lo;
    bin[2] += g - lo;
    bin[3] += b - lo;
  }
  const [weight,...rgb] = bins.sort((a,b) => b[0]-a[0])[0];
  if (weight < 1200) return "#ff7765";
  const tint = rgb[2] > rgb[1] && rgb[0] < weight / 2 ? 154 : 120;
  return "rgb(" + rgb.map(c => Math.round(tint+(255-tint)*c/weight)).join(",") + ")";
}
async function releaseCover(cover, numbers, count, adult = false, { anime = false, adaptive = true } = {}) {
  if (!cover || !numbers) return cover;
  const image = await loadImage(cover);
  const { width, height } = image;
  const accent = adaptive ? accentFor(image) : "#ff7765";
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
  await drawWordmark(ctx, anime ? "ani" : adult ? "nsfw" : "lib", 35, 930, adult ? 26 : 31);
  if (adult) {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(35, 853, 90, 52, 10);
    ctx.fill();
    ctx.font = '34px "Release Text"';
    ctx.fillStyle = "#101321";
    ctx.fillText("18+", 47, 891);
  }
  ctx.fillStyle = accent;
  ctx.fillRect(35, 978, adult ? 235 : 222, 6);
  ctx.textAlign = "right";
  ctx.shadowColor = "#080a15";
  ctx.shadowBlur = 10 * scale;
  ctx.shadowOffsetY = 4 * scale;
  ctx.font = '31px "Release Text"';
  ctx.fillStyle = "#fff";
  ctx.fillText(anime ? (count === 1 ? "НОВАЯ СЕРИЯ" : "НОВЫЕ СЕРИИ") : count === 1 ? "НОВАЯ ГЛАВА" : "НОВЫЕ ГЛАВЫ", right - 34, 839);
  ctx.fillStyle = accent;
  ctx.font = '132px "Release Number"';
  const lines = anime
    ? numbers.length > 12 ? [numbers.split(", ")[0], "всего " + count] : [numbers]
    : layout(numbers, count);
  if (lines.length === 1) ctx.fillText(lines[0], right - 36, 987, right - 335);
  else {
    ctx.font = '69px "Release Number"';
    ctx.fillText(lines[0], right - 36, 913, right - 335);
    if (anime || lines[1].startsWith("ещё")) {
      ctx.font = '42px "Release Text"';
      ctx.fillStyle = "#fff";
    }
    ctx.fillText(lines[1], right - 36, 987, right - 335);
  }
  return canvas.toBuffer("image/jpeg", { quality: 0.93 });
}
module.exports = { releaseCover, layout };
