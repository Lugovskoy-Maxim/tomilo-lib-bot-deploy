const { downloadCover } = require('./cover-source');
const sharp = require('sharp');
const { createCanvas, loadImage, registerFont } = require('canvas');
const fs = require('fs');
const path = require('path');

const opentype = require('opentype.js');
const posterFont = weight => opentype.loadSync(path.join(__dirname, 'fonts', `Exo2-${weight}.ttf`));
const displayFace = posterFont(900);
const titleFace = posterFont(700);

function drawPosterType(ctx, face, text, x, y, size, maxWidth, stroke = false) {
  const shape = face.getPath(text, 0, 0, size);
  shape.fill = stroke ? null : ctx.fillStyle;
  shape.stroke = stroke ? ctx.strokeStyle : null;
  shape.strokeWidth = ctx.lineWidth;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(Math.min(1, maxWidth / (face.getAdvanceWidth(text, size) || 1)), 1);
  shape.draw(ctx);
  ctx.restore();
}

/**
 * Генератор изображений для обложек тайтлов с информацией о сайте
 */
class ImageGenerator {
  constructor(options = {}) {
    this.options = {
      width: 1200,
      height: 630,
      backgroundColor: '#111827',
      primaryColor: '#60a5fa',
      secondaryColor: '#f8fafc',
      accentColor: '#a78bfa',
      fontFamily: 'Exo 2',
      logoPath: options.logoPath,
      logoUrl: options.logoUrl || 'https://tomilo-lib.ru/favicons/favicon-512x512.png',
      siteName: options.siteName || 'Tomilo Lib',
      siteUrl: options.siteUrl || 'https://tomilo-lib.ru',
      ...options
    };

    // Попробуем зарегистрировать шрифты, если они есть
    this.registerAvailableFonts();

  }

  /**
   * Регистрирует доступные шрифты
   */
  registerAvailableFonts() {
    const fontPaths = [
      path.join(__dirname, 'fonts', 'Exo2[wght].ttf'),
    ];

    fontPaths.forEach(fontPath => {
      if (fs.existsSync(fontPath)) {
        try {
          registerFont(fontPath, { family: 'Exo 2' });
          this.options.fontFamily = 'Exo 2';
        } catch (err) {
          console.warn(`Не удалось зарегистрировать шрифт ${fontPath}:`, err.message);
        }
      }
    });
  }

  /**
   * Создает изображение обложки для тайтла
   * @param {Object} titleInfo - Информация о тайтле
   * @param {string} titleInfo.name - Название тайтла
   * @param {string} titleInfo.coverImage - URL или путь к обложке
   * @param {string} titleInfo.type - Тип (манга, манхва и т.д.)
   * @param {number} titleInfo.releaseYear - Год выпуска
   * @param {string} titleInfo.status - Статус (онгоинг, завершён)
   * @param {string[]} titleInfo.genres - Жанры
   * @param {number} titleInfo.rating - Рейтинг
   * @param {number} titleInfo.viewsCount - Количество просмотров
   * @param {number} titleInfo.totalChapters - Всего глав
   * @returns {Promise<Buffer>} Буфер изображения
   */
  async generateTitleCover(titleInfo) {
    if (titleInfo.event && titleInfo.coverImage) {
      const cover = await this.loadSourceImage(titleInfo.coverImage);
      return require('./chapter-poster').chapterPoster(titleInfo, cover, {
        bold:displayFace, normal:titleFace, draw:drawPosterType, theme:this.options.cardTheme,
      });
    }
    const { width, height, fontFamily } = this.options;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.scale(width / 1200, height / 630);
    const dark = this.options.cardTheme === 'dark';
    const paper = dark ? '#141924' : '#fff3de';
    const ink = dark ? '#fff7e6' : '#251b22';
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, 1200, 630);

    const adult = parseInt(titleInfo.ageLimit, 10) >= 18;
    const brand = adult ? 'nsfw' : 'lib';
    const logoFile = path.join(__dirname, 'assets', `tomilo-${brand}-wordmark.svg`);
    let logoSvg = fs.readFileSync(logoFile, 'utf8');
    if (dark) {
      logoSvg = logoSvg.replaceAll('#332F28', '#FFF6DE').replace('<svg ', '<svg color="#FFF6DE" ');
      if (adult) logoSvg = logoSvg.replace('<path d=', '<path fill="currentColor" d=');
    }
    const logo = await loadImage(await sharp(Buffer.from(logoSvg)).resize({ height: 40 }).png().toBuffer());
    const cover = titleInfo.coverImage ? await this.loadSourceImage(titleInfo.coverImage) : null;
    const accent = dark ? (adult ? '#ff64ac' : '#ff8756') : (adult ? '#b62160' : '#cb4933');
    if (cover) {
      // Extend the artwork behind the angled paper panel without stretching it.
      const scale = Math.max(590 / cover.width, 630 / cover.height);
      const w = cover.width * scale;
      const h = cover.height * scale;
      ctx.drawImage(cover, 610 + (590 - w) / 2, -(h - 630) * 0.18, w, h);
    }
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(765, 0);
    ctx.lineTo(637, 630);
    ctx.lineTo(0, 630);
    ctx.closePath();
    ctx.fillStyle = paper;
    ctx.fill();
    ctx.save();
    ctx.clip();
    // Screen-print dots fade into the paper along the diagonal trim.
    ctx.fillStyle = accent;
    ctx.globalAlpha = dark ? 0.48 : 0.36;
    for (let y = 0; y < 630; y += 12) {
      const edge = 765 - y * 128 / 630;
      for (let column = 0; column < 10; column++) {
        ctx.beginPath();
        ctx.arc(edge - column * 11, y + (column % 2) * 5, (10 - column) * 0.36, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(765, 0);
    ctx.lineTo(637, 630);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 9;
    ctx.stroke();
    // Ruler marks sit on the paper margin, outside the title and chapter area.
    ctx.save();
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.32;
    for (let tick = 0; tick <= 16; tick++) {
      ctx.fillRect(15, 126 + tick * 20, tick % 4 === 0 ? 17 : 7, 2);
    }
    ctx.restore();

    // Two trim marks frame the illustration like a printed cover proof.
    ctx.save();
    ctx.strokeStyle = '#fff6de';
    ctx.lineWidth = 3;
    ctx.shadowColor = '#201a21';
    ctx.shadowBlur = 3;
    for (const [y, direction] of [[22, 1], [608, -1]]) {
      ctx.beginPath();
      ctx.moveTo(1144, y);
      ctx.lineTo(1178, y);
      ctx.lineTo(1178, y + direction * 34);
      ctx.stroke();
    }
    ctx.restore();
    for (const [index, color] of [ink, '#D96B64', accent].entries()) {
      ctx.fillStyle = color;
      ctx.fillRect(503 + index * 23, 582, 18, 8);
    }

    ctx.drawImage(logo, 54, 44);
    const number = titleInfo.chapterNumber ?? titleInfo.latestChapter ?? titleInfo.chapter;
    const chapter = titleInfo.chapterLabel || (number != null ? `Глава ${number}` : 'Новые главы');
    const labelParts = /^(Глава|Главы)\s+(.+)$/iu.exec(chapter);
    const numeral = labelParts ? labelParts[2] : chapter;
    const label = labelParts ? labelParts[1].toUpperCase() : '';
    ctx.save();
    ctx.translate(58, 252);
    ctx.transform(1, 0, -0.13, 1, 0, 0);
    const numeralPath = new opentype.Path();
    const punctuation = new opentype.Path();
    let advance = 0;
    for (const token of numeral.match(/\.\d+|,\s*|[–—-]|[^.,–—-]+|\./gu) || []) {
      if (/^[–—-]$/u.test(token)) {
        // Align the centre of the rule with half the height of a full-size digit.
        punctuation.moveTo(advance + 13, -56);
        punctuation.lineTo(advance + 53, -56);
        punctuation.lineTo(advance + 53, -47);
        punctuation.lineTo(advance + 13, -47);
        punctuation.close();
        advance += 66;
      } else if (token.startsWith(',')) {
        punctuation.extend(displayFace.getPath(',', advance + 5, 0, 100));
        advance += displayFace.getAdvanceWidth(',', 100) + 24;
      } else {
        for (const part of token.split(/(?<=^\.)(?=\d)/u)) {
          const size = token.startsWith('.') && part !== '.' ? 88 : 156;
          numeralPath.extend(displayFace.getPath(part, advance, 0, size));
          advance += displayFace.getAdvanceWidth(part, size);
        }
      }
    }
    const numberWidth = Math.min(484, advance);
    ctx.scale(numberWidth / (advance || 1), 1);
    ctx.lineJoin = 'round';
    numeralPath.fill = null;
    numeralPath.stroke = accent;
    numeralPath.strokeWidth = 4;
    ctx.save();
    ctx.translate(4, 4);
    numeralPath.draw(ctx);
    ctx.restore();
    numeralPath.stroke = ink;
    numeralPath.strokeWidth = 3;
    numeralPath.draw(ctx);
    numeralPath.stroke = null;
    numeralPath.fill = ink;
    ctx.globalAlpha = 0.2;
    numeralPath.draw(ctx);
    ctx.globalAlpha = 1;
    punctuation.fill = accent;
    punctuation.draw(ctx);
    ctx.restore();
    // A compact solid label and stepped rules finish the number line.
    const tagX = 82 + numberWidth;
    if (label) {
      const tagWidth = Math.ceil(displayFace.getAdvanceWidth(label, 24)) + 22;
      ctx.fillStyle = ink;
      ctx.fillRect(tagX, 215, tagWidth, 37);
      ctx.fillStyle = paper;
      drawPosterType(ctx, displayFace, label, tagX + 11, 242, 24, tagWidth);
    }
    ctx.fillStyle = accent;
    for (let i = 0; i < 3; i++) ctx.fillRect(56 + i * 10, 271, 6, 8);
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.35;
    ctx.fillRect(93, 274, 508, 2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink;
    this.drawWrappedText(ctx, titleInfo.name || 'Без названия', 54, 350, 582, 57, 4, titleFace, 53);
    const details = [
      titleInfo.type && this.translateType(titleInfo.type),
      titleInfo.releaseYear,
      adult && '18+',
    ].filter(Boolean).join(' · ');
    ctx.fillStyle = dark ? '#c3c4cc' : '#625a53';
    drawPosterType(ctx, titleFace, details, 56, 593, 25, 540);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    for (const [x, y] of [[27, 24], [614, 599]]) {
      ctx.beginPath();
      ctx.moveTo(x - 7, y);
      ctx.lineTo(x + 7, y);
      ctx.moveTo(x, y - 7);
      ctx.lineTo(x, y + 7);
      ctx.stroke();
    }

    return canvas.toBuffer('image/jpeg', { quality: 0.9 });
  }

  drawTextShadow(ctx, text, x, y, color, blur) {
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetY = 2;
    ctx.fillText(text, x, y);
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

  drawRoundedRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  async loadSourceImage(source) {
    if (Buffer.isBuffer(source)) return this.decodeImage(source);
    if (typeof source === 'string' && /^https?:\/\//i.test(source)) {
      return this.decodeImage(await downloadCover(source, 10_000));
    }
    return loadImage(source);
  }

  async decodeImage(buffer) {
    // Cairo does not support WebP/AVIF; normalize downloaded bytes before drawing.
    const png = await sharp(buffer, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    return loadImage(png);
  }

  async loadLogo() {
    if (this.logo) return this.logo;
    try {
      if (this.options.logoPath && fs.existsSync(this.options.logoPath)) {
        this.logo = await loadImage(this.options.logoPath);
      } else {
        this.logo = await this.loadSourceImage(this.options.logoUrl);
      }
      return this.logo;
    } catch (error) {
      console.warn('Не удалось загрузить логотип:', error.message);
      return null;
    }
  }

  drawCoverCrop(ctx, image, x, y, width, height) {
    const sourceRatio = image.width / image.height;
    const targetRatio = width / height;
    let sx = 0; let sy = 0; let sw = image.width; let sh = image.height;
    if (sourceRatio > targetRatio) {
      sw = image.height * targetRatio;
      sx = (image.width - sw) / 2;
    } else {
      sh = image.width / targetRatio;
      sy = (image.height - sh) / 2;
    }
    ctx.drawImage(image, sx, sy, sw, sh, x, y, width, height);
  }

  /** Рисует обложку справа с настоящим альфа-переходом в фон, без жёсткого края. */
  drawFadedCover(ctx, image, x, y, width, height) {
    const layer = createCanvas(width, height);
    const layerCtx = layer.getContext('2d');
    this.drawCoverCrop(layerCtx, image, 0, 0, width, height);

    const mask = layerCtx.createLinearGradient(0, 0, width, 0);
    mask.addColorStop(0, 'rgba(255, 255, 255, 0)');
    // Узкий мягкий переход: не перекрываем заметную часть самой обложки.
    mask.addColorStop(0.28, 'rgba(255, 255, 255, 0.08)');
    mask.addColorStop(0.50, 'rgba(255, 255, 255, 1)');
    mask.addColorStop(1, 'rgba(255, 255, 255, 1)');
    layerCtx.globalCompositeOperation = 'destination-in';
    layerCtx.fillStyle = mask;
    layerCtx.fillRect(0, 0, width, height);
    ctx.drawImage(layer, x, y);
  }

  drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, maxLines, face, size) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if ((face ? face.getAdvanceWidth(next, size) : ctx.measureText(next).width) > maxWidth && line) {
        lines.push(line);
        line = word;
        if (lines.length === maxLines) break;
      } else line = next;
    }
    if (line && lines.length < maxLines) lines.push(line);
    if (words.join(' ').length > lines.join(' ').length) lines[lines.length - 1] = `${lines[lines.length - 1].replace(/…?$/, '')}…`;
    lines.forEach((lineText, index) => {
      const baseline = y + index * lineHeight;
      if (face) drawPosterType(ctx, face, lineText, x, baseline, size, maxWidth);
      else ctx.fillText(lineText, x, baseline, maxWidth);
    });
    return y + Math.max(0, lines.length - 1) * lineHeight;
  }

  /**
   * Рисует нижнюю часть с информацией о сайте
   */
  async drawSiteFooter(ctx, width, height) {
    const { siteName, siteUrl, logoPath, primaryColor, secondaryColor, fontFamily } = this.options;

    const footerY = height * 0.85;

    // Линия разделителя
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(width * 0.1, footerY);
    ctx.lineTo(width * 0.9, footerY);
    ctx.stroke();

    // Логотип сайта
    let logo = null;
    if (logoPath && fs.existsSync(logoPath)) {
      try {
        logo = await loadImage(logoPath);
      } catch (err) {
        console.warn('Не удалось загрузить логотип:', err.message);
      }
    }

    const logoSize = 40;
    const logoX = width * 0.1;
    const logoY = footerY + 20;

    if (logo) {
      ctx.drawImage(logo, logoX, logoY, logoSize, logoSize);
    } else {
      // Запасной логотип
      ctx.fillStyle = primaryColor;
      ctx.font = `bold ${logoSize}px ${fontFamily}`;
      ctx.fillText('📚', logoX, logoY + logoSize);
    }

    // Название сайта и URL
    ctx.font = `bold 28px ${fontFamily}`;
    ctx.fillStyle = secondaryColor;
    ctx.fillText(siteName, logoX + logoSize + 20, logoY + 25);

    ctx.font = `20px ${fontFamily}`;
    ctx.fillStyle = primaryColor;
    ctx.fillText(siteUrl, logoX + logoSize + 20, logoY + 55);

    // Не имитируем QR-заглушку: даём читателю реальный адрес сайта.
    ctx.textAlign = 'right';
    ctx.font = `600 20px "${fontFamily}"`;
    ctx.fillStyle = secondaryColor;
    ctx.fillText('ОТКРЫТЬ БИБЛИОТЕКУ ↗', width * 0.9, logoY + 32);
    ctx.textAlign = 'left';
  }

  /**
   * Создает промо-изображение для сайта
   * @param {Object} stats - Статистика сайта
   * @returns {Promise<Buffer>} Буфер изображения
   */
  async generateSitePromo(stats = {}) {
    const { width, height, backgroundColor, primaryColor, secondaryColor, accentColor, fontFamily } = this.options;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    // Контрастная рекламная композиция: одна ценность, три свойства,
    // призыв к действию. Не подставляем выдуманную статистику.
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#080b16');
    gradient.addColorStop(0.58, '#171538');
    gradient.addColorStop(1, '#26164b');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(940, 130, 10, 940, 130, 500);
    glow.addColorStop(0, 'rgba(124, 92, 255, 0.35)');
    glow.addColorStop(1, 'rgba(124, 92, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    ctx.textAlign = 'left';
    ctx.font = `600 24px "${fontFamily}"`;
    ctx.fillStyle = '#b8aaff';
    ctx.fillText('TOMILO LIB  ·  ЧИТАЙТЕ ОНЛАЙН', 76, 82);
    ctx.font = `800 67px "${fontFamily}"`;
    ctx.fillStyle = secondaryColor;
    ctx.fillText('Найдите свою', 72, 190);
    ctx.fillText('следующую историю', 72, 268);
    ctx.font = `500 27px "${fontFamily}"`;
    ctx.fillStyle = 'rgba(248,250,252,0.76)';
    ctx.fillText('Манга, манхва и маньхуа — в одной библиотеке', 78, 328);

    const features = ['Новые главы', 'Удобная читалка', 'Закладки и прогресс'];
    ctx.font = `600 21px "${fontFamily}"`;
    features.forEach((label, index) => {
      const x = 78 + index * 300;
      this.drawRoundedRect(ctx, x, 374, 270, 54, 18);
      ctx.fillStyle = 'rgba(255,255,255,0.09)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(label, x + 18, 408);
    });

    const suppliedStats = [
      ['Тайтлов', stats.titlesCount],
      ['Глав', stats.chaptersCount],
      ['Читателей', stats.usersCount],
    ].filter(([, value]) => value != null && value !== '');
    if (suppliedStats.length) {
      ctx.font = `700 23px "${fontFamily}"`;
      suppliedStats.forEach(([label, value], index) => {
        const x = 82 + index * 230;
        ctx.fillStyle = '#d9d1ff';
        ctx.fillText(String(value), x, 488);
        ctx.font = `500 16px "${fontFamily}"`;
        ctx.fillStyle = 'rgba(248,250,252,0.62)';
        ctx.fillText(label, x, 514);
        ctx.font = `700 23px "${fontFamily}"`;
      });
    }

    this.drawRoundedRect(ctx, 78, 542, 328, 62, 20);
    ctx.fillStyle = accentColor;
    ctx.fill();
    ctx.font = `700 24px "${fontFamily}"`;
    ctx.fillStyle = '#090b14';
    ctx.fillText('ОТКРЫТЬ БИБЛИОТЕКУ  ↗', 101, 581);
    ctx.font = `500 21px "${fontFamily}"`;
    ctx.fillStyle = 'rgba(248,250,252,0.66)';
    ctx.fillText(this.options.siteUrl.replace(/^https?:\/\//, ''), 810, 585);

    return canvas.toBuffer('image/jpeg', { quality: 0.9 });
  }

  /**
   * Вспомогательные методы
   */

  wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    const words = text.split(' ');
    let line = '';
    let lineY = y;

    for (let i = 0; i < words.length; i++) {
      const testLine = line + words[i] + ' ';
      const metrics = ctx.measureText(testLine);
      const testWidth = metrics.width;

      if (testWidth > maxWidth && i > 0) {
        ctx.fillText(line, x, lineY);
        line = words[i] + ' ';
        lineY += lineHeight;
      } else {
        line = testLine;
      }
    }
    ctx.fillText(line, x, lineY);
  }

  roundRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  translateType(type) {
    const types = {
      'manhwa': 'Манхва',
      'manga': 'Манга',
      'manhua': 'Маньхуа',
      'webtoon': 'Вебтун',
      'webcomic': 'Вебкомикс'
    };
    return types[type.toLowerCase()] || type;
  }

  translateStatus(status) {
    const statuses = {
      'ongoing': 'Онгоинг',
      'completed': 'Завершён',
      'pause': 'Пауза',
      'cancelled': 'Отменён'
    };
    return statuses[status.toLowerCase()] || status;
  }

  getStatusColor(status) {
    const colors = {
      'ongoing': '#00adb5',
      'completed': '#4CAF50',
      'pause': '#FF9800',
      'cancelled': '#F44336'
    };
    return colors[status.toLowerCase()] || '#eeeeee';
  }

  formatNumber(num) {
    if (num >= 1000000) {
      return (num / 1000000).toFixed(1) + 'M';
    }
    if (num >= 1000) {
      return (num / 1000).toFixed(1) + 'K';
    }
    return num.toString();
  }
}

module.exports = ImageGenerator;
