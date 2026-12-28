const DEFAULT_MILESTONES = [50, 100, 200, 500, 1000];

function chapterEvent(title, chapters, options = {}) {
  const numbers = [...new Set(chapters.map(c => Number(c.chapterNumber ?? c)).filter(n => Number.isFinite(n) && n > 0))].sort((a,b) => a-b);
  if (!numbers.length) throw new Error('Missing chapter number');
  const first = numbers[0], last = numbers.at(-1);
  const consecutive = numbers.every((n,i) => n === first+i);
  const label = numbers.length === 1 ? String(last) : consecutive ? first + '–' + last :
    numbers.length <= 3 ? numbers.join(', ') : numbers.length + ' новых';
  const base = {numbers, label, count:numbers.length,free:options.highlight === 'went_free'};
  if (options.newTitle) return {...base, kind:'debut'};
  const published = (Array.isArray(title.chapters) ? title.chapters : [])
    .filter(c => c.isPublished === true && Number.isFinite(c.chapterNumber));
  const latest = published.reduce((n,c) => Math.max(n,c.chapterNumber),0);
  const historyKnown = published.length > 0 && published.length === title.chapters.length &&
    published.length >= Number(title.totalChapters || 0);
  const isRelease = !options.hidden && options.highlight !== 'went_free';
  if (isRelease && title.status === 'completed' && historyKnown && last === latest) {
    return {...base,kind:'finale',last};
  }
  const milestone = numbers.findLast(n => (options.milestones || DEFAULT_MILESTONES).includes(n));
  if (milestone && isRelease) return {...base,kind:'milestone',milestone};
  if (isRelease && historyKnown && latest === last) {
    const current = published.find(c => c.chapterNumber === first);
    const previous = published.filter(c => c.chapterNumber < first);
    // Ignore backfilled chapters when a newer number already existed before this release.
    const firstTime = Date.parse(current?.releaseDate);
    const alreadyAhead = published.some(c => c.chapterNumber > first && Date.parse(c.releaseDate) < firstTime);
    const day = 86400000;
    const days = Math.floor((firstTime -
      previous.reduce((t,c) => Math.max(t,Date.parse(c.releaseDate)), -Infinity)) / day);
    if (!alreadyAhead && previous.length && Number.isFinite(days) && days >= 30) return {...base,kind:'return',days};
  }
  if (numbers.length > 1) return {...base,kind:'batch'};
  if (isRelease && Number(title.views) >= 10000) return {...base,kind:'popular'};
  return {...base,kind:'single'};
}

module.exports = {chapterEvent};
