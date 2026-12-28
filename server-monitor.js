const fs = require('node:fs');
const path = require('node:path');

const HOUR = 3600000;
const pct = n => Number.isFinite(n) ? `${n.toFixed(1)}%` : 'нет данных';
const gib = n => Number.isFinite(n) ? `${(n / 1024 ** 3).toFixed(2)} ГБ` : 'нет данных';
const regionNames = new Intl.DisplayNames(['ru-RU'], { type: 'region' });

function originLine(origins) {
  if (!Array.isArray(origins?.countries) || !origins.countries.length) {
    return '🌍 География сайта: пока нет данных';
  }
  const label = code => {
    if (code === 'A1') return 'анонимайзеры';
    if (code === 'A2') return 'спутниковые сети';
    return /^[A-Z]{2}$/.test(code) ? regionNames.of(code) || code : code;
  };
  const flag = code => /^[A-Z]{2}$/.test(code)
    ? String.fromCodePoint(...[...code].map(char => char.charCodeAt(0) + 127397))
    : '🌐';
  const countries = origins.countries.slice(0, 4)
    .map(([code, count]) => `${flag(code)} ${label(code)} ${count.toLocaleString('ru-RU')}`);
  const otherCount = Math.max(0, (origins.countryCount || origins.countries.length) - countries.length);
  if (otherCount) countries.push(`ещё ${otherCount}`);
  if (origins.limited) countries.push('данные частичные');
  return `🌍 По IP за 30 мин, включая ботов · стран ${count(origins.countryCount)} · определено ${count(origins.lookedUp)}/${count(origins.uniqueIps)}\n${countries.join(' · ')}`;
}

function yesterdayMoscow(now) {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(now);
  return new Date(Date.parse(day + 'T00:00:00+03:00') - 86400000 + 10800000).toISOString().slice(0, 10);
}

const count = n => Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString('ru-RU') : '—';
const clock = value => new Date(value).toLocaleTimeString('ru-RU', {
  timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const rate = n => Number.isFinite(n) ? (n / 1024 / 1024).toFixed(2) : '—';

function snapshot(file, date, now, live) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.date !== date) return null;
    const age = now - Date.parse(data.sampledAt);
    if (live && (!Number.isFinite(age) || age < -10000 || age > 600000)) return null;
    return data;
  } catch { return null; }
}

function activityTable(dir, now) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(now);
  const a = snapshot(path.join(dir, 'today-activity.json'), today, now, true);
  const b = snapshot(path.join(dir, 'daily-activity.json'), yesterdayMoscow(now), now, false);
  const pair = key => `${count(a?.[key])} / ${count(b?.[key])}`;
  return [
    '📅 Создано сегодня / вчера · МСК',
    a ? `С 00:00 до ${clock(a.sampledAt)} / полные сутки` : 'Сегодня нет свежих данных',
    `Регистрации без ботов: ${pair('users')} · комментарии: ${pair('comments')}`,
    `Манга: тайтлы ${pair('titles')} · главы ${pair('chapters')}`,
    `Аниме: тайтлы ${pair('anime')} · серии ${pair('episodes')}`,
  ];
}

function securityLines(file, now) {
  try {
    const { at, passwords, bans, online, origins } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const age = now - at * 1000;
    if (!Number.isFinite(age) || age < -10000 || age > 150000) throw new Error();
    const attempts = passwords
      ? `${passwords.limited ? 'не менее ' : ''}${passwords.count}` : 'нет данных';
    const sources = passwords?.sources?.map(([ip, count]) => `${ip} (×${count})`).join(', ');
    return [
      `👥 Активность · замер ${clock(at * 1000)}`,
      ...audienceLines(online),
      '',
      ...trafficLines(origins),
      originLine(origins),
      '',
      `🔐 SSH · Неудачных входов по паролю за час: ${attempts}`,
      ...(sources ? [`Чаще всего: ${sources}`] : []),
      `Fail2ban · Заблокировано IP (sshd): ${bans?.count ?? 'нет данных'}`,
    ];
  } catch {
    return ['Онлайн: нет данных', 'SSH и Fail2ban: нет свежих данных'];
  }
}

function audienceLines(online) {
  if (!online) return ['Онлайн: нет данных'];
  const total = (members, guests) => Number.isSafeInteger(members) && Number.isSafeInteger(guests)
    ? count(members + guests) : '—';
  return [
    `За 5 мин: ${total(online.users5, online.guests5)} · за 30 мин: ${total(online.users, online.guests)}`,
    `Аккаунты: ${count(online.users5)} / ${count(online.users)} · гости Lib: ${count(online.guests5)} / ${count(online.guests)}`,
    'Гости — браузеры с разрешённой аналитикой',
    `За 30 мин: читали ${count(online.reading)} · смотрели ${count(online.watching)}`,
    `Метки активности: ${count(online.heartbeats)} · ботов отдельно: ${count(online.bots)}`,
    ...(!online.heartbeats ? ['⚠️ Для аккаунтов доступны только истории'] : []),
  ];
}

function trafficLines(data) {
  if (!Number.isSafeInteger(data?.requests)) return ['Nginx: нет данных'];
  const share = (n, total) => total > 0 && Number.isFinite(n) ? ` (${(100*n/total).toFixed(2)}%)` : '';
  return [
    `🌐 Nginx${data.limited ? ' · частично' : ''} · за 5 мин: ${count(data.requests5)} запросов`,
    `5xx: ${count(data.errors5)}${share(data.errors5, data.requests5)}`,
    `За 30 мин: ${count(data.requests)} · 4xx: ${count(data.errors4xx)} · 5xx: ${count(data.errors5xx)}${share(data.errors5xx, data.requests)}`,
  ];
}

function peakLines(metrics, now) {
  const points = (Array.isArray(metrics.history) ? metrics.history : []).filter(p => {
    const age = now - Date.parse(p?.timestamp);
    return age >= 0 && age <= 15 * 60000;
  });
  const peak = key => pct(Math.max(...points.map(p => p[key]).filter(Number.isFinite)));
  return points.length ? [`Пик за 15 мин: CPU ${peak('cpuPercent')} · RAM ${peak('memoryPercent')}`] : [];
}

async function probe(url, fetcher = fetch) {
  const start = Date.now();
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(10000), redirect: 'follow' });
    const ok = res.ok;
    await res.body?.cancel();
    return { ok, ms: Date.now() - start, detail: `HTTP ${res.status}` };
  } catch {
    return { ok: false, ms: Date.now() - start, detail: 'нет ответа / ошибка TLS или сети' };
  }
}

function resourceChecks(metrics, now) {
  if (!metrics || !Number.isFinite(Date.parse(metrics.sampledAt)) ||
      now - Date.parse(metrics.sampledAt) > 90000 || Date.parse(metrics.sampledAt) > now + 10000) {
    return [{ key: 'host-data', label: 'Метрики сервера', ok: false, detail: 'нет свежих данных' }];
  }
  return [
    { key: 'host-data', label: 'Метрики сервера', ok: true, detail: 'актуальны' },
    { key: 'cpu', label: 'CPU', ok: Number.isFinite(metrics.cpu?.usage) && metrics.cpu.usage < 90, detail: pct(metrics.cpu?.usage) },
    { key: 'ram', label: 'RAM', ok: Number.isFinite(metrics.memory?.percentage) && metrics.memory.percentage < 90,
      detail: `${pct(metrics.memory?.percentage)} (${gib(metrics.memory?.used)} / ${gib(metrics.memory?.total)})` },
    { key: 'disk', label: 'Диск', ok: Number.isFinite(metrics.disk?.percentage) && metrics.disk.percentage < 80 && metrics.disk?.available >= 3 * 1024 ** 3,
      detail: `${pct(metrics.disk?.percentage)}, свободно ${gib(metrics.disk?.available)}` },
    { key: 'swap', label: 'Swap', ok: Number.isFinite(metrics.swap?.percentage) && metrics.swap.percentage < 75,
      detail: pct(metrics.swap?.percentage) },
  ];
}

function createMonitor({ bot, config, send = (id, text) => bot.sendMessage(id, text), now = Date.now, fetcher = fetch }) {
  const file = config.monitorStatePath;
  let state = { checks: {}, errors: {}, lastSummary: 0 };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  let busy = false;
  let latest = [];
  let hostDetails = [];
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(state));
    fs.renameSync(`${file}.tmp`, file);
  };
  const chatId = () => config.monitorChatId || state.chatId;
  const deliver = async text => {
    if (!chatId()) return false;
    await send(chatId(), text.slice(0, 4000));
    state.summaryPending = true;
    save();
    return true;
  };
  const summary = () => {
    const checks = Object.fromEntries(latest.map(check => [check.key, check]));
    const status = key => checks[key]?.ok ? '' : '⚠️ ';
    const site = key => {
      const check = checks[key];
      return check ? status(key) + (check.ok ? check.detail.replace('HTTP ', '').replace(', ', ' / ') : check.detail) : '—';
    };
    const errors = Object.values(state.errors).reduce((total, entry) => total + entry.count, 0);
    return [
      `📊 Tomilo · ${clock(now())} МСК · раз в минуту`,
      '',
      ...securityLines(config.securityMetricsPath || path.join(path.dirname(config.monitorMetricsPath), 'ssh.json'), now()),
      '', '📡 Проверки · HTTP / отклик',
      `Lib ${site('lib')} · Ani ${site('ani')}`,
      `API ${site('api')} · Ani health ${site('ani-health')}`,
      '',
      ...(checks['host-data']?.ok ? [
        `${status('cpu')}CPU ${checks.cpu.detail} · ${status('ram')}RAM ${checks.ram.detail}`,
        `${status('disk')}Диск ${checks.disk.detail} · ${status('swap')}Swap ${checks.swap.detail}`,
        ...hostDetails,
      ] : ['⚠️ Нет свежих метрик VPS']),
      '',
      ...activityTable(path.dirname(config.monitorMetricsPath), now()),
      ...(errors ? [`⚠️ Ошибок бота с ${clock(state.lastSummary || now())}: ${errors}`] : []),
    ].join('\n');
  };
  let queue = Promise.resolve();
  function serialize(work) {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  }
  async function publishSummary(edit = false) {
    const id = chatId();
    const previous = state.summaryMessage;
    const text = summary();
    if (edit && previous?.id && String(previous.chatId) === String(id) && bot.editMessageText) {
      try {
        await bot.editMessageText(text, { chat_id: id, message_id: previous.id });
        state.lastEditedAt = now();
        return;
      } catch (error) {
        const description = error.response?.body?.description || error.message || '';
        if (/message is not modified/i.test(description)) return;
        if (!/message to edit not found|message can.t be edited/i.test(description)) throw error;
      }
    }
    const message = await send(id, text);
    state.summaryMessage = { chatId: id, id: message?.message_id };
    state.summaryPending = false;
    state.summaryVersion = 7;
    save();
    if (previous?.id && String(previous.chatId) === String(id) && bot.deleteMessage) {
      await bot.deleteMessage(id, previous.id).catch(() => {});
    }
  }

  async function tick(force = false) {
    if (busy || !chatId()) return;
    busy = true;
    try {
      const sites = await Promise.all(config.monitorTargets.map(async target => {
        const result = await probe(target.url, fetcher);
        return { key: target.key, label: target.label, ok: result.ok && result.ms < 5000,
          detail: `${result.detail}, ${result.ms} мс` };
      }));
      let metrics;
      try {
        const stat = fs.statSync(config.monitorMetricsPath);
        if (stat.size <= 262144) metrics = JSON.parse(fs.readFileSync(config.monitorMetricsPath, 'utf8'));
      } catch {}
      latest = [...sites, ...resourceChecks(metrics, now())];
      if (latest.find(c => c.key === 'host-data')?.ok) {
        hostDetails = [
          ...peakLines(metrics, now()),
          `Диск: чтение ${rate(metrics.disk?.readBytesPerSecond)} · запись ${rate(metrics.disk?.writeBytesPerSecond)} МиБ/с`,
          `Сеть: ↓ ${rate(metrics.network?.rxBytesPerSecond)} · ↑ ${rate(metrics.network?.txBytesPerSecond)} МиБ/с`,
          `VPS · ${metrics.cpu?.cores ?? '—'} ядер · аптайм ${Number.isFinite(metrics.uptime) ? Math.floor(metrics.uptime / 3600) + ' ч' : '—'} · замер ${clock(metrics.sampledAt)}`,
        ];
        if (Number.isFinite(state.hostUptime) && metrics.uptime + 60 < state.hostUptime) {
          if (await deliver('🔄 Обнаружена перезагрузка VPS. Проверки сайтов и ресурсов возобновлены.')) state.hostUptime = metrics.uptime;
        } else state.hostUptime = metrics.uptime;
      } else hostDetails = [];
      for (const c of latest) {
        const v = state.checks[c.key] ||= { failures: 0, successes: 0, alerted: false, lastAlert: 0 };
        v.failures = c.ok ? 0 : v.failures + 1;
        v.successes = c.ok ? v.successes + 1 : 0;
        // Confirm both failure and recovery; repeat a persistent incident hourly.
        if (!c.ok && v.failures >= (['cpu', 'ram', 'swap'].includes(c.key) ? 3 : 2) &&
            (!v.alerted || now() - v.lastAlert >= HOUR)) {
          if (await deliver(`🚨 ${c.label}: ${c.detail}\nПроблема подтверждена повторными проверками.`)) {
            v.alerted = true; v.lastAlert = now(); save();
          }
        } else if (c.ok && v.alerted && v.successes >= 2) {
          if (await deliver(`✅ Восстановление — ${c.label}: ${c.detail}`)) { v.alerted = false; save(); }
        }
      }
      const hourly = !state.lastSummary || now() - state.lastSummary >= HOUR;
      const refresh = !force && !state.summaryPending && !!state.summaryMessage?.id && !!bot.editMessageText;
      if (refresh || force || hourly || state.summaryPending || state.summaryVersion !== 7) {
        await publishSummary(refresh);
        state.summaryVersion = 7;
        if (hourly) {
          state.lastSummary = now();
          for (const v of Object.values(state.errors)) v.count = 0;
        }
      }
      save();
    } finally { busy = false; }
  }

  // Categories are fixed by the caller. Never forward raw exceptions or tokens.
  async function recordError(category) {
    const v = state.errors[category] ||= { count: 0, lastAlert: 0 };
    v.count++; save();
    if (!v.lastAlert || now() - v.lastAlert >= 15 * 60000) {
      if (await deliver(`⚠️ Ошибка бота: ${category}.\nПовторы объединяются; подробности доступны в серверном журнале.`)) {
        v.lastAlert = now(); save();
        if (latest.length) await publishSummary();
      }
    }
  }

  async function onMessage(msg) {
    if (msg?.chat?.type !== 'private' || msg.chat.id !== msg.from?.id ||
        !/^\/(monitor|server)(?:@\w+)?\s*$/i.test(msg.text || '')) return;
    // Explicit numeric ID takes precedence. A first-time username claim is
    // pinned persistently; later username changes cannot redirect alerts.
    const authorized = chatId()
      ? String(msg.from.id) === String(chatId())
      : msg.from.username?.toLowerCase() === config.monitorUsername.toLowerCase();
    if (!authorized) return;
    if (!chatId()) { state.chatId = String(msg.from.id); save(); }
    try {
      await serialize(() => tick(true));
    } catch { console.error('[MONITOR] Status delivery failed'); }
  }
  function start() {
    bot.on('message', onMessage);
    const loop = async () => {
      const started = Date.now();
      try { await serialize(tick); } catch { console.error('[MONITOR] Check or delivery failed; will retry'); }
      setTimeout(loop, Math.max(1000, 60000 - (Date.now() - started))).unref();
    };
    loop();
  }
  return {
    tick: () => serialize(tick),
    reportError: category => serialize(() => recordError(category)),
    afterBookmarks: id => String(id) === String(chatId()) ? serialize(async () => {
      if (latest.length) await publishSummary();
    }) : undefined,
    onMessage, start, summary,
  };
}
module.exports = { createMonitor, resourceChecks, probe, activityTable, yesterdayMoscow };
