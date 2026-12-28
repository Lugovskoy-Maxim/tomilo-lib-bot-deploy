// Offline only. Regenerate the JPEGs with the website's public mascot directory.
const path = require("node:path");
const fs = require("node:fs/promises");
const { createCanvas, registerFont, loadImage } = require("canvas");
const sharp = require("sharp");
const { drawWordmark } = require("./card-wordmark");
registerFont(require.resolve("./fonts/Exo2-900.ttf"), {
  family: "Promo Black",
});
registerFont(require.resolve("./fonts/Exo2-700.ttf"), { family: "Promo Bold" });

const designs = [
  {
    id: "android",
    art: "reading.webp",
    title: ["Манга", "в кармане"],
    note: "Приложение для Android",
    ink: "#ff8069",
    sky: "#542140",
    glow: "#ff542e",
  },
  {
    id: "support",
    art: "success.png",
    title: ["Спасибо", "за помощь"],
    note: "Поддержка Tomilo Lib",
    ink: "#ffbb63",
    sky: "#612d28",
    glow: "#fc8421",
  },
  {
    id: "guide",
    art: "locked.webp",
    title: ["Скрытые", "главы"],
    note: "Где найти настройку",
    ink: "#98baff",
    sky: "#302671",
    glow: "#7364ff",
  },
];
async function render(d, dir) {
  const canvas = createCanvas(1080, 620),
    ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(844, 280, 32, 844, 280, 860);
  grad.addColorStop(0, d.glow);
  grad.addColorStop(0.42, d.sky);
  grad.addColorStop(1, "#0e1020");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 620);
  const disc = ctx.createLinearGradient(650, 55, 930, 495);
  disc.addColorStop(0, "#fff4cf");
  disc.addColorStop(0.5, d.ink);
  disc.addColorStop(1, d.glow);
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(847, 308, 252, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(847, 308);
  ctx.rotate(-0.43);
  for (const radius of [278, 302, 332]) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff38";
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, radius * 0.98, 0, Math.PI * 1.35, Math.PI * 3.22);
    ctx.stroke();
  }
  ctx.restore();
  function star(x, y, r, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(r, r);
    ctx.beginPath();
    ctx.moveTo(0, -1);
    for (let i = 0; i < 4; i++) {
      ctx.quadraticCurveTo(0.1, -0.12, 1, 0);
      ctx.rotate(Math.PI / 2);
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  for (let i = 0; i < 78; i++) {
    const x = (i * 167) % 1080,
      y = (i * i * 113) % 620;
    if (x < 540 && y > 95 && y < 560) continue;
    ctx.fillStyle = "#fffbdf88";
    ctx.beginPath();
    ctx.arc(x, y, 1 + (i % 3) * 0.55, 0, 2 * Math.PI);
    ctx.fill();
  }
  const art = await loadImage(
    await sharp(path.join(dir, d.art)).trim({ threshold: 8 }).png().toBuffer(),
  );
  const w = d.id === "support" ? 475 : 551,
    h = (w * art.height) / art.width;
  ctx.shadowColor = "#180d2966";
  ctx.shadowOffsetY = 16;
  ctx.shadowBlur = 22;
  ctx.drawImage(art, 843 - w / 2, d.id === "support" ? 41 : 63, w, h);
  ctx.shadowColor = "transparent";
  const fade = ctx.createLinearGradient(0, 483, 0, 620);
  fade.addColorStop(0, "#100d2400");
  fade.addColorStop(1, "#100d24a0");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 483, 1080, 137);
  star(575, 123, 24, "#fff6df");
  star(613, 83, 10, d.ink);
  star(1010, 457, 25, "#fff6df");
  star(589, 466, 12, d.ink);
  await drawWordmark(ctx, "lib", 61, 64, 33);
  ctx.font = '111px "Promo Black"';
  ctx.fillStyle = "#fff9ed";
  ctx.fillText(d.title[0], 56, 288, 505);
  ctx.fillStyle = d.ink;
  ctx.fillText(d.title[1], 56, 399, 507);
  ctx.font = '36px "Promo Bold"';
  ctx.fillStyle = "#fff5ed";
  ctx.fillText(d.note, 61, 533, 501);
  await fs.writeFile(
    path.join(__dirname, "assets", "promo-" + d.id + ".jpg"),
    canvas.toBuffer("image/jpeg", { quality: 0.94, chromaSubsampling: false }),
  );
}
(async () => {
  for (const d of designs)
    await render(d, process.argv[2] || "../tomilo-lib.ru/client/public/mascot");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
