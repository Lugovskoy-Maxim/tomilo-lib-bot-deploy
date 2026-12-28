const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createHmac } = require('node:crypto');
const { assistantStream } = require('./assistant-stream');
const { setupProfileBot } = require('./profile-bot');

test('only the matching assistant receives private questions and never link codes or quoted data', async t => {
  const forward = assistantStream('fixture', 0);
  const server = forward.server;
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/updates';
  assert.equal((await fetch(url)).status,403);
  const auth = createHmac('sha256','fixture').update('tomilo-assistant-v1').digest('hex');
  const stream = await fetch(url,{headers:{authorization:'Bearer '+auth},signal:AbortSignal.timeout(3000)});
  assert.equal(stream.status,200);
  const bot = { on(){}, sendMessage:async()=>{} };
  const profile = setupProfileBot(bot,{forward,config:{siteUrl:'https://example.org'},apiFetch:async()=>({linked:true})});
  for (const text of ['ABCDEFGH','/link ABCDEFGH','/profile','/ask Что почитать?']) {
    await profile.onMessage({chat:{id:5,type:'private'},from:{id:5},text,reply_to_message:{text:'secret'}});
  }
  for await (const chunk of stream.body) {
    const line = Buffer.from(chunk).toString().trim();
    if (!line) continue;
    assert.equal(JSON.parse(line).text,'/ask Что почитать?');
    assert.doesNotMatch(line,/secret|ABCDEFGH/);
    return;
  }
  assert.fail('No question delivered');
});
