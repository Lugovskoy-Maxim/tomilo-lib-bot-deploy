const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { refreshRuntime } = require('./bot-runtime');
const { nextPromotion } = require('./promotions');

test('only announces new enabled APK versions, escapes notes and tracks the Telegram links', async t => {
  const dir = await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(),'apk-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const calls = [];
  const data = { controls:{}, apk:{version:'1.2',url:'apk',changes:'- A <b>\n• B'} };
  const config = { siteUrl:'https://tomilo-lib.ru',statePath:dir+'/state',telegramEnabled:true,
    telegramChatId:'channel',isQuietHours:()=>true,googlePlayUrl:'https://play.google.com/apps',notifyDailyAppPromo:true };
  const deps = { apiFetch:async()=>({data}),getMoscowDate:()=> 'today',config,
    bot:{ _request:async (_,p)=> { calls.push(p.formData); return {message_id:17}; } },waitForMessageSlot:async()=>{} };
  await refreshRuntime(deps);
  await refreshRuntime({...deps,config:{...config}});
  assert.equal(calls.length,1);
  assert.equal(calls[0].disable_notification,'true');
  const blocks = JSON.parse(calls[0].rich_message).blocks;
  assert.match(blocks[1].text[0].text,/1\.2/);
  assert.equal(blocks[1].text[1],'\n\n• A <b>\n• B');
  assert.match(blocks[2].buttons[0].url,/apps\?utm_source=telegram/);
  assert.match(blocks[3].buttons[0].url,/metrics\/store\/google-play/);
  assert.equal(nextPromotion({},config,'today',Date.now()),null);
  data.controls.apk=false;
  data.apk.version='1.3';
  await refreshRuntime(deps);
  data.controls.apk=true;
  await refreshRuntime(deps);
  assert.equal(calls.length,1);
  data.apk.version='1.4';
  await refreshRuntime(deps);
  assert.equal(calls.length,2);
});

const { newEpisodes, episodeLabel } = require('./anime-releases');
test('one feed row expands into a batch of new playable episodes without resending the archive', async () => {
  const state = { animeScannedAt: 2000, notifiedAnimeEpisodes: {'anime:2': 1000} };
  const date = t => new Date(t).toISOString();
  const row = { titleSlug: 'anime', episodeNumber: 6, updatedAt: date(7000) };
  const episodes = Array.from({length:6}, (_, i) => ({
    number:i+1, updatedAt:date(1000*(i+1)), sources:i===4?[]:[{}],
  }));
  const request = async url => {
    assert.equal(url,'https://site/api/anime/anime');
    return {ok:true,json:async()=>({episodes})};
  };
  const numbers = await newEpisodes(row,state,'https://site/api',request);
  assert.deepEqual(numbers,[3,4,6]);
  assert.equal(episodeLabel(numbers),'3–4, 6');
  for(const n of numbers) state.notifiedAnimeEpisodes['anime:'+n]=7000;
  assert.deepEqual(await newEpisodes(row,state,'https://site/api',request),[]);
  assert.deepEqual(await newEpisodes({...row,episodeNumber:1,updatedAt:date(1000)},state,'',()=>assert.fail()),[]);
  assert.equal(episodeLabel([4,5,6,7]),'4–7');
});
test('new episodes respect public playback and title restrictions',async()=>{
  const row = {titleSlug:'anime',episodeNumber:1};
  const state = {notifiedAnimeEpisodes:{}};
  const request = async()=>({ok:true,json:async()=>({data:{isCopyrightRestricted:true,episodes:[{number:1,sources:[{}]}]}})});
  assert.deepEqual(await newEpisodes(row,state,'https://site/api',request),[]);
  await assert.rejects(newEpisodes(row,state,'https://site/api',async()=>({status:503,ok:false})));
});
