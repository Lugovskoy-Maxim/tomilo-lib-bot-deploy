const { METRICS, plural, resultLabel, moscowClock, fetchJson, storyCaption } = require('./community-chronicle');
const { cupStory, houseIcon } = require('./cup-digest');

const weekly = ['chaptersRead', 'comments', 'ratings'];
const id = u => String(u._id || u.id || '');
const name = u => [...u.username].slice(0, 30).join('').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

async function board(config, category, fetcher) {
  const period = weekly.includes(category) ? 'week' : 'all';
  const route = 'users/leaderboard?category=' + category + '&period=' + period + '&limit=100&page=1';
  const data = await fetchJson(config.apiUrl, route, fetcher);
  return data.users.map((u,i) => ({...u, rank:i+1})).filter(u =>
    id(u) && typeof u.username === 'string' && u.username.trim() && u.showStats !== false &&
    u.isProfilePublic !== false && !u.isBanned && Number.isSafeInteger(u[METRICS[category].key]) &&
    u[METRICS[category].key] > 0);
}

async function makeReport({config, fetcher, date, hour, root, render}) {
  const day = Date.parse(date) / 86400000;
  const link = category => ({text:'Открыть рейтинг', url:config.siteUrl + '/leaders?category=' + category});
  const fresh = u => {
    const last = root.feedFeatured?.[id(u)];
    return (!last || day - last >= 7) && !(Date.parse(root.featured?.[id(u)]) / 86400000 > day - 7);
  };
  if (hour === 9) {
    const category = weekly[day % 3];
    const users = await board(config, category, fetcher);
    const movers = users.filter(u => fresh(u) && Number.isInteger(u.rankChange?.week) && u.rankChange.week > 0)
      .sort((a,b) => b.rankChange.week - a.rankChange.week).slice(0,3);
    const rows = movers.length ? movers : users.slice(0,3);
    if (!rows.length) return;
    const metric = METRICS[category];
    const title = movers.length ? 'Кто поднялся в рейтинге' : 'Лидеры недели';
    const lines = rows.map(u => {
      const rank = movers.length ? '№' + (u.rank + u.rankChange.week) + ' → №' + u.rank : '№' + u.rank;
      return (movers.length ? '🔺 ' : '🏅 ') + rank + '  <b>' + name(u) + '</b> · ' + resultLabel(u[metric.key], category);
    });
    const subtitle = ['Чтение','Комментарии','Оценки тайтлов'][day % 3] + ' за последние 7 дней';
    const image = await render({kind:'moves', date, title:movers.length ? 'Вверх по рейтингу' : title,
      subtitle, users:rows, category, moving:Boolean(movers.length)});
    return {image, text:['<b>📈 ' + title + '</b>',subtitle,'',...lines].join('\n'),
      buttons:[link(category)], featured:rows.map(id)};
  }
  if (hour === 15) {
    const categories = day % 2 ? ['streak','likesReceived'] : ['likesReceived','streak'];
    for (const category of categories) {
      const user = (await board(config,category,fetcher)).find(fresh);
      if (!user) continue;
      const metric = METRICS[category];
      const story = {kind:'spotlight', date, category:category + ':all', users:[user],
        title:category === 'streak' ? 'День за днём' : 'Выбор читателей',
        value:user[metric.key], metric:metric.label, accent:metric.accent};
      return {image:await render(story), text:storyCaption(story), featured:[id(user)],
        buttons:[{text:'Открыть профиль',url:config.siteUrl + '/user/' + encodeURIComponent(user.username)},link(category)]};
    }
    return;
  }
  const base = root.cup;
  if (config.notifyCup && base?.date === date && base.sent?.telegram && base.scores) {
    const cup = cupStory(await fetchJson(config.apiUrl,'users/house-cup',fetcher),date);
    const rows = cup?.houses.map(h => ({...h, delta:h.score - base.scores[h.name]}));
    if (rows?.every(h => Number.isSafeInteger(h.delta) && h.delta >= 0) && rows.some(h => h.delta)) {
      const lines = rows.sort((a,b) => b.delta - a.delta).map(h =>
        houseIcon(h.name) + ' ' + h.name + '  <b>+' + h.delta.toLocaleString('ru-RU') + '</b> · всего ' + h.score.toLocaleString('ru-RU'));
      const image = await render({kind:'gains',date,title:'Рывок факультетов',
        subtitle:'Прирост очков с ' + base.snapshotTime + ' МСК',houses:rows,users:[]});
      return {image,text:['<b>🏆 Кубок факультетов</b>','Очки с прошлой сводки в ' + base.snapshotTime + ' МСК','',...lines].join('\n'),
        buttons:[{text:'Открыть Кубок факультетов',url:config.siteUrl + '/leaders?event=houses'}]};
    }
  }
  const stats = await Promise.all(weekly.map(async category => {
    const users = await board(config, category, fetcher);
    if (!users.length) return null;
    const total = users.reduce((n,u) => n + u[METRICS[category].key],0);
    return {label:METRICS[category].label,total,count:users.length,category};
  }));
  if (!stats.every(Boolean)) return;
  const title = 'Неделя в цифрах';
  const lines = stats.map((s,i) => ['📚','💬','⭐'][i] + ' <b>' + resultLabel(s.total,s.category) +
    '</b> · ' + s.count + ' ' + plural(s.count,['участник','участника','участников']));
  const image = await render({kind:'totals', date, title, subtitle:'Открытая статистика участников топ-100', users:[], stats});
  return {image,text:['<b>📊 ' + title + '</b>','Результаты участников с открытой статистикой из топ-100 каждого рейтинга','',...lines].join('\n'),buttons:[link('chaptersRead')]};
}

async function runFeedStats(args) {
  const {state, config, save, deliver, now = new Date()} = args;
  if (!config.telegramEnabled || !config.notifyFeedStats) return false;
  const {date,time} = moscowClock(now);
  const hour = Number(time.slice(0,2));
  if (![9,15,21].includes(hour)) return false;
  const root = state.communityChronicle ||= {};
  if (root.feed?.date !== date) root.feed = {date,sent:{}};
  const feed = root.feed;
  if (feed.sent[hour] || feed.retryAt > +now) return false;
  feed.retryAt = +now + 10 * 60000;
  save();
  const report = await makeReport({...args,date,hour,root});
  if (!report) return false;
  const result = await deliver('telegram',{...report, silent:true});
  if (!result?.message_id) throw new Error('Missing channel receipt');
  feed.sent[hour] = result.message_id;
  const day = Date.parse(date) / 86400000;
  root.feedFeatured = Object.fromEntries(Object.entries(root.feedFeatured || {}).filter(([,d]) => day-d < 7));
  for (const key of report.featured || []) root.feedFeatured[key] = day;
  save();
  return true;
}
module.exports = { runFeedStats };
