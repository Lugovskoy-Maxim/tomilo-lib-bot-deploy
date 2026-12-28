const test = require('node:test');
const assert = require('node:assert/strict');
const { runFeedStats } = require('./feed-stats');
const { communitySender } = require('./community-sender');
function setup() {
  const calls = [];
  const user = {id:'a',username:'A&B', chaptersRead:12, commentsCount:3, ratingsCount:4,
    currentStreak:7, likesReceivedCount:42, rankChange:{week:3}};
  const users = [{...user,id:'hidden',username:'Secret',showStats:false},user,{...user,id:'b',username:'Reader',rankChange:{week:0}}];
  const send = communitySender({}, {}, (key,p) => {
    calls.push({key,...p});
    return {message_id:calls.length};
  });
  const opts = {state:{},config:{apiUrl:'https://example.org/api',siteUrl:'https://example.org',
    notifyFeedStats:true,telegramEnabled:true,notifyCup:true},save(){},render:async s=>s.title,
    deliver:send,fetcher:async()=>Response.json({data:{users}})};
  return {calls,opts,run:hour=>runFeedStats({...opts,now:new Date('2026-12-25T'+hour+':05:00+03:00')})};
}
test('three quiet feed posts, no chat, no catch-up or duplicates after restart',async()=>{
  const {calls,opts,run}=setup();
  for(const h of ['08','09','10','12','15','18','21','22']) {
    await run(h);
    opts.state=JSON.parse(JSON.stringify(opts.state));
    await run(h);
  }
  assert.equal(calls.length,3);
  assert.ok(calls.every(p=>p.key==='telegram' && p.silent && !p.chatId && !p.text.includes('Secret')));
  assert.match(calls[0].text,/№5 → №2.*A&amp;B/);
  assert.match(calls[1].text,/Reader/);
  assert.ok(calls.every(p=>p.image && /\p{Extended_Pictographic}/u.test(p.text)));
  assert.match(calls[2].text,/Неделя в цифрах/);
});
test('evening comparison uses matching faculty names and published counts',async()=>{
  const {calls,opts,run}=setup();
  opts.state.communityChronicle={cup:{date:'2026-12-25',sent:{telegram:7},snapshotTime:'18:07',
    scores:{Гриффиндор:20,Слизерин:20,Когтевран:20,Пуффендуй:20}}};
  opts.fetcher=async()=>Response.json({data:{status:'active',houses:[2,1,0,3].map(id=>({id,score:20+id,members:[]}))}});
  await run('21');
  assert.equal(calls[0].image,'Рывок факультетов');
  assert.match(calls[0].text,/18:07 МСК\n\n🟡 Пуффендуй  <b>\+3/);
});
test('disabled and failed sends never switch to the topic',async()=>{
  const {calls,opts,run}=setup();
  opts.config.notifyFeedStats=false;
  await run('09');
  opts.config.notifyFeedStats=true;
  opts.deliver=async key=>{calls.push(key);throw Error('offline')};
  await assert.rejects(run('09'),/offline/);
  await run('09');
  assert.deepEqual(calls,['telegram']);
});
