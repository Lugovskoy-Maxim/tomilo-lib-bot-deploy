const {createCanvas,loadImage} = require('canvas');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { plural } = require('./community-chronicle');

async function chapterPoster(info, cover, {bold,normal,draw,theme}) {
  const canvas = createCanvas(1200,630), c = canvas.getContext('2d');
  const e = info.event;
  const adult = parseInt(info.ageLimit,10) >= 18;
  const type = ({manga:'Манга',manhwa:'Манхва',manhua:'Маньхуа',webtoon:'Вебтун',webcomic:'Веб-комикс'})[info.type] || info.type;
  const meta = [type,info.releaseYear,adult && '18+'].filter(Boolean).join('   /   ');
  const name = String(info.name || 'Без названия').trim().replace(/\s+/gu,' ');
  const W='#fffaf1';
  function rect(x,y,w,h,fill) { c.fillStyle=fill; c.fillRect(x,y,w,h); }
  function poly(points,color) {
    c.beginPath(); points.forEach(([x,y],i)=>i ? c.lineTo(x,y) : c.moveTo(x,y)); c.closePath();
    if (color) { c.fillStyle=color;c.fill(); }
  }
  function gradient(x1,y1,x2,y2,colors) {
    const g=c.createLinearGradient(x1,y1,x2,y2);
    colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));return g;
  }
  function text(value,x,y,size,color,w=1100,face=bold,center=false) {
    const s=String(value);
    const width=Math.min(face.getAdvanceWidth(s,size),w);
    c.fillStyle=color;
    draw(c,face,s,x-(center ? width/2 : 0),y,size,w);
  }
  function lines(str,width,size,face) {
    const rows=[];
    for(const word of str.split(' ')) {
      if(rows.length && face.getAdvanceWidth(rows.at(-1)+' '+word,size)<=width) rows[rows.length-1]+=' '+word;
      else rows.push(word);
    }
    return rows;
  }
  function title(x,y,w,h,max,color,center=false) {
    let size=max,rows;
    do {
      rows=lines(name,w,size,bold);
      if(rows.length*size<=h && rows.every(r=>bold.getAdvanceWidth(r,size)<=w)) break;
      size-=2;
    } while(size>30);
    const limit=Math.max(1,Math.floor(h/size));
    rows.slice(0,limit).forEach((row,i)=>text(row+(i===limit-1&&rows.length>limit?'…':''),x,
      y+h/2+(i-(Math.min(rows.length,limit)-1)/2)*size+size*.34,size,color,w,bold,center));
  }
  function photo(x,y,w,h,focus=.24) {
    if(!cover) return;
    const scale=Math.max(w/cover.width,h/cover.height);
    const sw=w/scale, sh=h/scale;
    c.drawImage(cover,(cover.width-sw)/2,(cover.height-sh)*focus,sw,sh,x,y,w,h);
  }
  function book(cx,cy,w,h,angle,edge) {
    c.save();c.translate(cx,cy);c.rotate(angle);
    c.shadowBlur=36;c.shadowOffsetY=18;c.shadowColor='#08081999';
    rect(-w/2-7,-h/2-7,w+14,h+14,edge);c.shadowColor='transparent';
    photo(-w/2,-h/2,w,h);c.restore();
  }
  async function logo(x,y,dark=true) {
    const file = adult?'tomilo-nsfw-wordmark.svg':'tomilo-lib-wordmark.svg';
    let svg=await fs.readFile(path.join(__dirname,'assets',file),'utf8');
    if(dark) svg=svg.replaceAll('#332F28','#FFFAF1').replace('<svg ','<svg color="#FFFAF1" ').replace('<path d=',adult?'<path fill="currentColor" d=':'<path d=');
    const img=await loadImage(await sharp(Buffer.from(svg),{density:720}).png().toBuffer());
    c.drawImage(img,x,y,img.width*32/img.height,32);
  }
  function star(x,y,r,fill) {
    const points=Array.from({length:8},(_,i)=>[x+Math.cos(i*Math.PI/4)*r*(i%2?.24:1),y+Math.sin(i*Math.PI/4)*r*(i%2?.24:1)]);
    poly(points,fill);
  }
  function dust(x,w,color) {
    for(let i=1;i<=88;i++){
      const px=x+(i*137.58)%w,py=(i*i*31.7)%630;
      if(i%9===0)star(px,py,4+i%8,color);
      else rect(px,py,1+i%3,1+i%3,color);
    }
  }
  rect(0,0,1200,630,'#10121f');
  switch(e.kind) {
    case 'single': {
      const dark=theme==='dark';
      const ink=dark?W:'#201b22';
      const sample = createCanvas(12,12).getContext('2d');
      sample.drawImage(cover,0,0,12,12);
      const pixels = sample.getImageData(0,0,12,12).data;
      let peak=0, accent=dark?'#ff9661':'#bf3827';
      for(let i=0;i<pixels.length;i+=4) {
        const rgb=[pixels[i],pixels[i+1],pixels[i+2]];
        const range=Math.max(...rgb)-Math.min(...rgb);
        if(range<=Math.max(peak,55)) continue;
        peak=range;
        const tint=rgb.map(v=>Math.round((v-Math.min(...rgb))/range*(dark?133:142)+(dark?118:29)));
        accent='rgb('+tint.join(',')+')';
      }
      const paper=dark?'#151827':'#fff1d9';
      photo(478,0,734,630,.19);
      poly([[0,0],[711,0],[567,630],[0,630]],paper);
      poly([[710,0],[741,0],[584,630],[564,630]],accent);
      for(let i=0;i<15;i++)for(let j=0;j<12;j++)if(i+j<15)rect(653-i*16,13+j*16,4,4,dark?'#ffffff23':'#38110a21');
      await logo(55,46,dark);
      text(e.free ? 'ГЛАВА ОТКРЫТА' : 'НОВАЯ ГЛАВА',55,164,37,accent,535);
      c.save();c.translate(50,359);c.transform(1,0,-.12,1,0,0);
      text(e.label,5,7,242,accent,510);text(e.label,0,0,242,ink,510);c.restore();
      rect(57,394,478,3,ink);
      title(53,403,505,129,64,ink);
      text(meta,57,582,28,ink,475,normal);
      break;
    }
    case 'batch': {
      rect(0,0,1200,630,gradient(0,0,1100,630,['#030f3f','#1642ba','#0b1536']));
      for(let i=0;i<16;i++)poly([[200,i*58],[1200,i*58-260],[1200,i*58-257]],'#75d7ff70');
      for(let i=2;i>=0;i--){
        const dx=i*29;
        poly([[dx,0],[485+dx,0],[390+dx,630],[dx,630]],['#ffffff','#67dffd','#a9fb38'][i]);
      }
      poly([[0,0],[476,0],[381,630],[0,630]]);c.save();c.clip();photo(0,0,478,630);c.restore();
      await logo(581,48);
      const n=e.count;
      text('СРАЗУ '+n+' '+plural(n,['ГЛАВА','ГЛАВЫ','ГЛАВ']),560,189,42,'#ceff44',582);
      c.save();c.translate(529,336);c.transform(1,0,-.12,1,0,0);
      text(e.label,0,0,154,W,603);c.restore();
      rect(528,370,610,6,'#ceff44');
      title(518,385,630,157,58,W);
      text(meta,520,586,26,'#c7daff',590,normal);break;
    }
    case 'debut': {
      rect(0,0,1200,630,gradient(0,0,1200,640,['#fff7e8','#ffd9dc','#ef8da6']));
      c.beginPath();c.arc(940,320,301,0,Math.PI*2);c.fillStyle='#ffede8';c.fill();
      book(933,319,365,520,.095,'#fffcf3');
      for(const [x,y] of [[720,90],[698,464],[1138,542],[655,183]])star(x,y,24,'#c73d64');
      await logo(58,45,false);
      text('НОВИНКА',56,166,43,'#ac2551');
      title(52,187,614,172,78,'#301927');
      const about=String(info.shortDescription||info.description||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
      const rows=lines(about,602,29,normal);
      rows.slice(0,3).forEach((s,i)=>text(s+(i===2&&rows.length>3?'…':''),58,404+i*37,29,'#533546',600,normal));
      text([type,info.totalChapters && info.totalChapters+' '+plural(info.totalChapters,['глава','главы','глав']),adult&&'18+'].filter(Boolean).join('  ·  '),58,575,35,'#9b2347',620);
      break;
    }
    case 'milestone': {
      const gold='#ffda84';
      photo(0,0,485,630);
      rect(478,0,722,630,gradient(480,0,1200,620,['#160d0a','#40210f','#170c0c']));
      rect(476,0,6,630,gold);dust(482,718,'#ffd48488');
      c.strokeStyle=gold;c.lineWidth=2;c.strokeRect(505,24,670,582);
      await logo(544,61);
      star(1110,81,22,gold);
      text('ЮБИЛЕЙНАЯ ГЛАВА',840,197,38,gold,588,bold,true);
      for(const dir of [-1,1]){
        c.save();c.translate(840,301);c.scale(dir,1);
        for(let i=0;i<11;i++){const a=-.69+i*.138;c.save();c.translate(269*Math.cos(a),177*Math.sin(a)+22);c.rotate(a+.7);c.beginPath();c.ellipse(0,0,6,20,0,0,Math.PI*2);c.fillStyle=gold;c.fill();c.restore();}
        c.restore();
      }
      text(e.milestone,840,392,214,gold,456,bold,true);
      rect(640,433,400,2,gold);
      title(840,441,580,105,50,W,true);
      text(meta,840,577,24,gold,550,normal,true);break;
    }
    case 'finale': {
      photo(565,0,856,630,.52);
      rect(0,0,1200,630,gradient(565,0,830,0,['#061616','#06161600']));
      rect(0,0,1200,630,gradient(0,0,1200,0,['#061616','#07191bed','#08242511','#05181a00']));
      rect(0,0,1200,630,gradient(0,0,0,630,['#010c1266','#020b1000','#010c12bb']));
      await logo(58,53);
      text('ФИНАЛЬНАЯ ГЛАВА',59,183,36,'#9bf9db',645);
      title(51,214,695,183,87,W);
      rect(59,437,102,5,'#9bf9db');
      text('Глава '+e.last,58,526,62,W,670);
      text('ИСТОРИЯ ЗАВЕРШЕНА',60,581,25,'#9bf9db',600,normal);
      break;
    }
    case 'popular': {
      rect(0,0,1200,630,gradient(0,0,1200,630,['#160c20','#52112a','#aa243c']));
      dust(0,1200,'#ffb29499');
      for(let i=0;i<3;i++){c.strokeStyle='#ffb47c66';c.lineWidth=2;c.beginPath();c.arc(920,307,252+i*38,0,Math.PI*2);c.stroke();}
      await logo(58,50);book(929,315,355,522,-.071,'#ffdfae');
      text('ПОПУЛЯРНОЕ',55,178,38,'#ffcf89',600);
      title(51,190,618,152,77,W);
      text('Глава '+e.label,56,444,82,'#ffde9e',599);
      rect(57,491,563,2,'#ffdba580');
      const rating=Number(info.averageRating);
      const views=Number(info.views);
      if (rating>0) {
        poly(Array.from({length:10},(_,i)=>{
          const a=i*Math.PI/5-Math.PI/2, r=i%2 ? 10 : 22;
          return [79+r*Math.cos(a),549+r*Math.sin(a)];
        }),'#ffcf89');
        text(rating.toLocaleString('ru-RU',{maximumFractionDigits:1}),113,562,36,W,89);
        rect(212,531,2,38,'#ffde9e77');
      }
      text(views.toLocaleString('ru-RU')+' '+plural(views,['просмотр','просмотра','просмотров']),rating>0?246:57,562,35,W,412,normal);
      break;
    }
    case 'return': {
      rect(0,0,1200,630,gradient(0,0,0,630,['#0d1033','#342364','#9165be']));
      dust(0,1200,'#fffbddaa');
      c.beginPath();c.arc(970,366,373,0,2*Math.PI);c.fillStyle='#fff0c8';c.fill();
      c.save();c.beginPath();c.arc(1027,338,357,0,2*Math.PI);c.clip();photo(670,0,616,690);c.restore();
      await logo(57,46);
      text('ВОЗВРАЩЕНИЕ',58,178,40,'#ffebaf',574);
      title(54,199,521,135,83,W);
      text((e.count===1?'Глава ':'Главы ')+e.label,54,426,78,'#ffedbd',538);
      text('После паузы в '+e.days+' '+plural(e.days,['день','дня','дней']),56,505,34,W,535,normal);
      for(let i=0;i<2;i++)poly([[0,539+i*45],[165,590+i*14],[332,551+i*47],[415,572+i*37],[620,531+i*44],[823,630],[0,630]],i?'#181634':'#3e2d71');
      break;
    }
    default: throw Error('Unknown chapter design');
  }
  return canvas.toBuffer('image/jpeg',{quality:.93});
}
module.exports={chapterPoster};
