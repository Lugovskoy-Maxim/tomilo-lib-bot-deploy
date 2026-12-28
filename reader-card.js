const { createCanvas, registerFont } = require("canvas");
registerFont(require.resolve("./fonts/Exo2-700.ttf"), {
  family: "Tomilo Reader",
});
// Short names fit Telegram's 16-character member tag limit.
const ranks = [
  "Ученик",
  "Воин",
  "Мастер",
  "Великий мастер",
  "Лорд",
  "Король",
  "Предок",
  "Повелитель",
  "Почётный воин",
  "Боевой император",
  "Бож. ученик",
  "Бож. воин",
  "Бож. мастер",
  "Бож. король",
  "Полубог",
  "Низший бог",
  "Бог",
  "Великий бог",
  "Верховный бог",
  "Предок богов",
];
function rank(level) {
  return ranks[
    Math.min(19, Math.max(0, Math.floor((Number(level) || 0) / 10)))
  ];
}
function badge(points) {
  return points >= 30
    ? "Легенда викторин"
    : points >= 10
      ? "Знаток"
      : points >= 1
        ? "Следопыт"
        : "Новичок";
}
function card(info, points = 0) {
  const canvas = createCanvas(960, 410),
    ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, 960, 410);
  bg.addColorStop(0, "#151826");
  bg.addColorStop(1, "#48223b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 960, 410);
  function label(text, x, y, size, color = "#fff", width = 850) {
    ctx.fillStyle = color;
    ctx.font = size + 'px "Tomilo Reader"';
    ctx.fillText(String(text), x, y, width);
  }
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.arc(783, 165, 102 + 18 * i, 0, Math.PI * 2);
    ctx.strokeStyle = i ? "#ffffff10" : "#ff817c";
    ctx.lineWidth = i ? 2 : 6;
    ctx.stroke();
  }
  label("TOMILO LIB   /   ЧИТАТЕЛЬ", 54, 66, 26, "#ff9992");
  label(info.username, 54, 164, 64, "#fff", 546);
  label(rank(info.level), 54, 220, 36, "#ffcec0");
  ctx.textAlign = "center";
  label(info.level, 783, 177, 70);
  label("УРОВЕНЬ", 783, 212, 19, "#ffcec0");
  ctx.textAlign = "left";
  ctx.fillStyle = "#ffffff18";
  ctx.fillRect(54, 300, 852, 2);
  label("Викторины   •   " + badge(points), 54, 364, 31);
  ctx.textAlign = "right";
  label(points + " ★", 906, 364, 32, "#ffd991");
  return canvas.toBuffer();
}
module.exports = { card, rank, badge };
