// Explicit URLs choose the language and market. A neutral return visit uses
// the previous choice. The language links also work with storage disabled.
const preference = 'quixo.homes.market';
const path = location.pathname;
const market = path.match(/^\/(lk)(?:\/|$)/)?.[1];
const allowed = { lk: ['si','ta'] };
const language = path.split('/')[2];
try {
  if (localStorage.getItem(preference) === 'bn') {
    localStorage.removeItem(preference);
    localStorage.removeItem(preference + '.bn');
  }
  if (market) {
    localStorage.setItem(preference, market);
    localStorage.setItem(preference + '.' + market, allowed[market].includes(language) ? language : 'en');
  } else if (!location.search && (path === '/' || path.startsWith('/guides/'))) {
    const saved = localStorage.getItem(preference);
    if (saved === 'lk' && !(path === '/' && location.hash === '#markets')) {
      const savedLanguage = localStorage.getItem(preference + '.' + saved);
      const prefix = '/' + saved + (allowed[saved].includes(savedLanguage) ? '/' + savedLanguage : '');
      location.replace(prefix + path + location.hash);
    }
  }
} catch {
  // Navigation remains available when storage is blocked.
}
for (const link of document.querySelectorAll('[data-language]')) {
  const target = new URL(link.href);
  const current = new URL(location.href);
  const keys = path.endsWith('/search/') ? ['type','location','maxRent'] : path.endsWith('/property/') ? ['id'] : [];
  for (const key of keys) {
    if (current.searchParams.has(key)) target.searchParams.set(key,current.searchParams.get(key));
  }
  target.hash = current.hash;
  link.href = target.pathname + target.search + target.hash;
}
