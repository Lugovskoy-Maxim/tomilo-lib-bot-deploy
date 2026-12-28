const art = require('./digest-art');
const { drawWordmark } = require('./card-wordmark');
const { mediaCandidates } = require('./card-media');
const { createCanvas, loadImage } = require('canvas');
const MonthlyLeadersCard = require('./monthly-leaders-card');
const { METRICS, storyCopy, resultLabel, plural } = require('./community-chronicle');

/** Daily editorial layouts inherit the weekly digest's font, avatars and frame treatment. */
class CommunityCard extends MonthlyLeadersCard {
  constructor(options = {}) { super({ width: 1200, ...options }); }

  text(ctx, value, x, y, size = 32, color = '#f6f7fb', weight = 700, maxWidth = 1040) {
    ctx.font = `${weight} ${size}px "${this.options.fontFamily}"`;
    ctx.fillStyle = color;
    ctx.fillText(this.ellipsize(ctx, String(value), maxWidth), x, y);
  }

  async artwork(...sources) {
    for (const url of new Set(sources.flatMap(mediaCandidates))) {
      const image = await this.loadAvatar(url);
      if (image) return image;
    }
    return null;
  }

  async visual(user) {
    const sources = u => [u.equippedDecorations?.avatar, u.avatarDecoration, u.avatar, u.avatar_url];
    let [avatar, frame] = await Promise.all([
      this.artwork(...sources(user)),
      this.artwork(user.equippedDecorations?.frame, user.avatarFrame),
    ]);
    const id = user._id || user.id;
    if (!avatar && /^[a-f0-9]{24}$/i.test(id)) {
      try {
        const base = this.options.apiUrl || process.env.API_URL || 'https://tomilo-lib.ru/api';
        const res = await (this.options.fetcher || fetch)(base.replace(/\/$/, '') + '/users/' + id,
          { signal: AbortSignal.timeout(4500) });
        const data = res.ok && (await res.json()).data;
        const profile = data?.user || data;
        if (profile && String(profile._id || profile.id) === String(id) &&
            profile.isProfilePublic !== false && profile.showStats !== false && !profile.isBanned) {
          avatar = await this.artwork(...sources(profile));
          frame ||= await this.artwork(profile.equippedDecorations?.frame, profile.avatarFrame);
        }
      } catch { /* The website's default avatar is bundled for offline use. */ }
    }
    if (!avatar) {
      this.defaultAvatar ||= loadImage(require('node:path').join(__dirname, 'assets', 'ring_logo.png'));
      return { avatar: await this.defaultAvatar, frame, isDefault: true };
    }
    return { avatar, frame };
  }

  async generate(story) {
    const width = 1200, height = story.kind === 'podium' ? 1440 : 1350;
    const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
    const accent = story.accent || '#ad9aff';
    ctx.fillStyle = '#0c0e18'; ctx.fillRect(0, 0, width, height);
    this.drawHalftone(ctx, width, height);
    if (story.kind !== 'podium') {
      this.text(ctx, story.title, 68, 145, 84, '#f6f7fb', 800, 1060);
      this.text(ctx, story.subtitle || (story.period?.startsWith('Пример оформления') ? story.period : storyCopy(story).subtitle), 74, 214, 37, '#bbc0d2', 500);
    }
    const visuals = [];
    for (const u of story.users) visuals.push(await this.visual(u));
    if (story.kind === 'moves') this.drawMoves(ctx, story, visuals);
    else if (story.kind === 'totals') await art.totals(this, ctx, story);
    else if (story.kind === 'gains') await art.gains(this, ctx, story);
    else if (story.kind === 'cup') await this.drawCup(ctx, story);
    else if (story.kind === 'vote') await this.drawVote(ctx, story);
    else if (story.kind === 'podium') await art.podium(this, ctx, story, visuals);
    else if (story.kind === 'summary') this.drawSummary(ctx, story, visuals);
    else this.drawPerson(ctx, story, visuals[0]);

    ctx.strokeStyle = '#303547';
    ctx.beginPath(); ctx.moveTo(78, height - 135); ctx.lineTo(1122, height - 135); ctx.stroke();
    await drawWordmark(ctx, 'lib', 78, height - 111, 42);
    this.text(ctx, 'ХРОНИКА СООБЩЕСТВА', 78, height - 42, 19, '#a7aec5', 600, 500);
    ctx.textAlign = 'right';
    this.text(ctx, story.date.split('-').reverse().join('.'), 1122, height - 80, 28, '#bbc0d2', 500, 400);
    ctx.textAlign = 'left';
    return canvas.toBuffer('image/png');
  }

  panel(ctx, x, y, width, height, color, radius = 24) {
    ctx.fillStyle = color; this.roundRect(ctx, x, y, width, height, radius); ctx.fill();
  }

  drawPerson(ctx, story, visual) {
    const user = story.users[0], accent = story.accent;
    if (story.kind === 'quote') {
      this.panel(ctx, 70, 310, 1060, 680, '#f1ebdf');
      this.text(ctx, '«', 106, 448, 170, '#34303d', 800);
      ctx.font = `600 51px "${this.options.fontFamily}"`;
      const words = String(story.quote).split(' '), lines = []; let line = '';
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (ctx.measureText(next).width > 920 && line) { lines.push(line); line = word; }
        else line = next;
      }
      if (line) lines.push(line);
      lines.slice(0, 6).forEach((value, i) => this.text(ctx, i === 5 && lines.length > 6 ? `${value}…` : value, 110, 495 + i * 67, 51, '#26222e', 600, 970));
      this.drawAvatar(ctx, visual?.avatar, visual?.frame, user.username, 80, 1030, 132, accent);
      this.text(ctx, user.username, 250, 1090, 49, '#f6f7fb', 800, 850);
      this.text(ctx, 'Из обсуждений сообщества', 252, 1140, 27, '#bbc0d2', 500);
      return;
    }
    ctx.save();
    this.roundRect(ctx, 64, 272, 1072, 902, 52);
    ctx.clip();
    ctx.fillStyle = '#202439';
    ctx.fillRect(64, 272, 1072, 902);
    if (visual?.avatar && !visual.isDefault) {
      const img = visual.avatar, side = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width-side)/2, (img.height-side)/2, side, side, 64, 160, 1072, 1072);
    }
    const shade = ctx.createLinearGradient(64, 650, 1136, 300);
    shade.addColorStop(0, '#111525');
    shade.addColorStop(0.65, 'rgba(17,21,37,.88)');
    shade.addColorStop(1, 'rgba(17,21,37,.46)');
    ctx.fillStyle = shade;
    ctx.fillRect(64, 272, 1072, 902);
    ctx.restore();
    this.drawAvatar(ctx, visual?.avatar, visual?.frame, user.username, 114, 342, 282, accent);
    let size = 68;
    do {
      ctx.font = '800 ' + size + 'px "' + this.options.fontFamily + '"';
      if (ctx.measureText(user.username).width <= 636) break;
      size -= 2;
    } while (size > 40);
    this.text(ctx, user.username, 448, 480, size, this.isPremium(user) ? '#f2d793' : '#fff', 800, 636);
    this.text(ctx, story.metric, 450, 546, 38, '#d9dbea', 500, 620);
    this.panel(ctx, 116, 685, 968, 3, '#ffffff33', 1);
    if (story.kind === 'rise') {
      this.text(ctx, `+${Number(story.value).toLocaleString('ru-RU')}`, 68, 970, 245, accent, 800, 620);
      this.text(ctx, 'ПОЗИЦИЙ ВВЕРХ', 80, 1040, 34, '#f6f7fb', 700, 600);
      ctx.strokeStyle = accent; ctx.lineWidth = 27; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(770, 1030); ctx.lineTo(1070, 790); ctx.lineTo(915, 790);
      ctx.moveTo(1070, 790); ctx.lineTo(1070, 945); ctx.stroke();
      this.text(ctx, `№${story.fromRank} → №${story.toRank}`, 80, 1140, 64, '#f6f7fb', 800);
    } else {
      const number = Number(story.value).toLocaleString('ru-RU');
      const unit = resultLabel(story.value, story.category).slice(number.length + 1);
      const ranked = ['voice', 'spotlight'].includes(story.kind) && user.rank;
      const limit = ranked ? 620 : 950;
      let digits = 212;
      while (digits > 40) {
        ctx.font = '800 ' + digits + 'px "' + this.options.fontFamily + '"';
        if (ctx.measureText(number).width <= limit) break;
        digits -= 4;
      }
      this.text(ctx, number, 108, 947, digits, accent, 800, limit);
      this.text(ctx, unit, 120, 1040, 60, '#fff', 600, 930);
      if (ranked) {
        ctx.textAlign = 'right';
        this.text(ctx, '№' + user.rank, 1072, 937, 102, '#fff', 800, 316);
        this.text(ctx, 'в рейтинге', 1072, 1002, 39, '#bbc0d2', 500, 320);
        ctx.textAlign = 'left';
      }
    }
  }

  async drawVote(ctx, story) {
    const types = { card: 'Карточка', avatar: 'Аватар', frame: 'Рамка', background: 'Фон', badge: 'Значок' };
    const previews = [];
    for (const item of story.items) {
      const image = await this.artwork(item.imageUrl);
      if (image) previews.push({ item, image });
      else console.warn(`Chronicle suggestion preview unavailable: ${item.name}`);
    }
    if (!previews.length) throw new Error('No available suggestion previews');
    // A voting showcase must contain real artwork, never empty image placeholders.
    story.items = previews.map(p => p.item);
    const count = story.items.length, gap = 26, tileWidth = (1044 - gap * (count - 1)) / count;
    for (let i = 0; i < count; i++) {
      const item = story.items[i], x = 78 + i * (tileWidth + gap), y = 320 + (i % 2) * 35, h = 525;
      ctx.save();
      ctx.translate(x + tileWidth / 2, y + h / 2);
      ctx.rotate(count > 1 ? (i % 2 ? 0.025 : -0.025) : 0);
      ctx.translate(-x - tileWidth / 2, -y - h / 2);
      ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 25; ctx.shadowOffsetY = 16;
      ctx.fillStyle = '#283341'; this.roundRect(ctx, x, y, tileWidth, h, 20); ctx.fill();
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      const img = previews[i].image;
      if (img) {
        const scale = Math.min((tileWidth - 32) / img.width, (h - 32) / img.height);
        ctx.drawImage(img, x + (tileWidth - img.width * scale) / 2, y + (h - img.height * scale) / 2, img.width * scale, img.height * scale);
      }
      ctx.restore();
      this.text(ctx, types[item.type] || 'Декорация', x, 895, 24, story.accent, 600, tileWidth);
      this.text(ctx, item.name, x, 940, 32, '#f6f7fb', 800, tileWidth);
      this.text(ctx, `${Number(item.votesCount || 0).toLocaleString('ru-RU')} ${plural(item.votesCount, ['голос', 'голоса', 'голосов'])}`, x, 986, 28, '#bbc0d2', 500, tileWidth);
    }
    this.text(ctx, 'Что хотите увидеть в магазине?', 78, 1090, 44, '#f6f7fb', 800);
    this.text(ctx, 'Проголосуйте по кнопке под постом', 80, 1145, 30, '#bbc0d2', 500);
  }

  drawMoves(ctx, story, visuals) {
    const key = METRICS[story.category].key;
    story.users.forEach((u,i) => {
      const y = 282 + i * 307;
      const gain = story.moving ? u.rankChange.week : 0;
      const color = ['#76e0c3','#98bfff','#c8aeff'][i];
      this.panel(ctx, 68, y, 1064, 278, '#1b2031', 36);
      this.drawAvatar(ctx, visuals[i].avatar, visuals[i].frame, u.username, 106, y+49, 180, color);
      this.text(ctx, u.username, 334, y+92, 54, '#ffffff', 800, 540);
      this.text(ctx, resultLabel(u[key],story.category), 335, y+156, 37, '#d3daeb', 500, 530);
      this.text(ctx, gain ? '№' + (u.rank + gain) + ' → №' + u.rank : 'Место в рейтинге', 335, y+223, 39, color, 700, 500);
      ctx.textAlign = 'right';
      this.text(ctx, (gain ? '+' : '№') + (gain || u.rank), 1087, y+169, 79, color, 800, 224);
      ctx.textAlign = 'left';
    });
  }

  async drawCup(ctx, { houses }) {
    const sharp = require('sharp');
    const asset = file => require('node:path').join(__dirname, 'assets', file);
    const crests = await loadImage(await sharp(asset('house-crests.webp')).png().toBuffer());
    const key = 'score';
    for (const [i,h] of houses.entries()) {
      const y = 266 + i * 233;
      const rank = houses.findIndex(row => row.score === h.score) + 1;
      const hall = await sharp(asset('background-' + h.id + '.webp'))
        .resize(1080, 213, {fit:'cover', position:'centre'}).png().toBuffer();
      ctx.save();
      this.roundRect(ctx, 60, y, 1080, 213, 30);
      ctx.clip();
      ctx.drawImage(await loadImage(hall), 60, y);
      const shade = ctx.createLinearGradient(60,0,1140,0);
      shade.addColorStop(0,'rgba(8,10,18,.20)');
      shade.addColorStop(.26,'rgba(8,10,18,.63)');
      shade.addColorStop(.68,'rgba(8,10,18,.52)');
      shade.addColorStop(1,'rgba(8,10,18,.84)');
      ctx.fillStyle = shade;
      ctx.fillRect(60,y,1080,213);
      ctx.shadowColor = '#04050c';
      ctx.shadowBlur = 12;
      ctx.drawImage(crests, (h.id % 2)*180, Math.floor(h.id/2)*180, 180,180, 80,y+12,188,188);
      this.text(ctx, '№' + rank, 283, y+86, 43, h.color, 800, 105);
      this.text(ctx, h.name, 387, y+86, 54, '#fff', 800, 444);
      ctx.textAlign = 'right';
      this.text(ctx, h.score.toLocaleString('ru-RU'), 1095,y+86,64,h.color,800,255);
      ctx.textAlign = 'left';
      if (h.leader) {
        this.text(ctx, h.leader.name, 286, y+149, 38, '#fff', 600, 570);
        ctx.textAlign = 'right';
        this.text(ctx, '+' + h.leader.points.toLocaleString('ru-RU'),1095,y+149,38,'#fff',600,230);
      }
      ctx.restore();
      this.panel(ctx, 286, y+174, 807, 9, '#ffffff40', 4);
      if (h.score) this.panel(ctx, 286, y+174, Math.max(9,807 * h.score / houses[0].score),9,h.color,4);
    }
  }

  drawSummary(ctx, story, visuals) {
    const colors = ['#ad9aff', '#86c2d4', '#e9ce98'];
    story.stats.forEach((stat, i) => {
      const y = 300 + i * 235;
      this.panel(ctx, 70, y, 1060, 210, colors[i]);
      this.text(ctx, Number(stat.value).toLocaleString('ru-RU'), 102, y + 143, 126, '#171525', 800, 610);
      this.text(ctx, stat.label, 750, y + 103, 32, '#171525', 700, 345);
    });
    story.users.forEach((u, i) => {
      const x = 80 + i * 360;
      this.drawAvatar(ctx, visuals[i]?.avatar, visuals[i]?.frame, u.username, x, 1040, 95, colors[i]);
      this.text(ctx, u.username, x + 115, 1097, 26, '#f6f7fb', 700, 225);
    });
    this.text(ctx, storyCopy(story).footer, 80, 1175, 27, '#bbc0d2', 500);
  }

}

module.exports = CommunityCard;
