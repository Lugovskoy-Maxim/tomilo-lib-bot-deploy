const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const ImageGenerator = require('./image-generator');

for (const format of ['webp', 'avif', 'jpeg']) {
  test(`renders ${format} cover into poster pixels`, async () => {
    const cover = await sharp({ create: { width: 240, height: 360, channels: 3,
      background: { r: 240, g: 20, b: 20 } } })[format]().toBuffer();
    const generator = new ImageGenerator();
    const poster = await generator.generateTitleCover({ name: 'Тест обложки', coverImage: cover, chapterNumber: 1 });
    const { data, info } = await sharp(poster).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, 1200);
    assert.equal(info.height, 630);
    const offset = (200 * info.width + 1000) * info.channels;
    assert.ok(data[offset] > data[offset + 1] * 2, 'red cover must be visible in the poster');
  });
}

test('invalid supplied cover fails instead of producing a cacheable blank poster', async () => {
  const generator = new ImageGenerator();
  await assert.rejects(generator.generateTitleCover({ name: 'Ошибка', coverImage: Buffer.from('<html>error</html>') }));
});

const {chapterEvent} = require('./chapter-event');
const history = (gap = 31) => ({totalChapters:2,chapters:[
  {chapterNumber:79,isPublished:true,releaseDate:'2026-01-01T00:00:00Z'},
  {chapterNumber:80,isPublished:true,releaseDate:new Date(Date.UTC(2026,0,1+gap)).toISOString()},
]});

test('classify releases by evidence and keep imported, hidden and unlocked chapters distinct',()=>{
  const completed = {...history(),status:'completed'};
  assert.equal(chapterEvent(completed,[80],{newTitle:true}).kind,'debut');
  assert.equal(chapterEvent(completed,[80]).kind,'finale');
  assert.equal(chapterEvent(completed,[79]).kind,'single');
  assert.equal(chapterEvent({...completed,totalChapters:3},[80]).kind,'single');
  assert.equal(chapterEvent(completed,[80],{hidden:true}).kind,'single');
  assert.equal(chapterEvent(completed,[80],{highlight:'went_free'}).kind,'single');
  assert.equal(chapterEvent(history(30),[80]).days,30);
  assert.equal(chapterEvent(history(29),[80]).kind,'single');
  assert.equal(chapterEvent({views:10000},[2]).kind,'popular');
  assert.equal(chapterEvent({views:9999},[2]).kind,'single');
  assert.equal(chapterEvent({views:12000},[99,100,101]).kind,'milestone');
  assert.equal(chapterEvent({},[7,6,6,5]).label,'5–7');
  assert.equal(chapterEvent({},[7,5.5]).label,'5.5, 7');
});

test('all seven release designs render distinct Telegram photos',async()=>{
  const coverImage=await sharp({create:{width:300,height:450,channels:3,background:'#2b4cce'}}).webp().toBuffer();
  const gen=new ImageGenerator();
  const events=[chapterEvent({},[12.5]),chapterEvent({},[1,2,3]),chapterEvent({},[1],{newTitle:true}),
    chapterEvent({},[100]),chapterEvent({...history(),status:'completed'},[80]),
    chapterEvent({views:13000},[30]),chapterEvent(history(),[80])];
  const photos=[];
  for(const event of events){
    const photo=await gen.generateTitleCover({event,coverImage,ageLimit:18,name:'Невероятно длинное название истории '.repeat(3),description:'Экспедиция в горы.',views:13000,averageRating:9.5});
    const m=await sharp(photo).metadata();
    assert.deepEqual([m.width,m.height,m.format],[1200,630,'jpeg']);
    assert.ok(!photos.some(p=>p.equals(photo)));
    photos.push(photo);
  }
});
