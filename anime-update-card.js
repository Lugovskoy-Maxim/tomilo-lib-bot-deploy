const { drawWordmark } = require('./card-wordmark');
const { createCanvas, loadImage, registerFont } = require('canvas');
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const WIDTH = 1200;
const HEIGHT = 630;
const FONT_PATH = path.join(__dirname, 'fonts', 'Exo2-700.ttf');

if (fs.existsSync(FONT_PATH)) {
  try { registerFont(FONT_PATH, { family: 'Exo 2', weight: '700' }); } catch {}
}

function wrapText(ctx, value, maxWidth) {
  const words = String(value || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}

function drawGlow(ctx, x, y, radius, color) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, color);
  glow.addColorStop(1, 'rgba(16, 18, 39, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

function drawSpark(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-size, 0); ctx.lineTo(size, 0);
  ctx.moveTo(0, -size); ctx.lineTo(0, size);
  ctx.stroke();
  ctx.restore();
}

async function generateAnimeUpdateCard({ poster, title, episodeNumber, episodeName, sourceLabel }) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');

  const background = ctx.createLinearGradient(380, 0, WIDTH, HEIGHT);
  background.addColorStop(0, '#172548');
  background.addColorStop(0.48, '#191932');
  background.addColorStop(1, '#30204a');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawGlow(ctx, 860, 95, 470, 'rgba(32, 205, 230, .30)');
  drawGlow(ctx, 1070, 590, 420, 'rgba(255, 73, 145, .32)');

  // The poster remains in full color and carries the artwork for the card.
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(14, 14, 420, HEIGHT - 28, 30);
  ctx.clip();
  let image;
  if (poster) {
    try {
      const bytes = await sharp(poster).rotate().resize(840, 1204, {
        fit: 'inside', withoutEnlargement: true,
      }).png().toBuffer();
      image = await loadImage(bytes);
    } catch { /* Missing or damaged artwork uses the illustrated fallback. */ }
  }
  if (image) {
    ctx.fillStyle = '#171d36';
    ctx.fillRect(14, 14, 420, HEIGHT - 28);
    const scale = Math.max(420 / image.width, (HEIGHT - 28) / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    ctx.drawImage(image, 14 + (420 - width) / 2, 14 + (HEIGHT - 28 - height) / 2, width, height);
  } else {
    const fallback = ctx.createLinearGradient(0, 0, 420, HEIGHT);
    fallback.addColorStop(0, '#32c5d7');
    fallback.addColorStop(1, '#7849df');
    ctx.fillStyle = fallback;
    ctx.fillRect(14, 14, 420, HEIGHT - 28);
    drawSpark(ctx, 220, 250, 46, 'rgba(255,255,255,.88)');
    drawSpark(ctx, 326, 358, 22, 'rgba(255,255,255,.72)');
  }
  const posterShade = ctx.createLinearGradient(275, 0, 440, 0);
  posterShade.addColorStop(0, 'rgba(12,18,42,0)');
  posterShade.addColorStop(1, 'rgba(12,18,42,.32)');
  ctx.fillStyle = posterShade;
  ctx.fillRect(14, 14, 420, HEIGHT - 28);
  ctx.restore();

  const x = 485;
  ctx.textBaseline = 'middle';
  await drawWordmark(ctx, 'ani', x, 54, 44);
  ctx.fillStyle = '#ffffffab';
  ctx.font = '500 29px "Exo 2", sans-serif';
  ctx.fillText('Новая серия', 952, 76, 195);
  ctx.fillStyle = '#ffffff30';
  ctx.fillRect(x, 125, 660, 2);

  let size = 60, lines;
  do {
    ctx.font = '700 ' + size + 'px "Exo 2", sans-serif';
    lines = wrapText(ctx, title || 'Новое аниме', 660);
    if (lines.length <= 3 || size <= 42) break;
    size -= 2;
  } while (true);
  ctx.fillStyle = '#fff';
  lines.slice(0, 3).forEach((line, i) => {
    if (i === 2 && lines.length > 3) line += '…';
    ctx.fillText(line, x, 265 + (i - (Math.min(lines.length, 3)-1)/2) * (size+10), 660);
  });
  ctx.fillStyle = '#9cf0ff';
  ctx.font = '700 58px "Exo 2", sans-serif';
  ctx.fillText('Серия ' + episodeNumber, x, 448, 650);
  ctx.fillStyle = '#fff';
  ctx.font = '500 33px "Exo 2", sans-serif';
  const subtitle = String(episodeName || '').trim();
  const generic = /^(?:episode|серия|эпизод)\s*#?([\d.]+)$/i.exec(subtitle);
  if (!generic || generic[1] !== String(episodeNumber)) {
    ctx.fillText(subtitle.slice(0, 58), x, 518, 660);
  }
  ctx.fillStyle = '#c9c4e7';
  ctx.font = '500 26px "Exo 2", sans-serif';
  ctx.fillText(String(sourceLabel || '').slice(0, 54), x, 578, 660);
  return canvas.toBuffer('image/jpeg', { quality: 0.9 });
}

module.exports = { generateAnimeUpdateCard };
