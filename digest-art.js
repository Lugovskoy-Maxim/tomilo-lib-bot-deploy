const path = require('node:path');
const sharp = require('sharp');
const { loadImage } = require('canvas');
const { METRICS, resultLabel, plural, storyCopy } = require('./community-chronicle');

async function asset(file, width, height) {
  const source = path.join(__dirname, 'assets', file);
  const bytes = await sharp(source).resize(width, height, { fit:'cover' }).png().toBuffer();
  return loadImage(bytes);
}

function light(ctx, x, y, radius, color) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, color);
  glow.addColorStop(1, color.slice(0,7) + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(x-radius,y-radius,2*radius,2*radius);
}

function centered(card,ctx,value,x,y,size,color,limit) {
  ctx.textAlign = 'center';
  for (; size > 32; size -= 2) {
    ctx.font = '800 ' + size + 'px "' + card.options.fontFamily + '"';
    if (ctx.measureText(value).width <= limit) break;
  }
  card.text(ctx,value,x,y,size,color,800,limit);
  ctx.textAlign = 'left';
}

async function podium(card, ctx, story, visuals) {
  ctx.save();
  ctx.drawImage(await asset('hall-stage-background-v1.png',1200,675),0,166);
  const fade = ctx.createLinearGradient(0,166,0,842);
  fade.addColorStop(0,'#0c0e18');
  fade.addColorStop(.38,'#0c0e1800');
  fade.addColorStop(.72,'#0c0e1833');
  fade.addColorStop(1,'#0c0e18');
  ctx.fillStyle = fade;
  ctx.fillRect(0,166,1200,677);
  const metric = METRICS[story.category.split(':')[0]];
  centered(card,ctx,story.title,600,117,87,'#fff0c8',1080);
  centered(card,ctx,storyCopy(story).subtitle,600,186,37,'#d3d9ef',1060);
  const places = [[600,439,434,'#ffdb85'],[309,946,344,'#bbdcff'],[891,946,344,'#ffb08a']];
  for (const [i,u] of story.users.entries()) {
    const [x,y,size,color] = places[i];
    light(ctx,x,y,size*.93,color+'3f');
    const d = size*.632;
    card.drawAvatar(ctx,visuals[i].avatar,null,u.username,x-d/2,y-d/2,d,color);
    const frame = await asset('rank-' + (i+1) + '-frame-v1.png',size,size);
    ctx.drawImage(frame,x-size/2,y-size/2);
    const labelY = y + size*.436;
    card.panel(ctx,x-62,labelY-31,124,62,color,31);
    centered(card,ctx,'№' + (i+1),x,labelY+14,38,'#131324',112);
    ctx.shadowColor = '#050712';
    ctx.shadowBlur = 12;
    centered(card,ctx,u.username,x,labelY+(i ? 96 : 106),i ? 49 : 62,'#ffffff',i ? 525 : 970);
    centered(card,ctx,resultLabel(u[metric.key],story.category),x,labelY+(i ? 156 : 174),i ? 44 : 54,color,i ? 530 : 790);
    ctx.shadowBlur = 0;
  }
  ctx.restore();
}

async function totals(card, ctx, {stats}) {
  const files = ['mascot-reader-medal.png','community-medal.png','volume-comet.webp'];
  const colors = ['#ffcc7b','#8adfff','#ffd687'];
  const tints = ['#452136','#162e5a','#352257'];
  for (const [i,s] of stats.entries()) {
    const x = i === 2 ? 612 : 62;
    const y = i ? 704 : 274;
    const w = i ? 526 : 1076;
    const h = i ? 468 : 406;
    const color = colors[i];
    ctx.save();
    const bg = ctx.createLinearGradient(x,y,x+w,y+h);
    bg.addColorStop(0,tints[i]);
    bg.addColorStop(1,'#17192d');
    card.panel(ctx,x,y,w,h,bg,40);
    ctx.clip();
    light(ctx,i ? x+w/2 : 900,y+110,370,color+'3d');
    const size = i ? 222 : 394;
    const art = await asset(files[i],size);
    ctx.drawImage(art,i ? x+(w-size)/2 : 714,y+(i ? 10 : 9));
    const label = ['Прочитано глав','Комментарии','Оценки тайтлов'][i];
    const count = s.count + ' ' + plural(s.count,['участник','участника','участников']);
    if (!i) {
      card.text(ctx,label,119,380,51,'#fff7eb',700,590);
      centered(card,ctx,s.total.toLocaleString('ru-RU'),393,536,151,color,570);
      card.text(ctx,count,123,619,40,'#f9dfe0',600,550);
    } else {
      centered(card,ctx,label,x+w/2,y+274,41,'#fff',480);
      centered(card,ctx,s.total.toLocaleString('ru-RU'),x+w/2,y+375,96,color,470);
      centered(card,ctx,count,x+w/2,y+432,33,'#d0d7ed',460);
    }
    ctx.restore();
  }
}

async function gains(card,ctx,{houses}) {
  const crests = await asset('house-crests.webp',360,360);
  for (const [i,h] of houses.entries()) {
    const x = 62 + i%2*550;
    const y = 269 + Math.floor(i/2)*466;
    ctx.save();
    card.roundRect(ctx,x,y,526,442,34);
    ctx.clip();
    ctx.drawImage(await asset('background-' + h.id + '.webp',526,442),x,y);
    const shade = ctx.createLinearGradient(x,y,x,y+442);
    shade.addColorStop(0,'#080b1833');
    shade.addColorStop(.56,'#080b18bd');
    shade.addColorStop(1,'#080b18fa');
    ctx.fillStyle = shade;
    ctx.fillRect(x,y,526,442);
    ctx.shadowColor = '#050815';
    ctx.shadowBlur = 14;
    ctx.drawImage(crests,(h.id%2)*180,Math.floor(h.id/2)*180,180,180,x+166,y+12,194,194);
    centered(card,ctx,h.name,x+263,y+249,47,'#ffffff',476);
    centered(card,ctx,'+' + h.delta.toLocaleString('ru-RU'),x+263,y+352,95,h.color,460);
    centered(card,ctx,'Всего ' + h.score.toLocaleString('ru-RU'),x+263,y+405,35,'#d4dbeb',456);
    ctx.restore();
  }
}
module.exports = { podium, totals, gains };
