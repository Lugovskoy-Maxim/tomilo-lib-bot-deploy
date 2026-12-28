const http = require('node:http');
const { createHmac, timingSafeEqual } = require('node:crypto');

// The two containers share the same loopback interface. Only the matching bot may subscribe.
function assistantStream(token, port = 3131) {
  const key = Buffer.from('Bearer ' + createHmac('sha256', token).update('tomilo-assistant-v1').digest('hex'));
  let client;
  const server = http.createServer((req, res) => {
    const auth = Buffer.from(req.headers.authorization || '');
    if (req.method !== 'GET' || req.url !== '/updates' || auth.length !== key.length || !timingSafeEqual(auth, key)) {
      res.writeHead(403).end();
      return;
    }
    client?.end();
    client = res;
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
    res.write('\n');
    console.log('[Assistant] Local stream connected');
    const timer = setInterval(() => res.write('\n'), 12000);
    res.on('close', () => { clearInterval(timer); if (client === res) client = null; });
  });
  server.on('error', e => console.error('[Assistant] Stream error', e.code));
  server.listen(port, '127.0.0.1');
  const forward = message => {
    if (!client || client.destroyed || !message?.text || message.from?.is_bot) return false;
    if (client.writableLength > 1048576) { client.destroy(); return false; }
    const data = message.chat?.type === 'private'
      ? { message_id: message.message_id, text: message.text, chat: { id: message.chat.id, type: 'private' }, from: { id: message.from.id } }
      : message;
    client.write(JSON.stringify(data) + '\n');
    return true;
  };
  forward.server = server;
  return forward;
}
module.exports = { assistantStream };
