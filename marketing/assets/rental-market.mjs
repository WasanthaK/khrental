// Country URLs work independently of scripts and always take precedence over a saved choice.
const preference = 'quixo.homes.market';
const path = location.pathname;
const market = path.match(/^\/(lk|bn)(?:\/|$)/)?.[1];
try {
  if (market) {
    localStorage.setItem(preference, market);
  } else if (!location.search && (path === '/' || path.startsWith('/guides/'))) {
    const saved = localStorage.getItem(preference);
    // #markets explicitly opens the chooser, including when following a switch link.
    if ((saved === 'lk' || saved === 'bn') && !(path === '/' && location.hash === '#markets')) {
      location.replace('/' + saved + path + location.hash);
    }
  }
} catch {
  // Storage is optional. All country, search and guide links are ordinary anchors.
}
