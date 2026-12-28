function absoluteMediaUrl(value) {
  if (value && typeof value === 'object') {
    value = value.imageUrl || value.image_url || value.url || value.src;
  }
  if (!value || typeof value !== 'string') return null;
  const mediaOrigin = process.env.MEDIA_BASE_URL?.replace(/\/$/, "") || 'https://cdn.tomilo-lib.ru';
  const normalizeKey = (pathname) => pathname
    .replace(/^\/(?:api\/)?/, '/')
    .replace(/^\/uploads\/?/, '/')
    .replace(/^\/tomilolib\/?/, '/');
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.pathname.startsWith("/api/shop/images/")) return value;
      if (/(^|\.)tomilo-lib\.ru$/i.test(url.hostname)
        || /(^|\.)s3\.(?:regru\.cloud|regcloud\.ru)$/i.test(url.hostname)) {
        url.pathname = normalizeKey(url.pathname);
        url.hostname = new URL(mediaOrigin).hostname;
        url.protocol = new URL(mediaOrigin).protocol;
        url.port = new URL(mediaOrigin).port;
        return url.toString();
      }
      return value;
    } catch (_) {
      return value;
    }
  }
  return `${mediaOrigin}${normalizeKey("/" + value.replace(/^\/+/, ""))}`;
}

function mediaCandidates(value) {
  if (Buffer.isBuffer(value)) return [value];
  const raw = typeof value === 'object' && value
    ? value.imageUrl || value.image_url || value.url || value.src : value;
  const urls = new Set([absoluteMediaUrl(raw)]);
  if (typeof raw === 'string' && /^https?:\/\//i.test(raw)) {
    urls.add(raw);
    try {
      const url = new URL(raw);
      if (url.pathname.startsWith('/api/shop/images/asset/')) {
        url.searchParams.delete('w');
        urls.add(url.href);
      }
    } catch {}
  }
  return [...urls].filter(Boolean);
}

module.exports = { absoluteMediaUrl, mediaCandidates };
