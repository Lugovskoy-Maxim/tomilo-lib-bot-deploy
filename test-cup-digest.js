const test = require('node:test');
const assert = require('node:assert/strict');
const { cupStory, cupCaption, runCup } = require('./cup-digest');
const { runChronicle } = require('./community-chronicle');
const data = { status:'active', houses: [2,0,3,1].map(id => ({
  id, score: id === 1 ? 101 : 80, members:[
    { name:'hidden', points:60, showStats:false },
    { name:'A&B', points:21, chapters:19, daily:2 },
  ],
})) };
const config = {telegramEnabled:true, telegramCommunityChatId:'@chat', notifyCup:true, cupTime:'18:00',
  notifyDailyChronicle:true, chronicleTime:'12:00', siteUrl:'https://example.org', apiUrl:'https://example.org/api'};
const args = () => ({config,state:{},save(){},logger:{error(){},warn(){}},
  now:new Date('2026-12-25T15:00:00Z'),render:async()=>Buffer.from('test'),
  fetcher:async()=>Response.json({data})});

test('Cup uses stable house IDs, escapes names and omits hidden readers',()=>{
  const story = cupStory(data,'2026-12-25');
  assert.equal(story.subtitle,'Слизерин впереди на 21 очко');
  assert.match(cupCaption(story), /A&amp;B · 21 очко/);
  assert.doesNotMatch(cupCaption(story), /hidden/);
  assert.equal(cupStory({...data,status:'finished'}),null);
  assert.throws(()=>cupStory({...data,houses:data.houses.slice(1)}));
  assert.match(cupStory({...data,houses:data.houses.map(h=>({...h,score:1}))}).subtitle,/ничья/);
});

test('Cup respects Moscow time and retries only failed chat across restart',async()=>{
  const opts=args(), calls=[];
  opts.deliver=async key=>{
    calls.push(key);
    if(calls.length===2) throw Error('offline');
    return {message_id:7};
  };
  assert.equal(await runCup({...opts,now:new Date(+opts.now-1)}),false);
  assert.equal(await runCup(opts),false);
  opts.state=JSON.parse(JSON.stringify(opts.state));
  opts.now=new Date(+opts.now+600001);
  assert.equal(await runCup(opts),true);
  assert.equal(await runCup(opts),false);
  assert.deepEqual(calls,['telegram','chat','chat']);
});

test('daily feature reaches both Telegram destinations with the same public reader stats',async()=>{
  const opts=args(), calls=[];
  opts.fetcher=async()=>Response.json({data:{users:[{_id:'a',username:'Аня',ratingsCount:2,commentsCount:7,chaptersRead:12}]}});
  opts.deliver=async(key,payload)=>{
    calls.push(key);
    assert.match(payload.text,/В недельных рейтингах/);
    assert.match(payload.buttons[0].url,/leaders\?category=/);
    return {message_id:5};
  };
  assert.equal(await runChronicle(opts),true);
  assert.equal(await runChronicle(opts),false);
  assert.deepEqual(calls,['telegram','chat']);
});

test('community posts target forum topic 7 only, channel payload stays unchanged', async () => {
  const { communitySender } = require('./community-sender');
  const bot = { getChat: async () => ({ id: -43, type: 'supergroup', is_forum: true }) };
  const payload = { opts: { parse_mode: 'HTML' }, text: 'Cup' };
  const send = communitySender(bot, config, (_, request) => request);
  const post = await send('chat', payload);
  assert.equal(post.chatId, -43);
  assert.deepEqual(post.opts, { parse_mode: 'HTML', message_thread_id: 7 });
  assert.equal(await send('telegram', payload), payload);
  assert.equal(payload.opts.message_thread_id, undefined);
  let attempts = 0;
  const fail = communitySender(bot, config, () => { attempts++; throw Error('topic closed'); });
  await assert.rejects(fail('chat', payload), /topic closed/);
  assert.equal(attempts, 1);
});
