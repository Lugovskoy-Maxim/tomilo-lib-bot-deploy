const { moscowClock, plural, fetchJson } = require('./community-chronicle');

const names = ['Гриффиндор', 'Слизерин', 'Когтевран', 'Пуффендуй'];
const houseIcon = name => ['🔴','🟢','🔵','🟡'][names.indexOf(name)];
const colors = ['#ff8077', '#60dbad', '#89baff', '#ffd06b'];
const num = n => n.toLocaleString('ru-RU');
const points = n => num(n) + ' ' + plural(n, ['очко', 'очка', 'очков']);
const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function cupStory(data, date) {
  if (data.status !== 'active') return null;
  if (!Array.isArray(data.houses) || data.houses.length !== 4 ||
      new Set(data.houses.map(h => h.id)).size !== 4 ||
      data.houses.some(h => !Number.isInteger(h.id) || !names[h.id] ||
        !Number.isSafeInteger(h.score) || h.score < 0 || !Array.isArray(h.members))) {
    throw new Error('Incomplete Cup standings');
  }
  const houses = data.houses.map(h => {
    const top = h.members.filter(m => Number.isSafeInteger(m.points) && m.points > 0 &&
      typeof m.name === 'string' && m.name.trim() && m.showStats !== false &&
      m.isProfilePublic !== false && !m.isBanned).sort((a,b) => b.points - a.points)[0];
    return { id:h.id, name: names[h.id], color: colors[h.id], score: h.score,
      leader: top && { name: [...top.name.trim()].slice(0,30).join(''), points: top.points,
        chapters: top.chapters, snitch: top.snitch, daily: top.daily, wheel: top.wheel } };
  }).sort((a,b) => b.score - a.score);
  if (!houses[0].score) return null;
  const gap = houses[0].score - houses[1].score;
  const subtitle = gap ? houses[0].name + ' впереди на ' + points(gap) : 'На первом месте ничья';
  return { kind: 'cup', title: 'Кубок факультетов', subtitle, date, users: [], houses };
}

function cupCaption(story) {
  const lines = ['<b>🏆 Кубок факультетов · ' + story.date.split('-').reverse().join('.') + '</b>', story.subtitle + '.'];
  for (const h of story.houses) {
    lines.push('', houseIcon(h.name) + ' <b>' + h.name + '</b> · ' + points(h.score));
    const u = h.leader;
    if (!u) continue;
    const details = [['chapters','Главы'],['snitch','Снитчи'],['daily','Входы'],['wheel','Колесо']]
      .filter(([key]) => Number.isSafeInteger(u[key]) && u[key] > 0)
      .map(([key,label]) => label + ' +' + num(u[key]));
    lines.push(escape(u.name) + ' · ' + points(u.points));
    if (details.length) lines.push(details.join(' · '));
  }
  return lines.join('\n');
}

async function runCup({state, config, save, deliver, render, now = new Date(), fetcher, logger = console}) {
  const {date,time} = moscowClock(now);
  if (!config.telegramEnabled || !config.notifyCup || (time < config.cupTime && date !== config.cupEarlyDate)) return false;
  const root = state.communityChronicle ||= {};
  if (root.cup?.date !== date) root.cup = {date, sent: {}};
  const post = root.cup;
  if (post.complete || post.retryAt > +now) return false;
  post.retryAt = +now + 10 * 60000;
  const data = await fetchJson(config.apiUrl, 'users/house-cup', fetcher);
  const story = cupStory(data, date);
  if (!story) {
    post.retryAt = +now + 3600000;
    return false;
  }
  const image = await render(story);
  const text = cupCaption(story);
  const buttons = [{text:'Открыть Кубок факультетов', url:config.siteUrl + '/leaders?event=houses'}];
  const channels = config.telegramCommunityChatId ? ['telegram','chat'] : ['telegram'];
  for (const key of channels) {
    if (post.sent[key]) continue;
    try {
      const result = await deliver(key, {image,text,buttons});
      if (!result?.message_id) throw new Error('Missing receipt');
      post.sent[key] = result.message_id;
      if (key === 'telegram') {
        post.scores = Object.fromEntries(story.houses.map(h => [h.name, h.score]));
        post.snapshotTime = time;
      }
      save();
    } catch (e) { logger.error('Cup ' + key, e.message); }
  }
  post.complete = channels.every(k => post.sent[k]);
  save();
  return post.complete;
}
module.exports = { houseIcon, cupStory, cupCaption, runCup };
