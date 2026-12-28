// The public home feed contains just one row per title. Check the episode
// list on changes so batch uploads don't hide the other playable episodes.
function batchFor(row, episodes, seen, since) {
  const slug = row.titleSlug;
  const fresh = new Set();
  for (const ep of episodes) {
    const n = Number(ep.number);
    if (!Number.isFinite(n) || n <= 0 || ep.isPublished === false || !ep.sources?.length) continue;
    if (seen[slug + ':' + n]) continue;
    if (n === Number(row.episodeNumber) || (since && Date.parse(ep.updatedAt || ep.createdAt) >= since)) fresh.add(n);
  }
  return [...fresh].sort((a,b) => a-b);
}

async function newEpisodes(row, state, apiUrl, request = fetch) {
  const seen = state.notifiedAnimeEpisodes;
  const since = state.animeScannedAt;
  const current = Number(row.episodeNumber);
  const key = row.titleSlug + ':' + current;
  const updated = Date.parse(row.updatedAt);
  if (since && updated < since) return [];
  if (seen[key] && (!since || !Number.isFinite(updated))) return [];
  const response = await request(apiUrl + '/anime/' + encodeURIComponent(row.titleSlug), {
    signal: AbortSignal.timeout(15000), headers: { accept: 'application/json' },
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error('Episode list HTTP ' + response.status);
  const payload = await response.json();
  const title = payload.data ?? payload;
  if (!Array.isArray(title.episodes)) throw new Error('Invalid public episode list');
  if (title.isPublished === false || title.isCopyrightRestricted) return [];
  return batchFor(row, title.episodes, seen, since);
}

function episodeLabel(numbers) {
  const groups = [];
  for (const n of numbers) {
    const last = groups.at(-1);
    if (last && last[1] + 1 === n) last[1] = n;
    else groups.push([n,n]);
  }
  const compact = groups.map(([a,b]) => a === b ? String(a) : a + '–' + b);
  return compact.length <= 6 ? compact.join(', ') : compact.slice(0,5).join(', ') + '…';
}
module.exports = { newEpisodes, episodeLabel };
