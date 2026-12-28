const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { loadImage } = require('canvas');

const cache = new Map();

async function drawWordmark(ctx, brand, x, y, height) {
  if (!cache.has(brand)) {
    const source = await fs.readFile(path.join(__dirname, 'assets', 'tomilo-' + brand + '-wordmark.svg'), 'utf8');
    const svg = (brand === 'nsfw' ? source.replace('<svg ', '<svg fill="#F6F7FB" ') : source).replaceAll('#332F28', '#F6F7FB');
    const png = await sharp(Buffer.from(svg), { density: 720 }).png().toBuffer();
    cache.set(brand, await loadImage(png));
  }
  const image = cache.get(brand);
  ctx.drawImage(image, x, y, height * image.width / image.height, height);
}

module.exports = { drawWordmark };
