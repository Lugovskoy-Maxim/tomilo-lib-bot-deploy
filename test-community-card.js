const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const CommunityCard = require('./community-card');
const { sampleStories } = require('./preview-community');

test('all chronicle layouts render PNGs; WebP avatar is visible rather than initials', async () => {
  const card = new CommunityCard(), stories = await sampleStories();
  for (const story of stories) {
    const output = await card.generate(story);
    const metadata = await sharp(output).metadata();
    assert.equal(metadata.width, 1200); assert.equal(metadata.format, 'png');
    if (story.kind === 'reader') {
      const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true });
      const pixel = (450 * info.width + 210) * info.channels;
      assert.ok(data[pixel] > data[pixel + 1] * 2, 'red WebP avatar must render');
    }
  }
});

test('long usernames, huge counters and unavailable art still render', async () => {
  const card = new CommunityCard(), stories = await sampleStories();
  const story = stories[1];
  story.users[0].username = 'Очень длинное имя пользователя '.repeat(6); story.users[0].avatar = Buffer.from('bad');
  story.value = 123456789;
  const output = await card.generate(story);
  assert.equal((await sharp(output).metadata()).height, 1350);
});

test('voting showcases drop unavailable artwork instead of publishing empty slots', async () => {
  const card = new CommunityCard(), stories = await sampleStories();
  const story = stories[2];
  story.items[0].imageUrl = Buffer.from('invalid');
  await card.generate(story);
  assert.equal(story.items.length, 2);
  for (const item of story.items) item.imageUrl = Buffer.from('invalid');
  await assert.rejects(card.generate(story), /No available suggestion previews/);
});

test('public profile supplies missing artwork, otherwise use the site default without initials', async () => {
  const id = 'a'.repeat(24);
  const avatar = await sharp({create:{width:64,height:64,channels:3,background:'red'}}).webp().toBuffer();
  const profile = { _id:id, equippedDecorations:{avatar:{imageUrl:'https://cdn.tomilo-lib.ru/avatar.webp'}} };
  const card = new CommunityCard({fetcher:async()=>Response.json({data:profile})});
  const load = card.loadAvatar.bind(card);
  card.loadAvatar = url => load(url === profile.equippedDecorations.avatar.imageUrl ? avatar : url);
  const result = await card.visual({_id:id});
  assert.equal(result.avatar.width,64);
  profile.isProfilePublic=false;
  const fallback = await card.visual({_id:id});
  assert.ok(fallback.isDefault && fallback.avatar.width > 0);
  assert.equal((await card.visual({})).avatar, fallback.avatar);
});

test('both evening formats and the morning leaderboard render PNG cards', async () => {
  const card = new CommunityCard();
  const base = {date:'2026-12-25',title:'Сводка',subtitle:'За неделю',users:[]};
  const stories = [
    {kind:'moves',category:'comments',moving:true,users:[{username:'Test',commentsCount:7,rank:2,rankChange:{week:3}}]},
    {kind:'gains',houses:[{id:2,name:'Когтевран',score:123,delta:12,color:'#79dcc1'}]},
    {kind:'totals',stats:[{label:'Прочитано глав',total:34510,count:100}]},
  ];
  for (const story of stories) {
    const meta = await sharp(await card.generate({...base,...story})).metadata();
    assert.deepEqual([meta.format,meta.width,meta.height],['png',1200,1350]);
  }
});
