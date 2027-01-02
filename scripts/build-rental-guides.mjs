import fs from 'node:fs';
import { leaseGuides, leaseSlugs, existingLeaseGuide } from './market-languages/lease-guides.mjs';
import { languageNav } from './market-languages/build.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../marketing/', import.meta.url));
const catalog = JSON.parse(fs.readFileSync(new URL('./rental-guide-content.json', import.meta.url), 'utf8'));
const { guides, renter, owner } = catalog;
const site = 'https://quixo.homes';
const roles = { renter: 'For renters', owner: 'For owners and managers' };
const escapeHtml = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const markets = { lk: 'Sri Lanka' };
const guidePath = (slug, market = '') => (market ? '/' + market : '') + '/guides/' + (slug ? slug + '/' : '');
const questionPath = (topic, market) => guidePath(topic.guide, market) + '#' + topic.id;
const check = process.argv.includes('--check');

function output(file, contents) {
  const target = path.join(root, file);
  if (check) {
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== contents) {
      throw new Error('Run node scripts/build-rental-guides.mjs to refresh ' + file);
    }
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
}

function document(title, description, url, body, market) {
  const home = market ? '/' + market + '/' : '/';
  return `<!doctype html>
<html lang="${market ? 'en-' + market.toUpperCase() : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | Quixo Homes</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${site}${url}">
<meta name="robots" content="${market ? 'noindex,nofollow' : 'index,follow'}"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/assets/rental-guides.css"><script type="module" src="/assets/rental-market.mjs"></script><link rel="stylesheet" href="/assets/market-languages.css"></head>
<body data-site="quixo-homes-marketing"><a class="skip" href="#main">Skip to content</a>
<header class="site-header guide-header"><div class="container header-inner"><a class="brand" href="${home}" aria-label="Quixo Homes home"><img class="approved-wordmark" src="/assets/quixo-homes-primary.svg" width="993" height="194" alt="Quixo Homes"></a><nav class="guide-nav" aria-label="Main navigation"><a href="${guidePath('', market)}">Rental guides</a><a class="signin" href="https://app.quixo.homes/login">Sign in</a></nav></div></header>
${market ? languageNav(market, 'en', url.slice(1)) : ''}
<nav class="broker-entry container" aria-label="Rental brokers"><a href="https://app.quixo.homes/login?broker=find">Find a Broker</a><a href="https://app.quixo.homes/login?broker=join">Join as a Broker</a></nav>
<main id="main" class="guide-content">${body}</main>
<footer class="footer"><div class="container footer-flex"><a href="${home}">Quixo Homes</a><nav aria-label="Legal"><a href="/terms/">Terms of service</a> · <a href="/privacy/">Privacy notice</a></nav></div></footer></body></html>
`;
}

function marketLink(role, market) {
  const owner = role === 'owner';
  return `<a class="journey-primary" href="/${market}/${owner ? 'owners' : 'search'}/">${owner ? 'List or manage a property' : 'Find a rental'}</a>`;
}

function carousel(role, market) {
  const topics = catalog[role];
  const slides = topics.map((t, i) => `<li${i ? ' hidden' : ''}><p class="journey-label">${escapeHtml(t.label)}</p><h3>${escapeHtml(t.question)}</h3><p>${escapeHtml(t.answer)}</p><a class="guide-link" href="${questionPath(t, market)}">Read the guide<span class="sr-only"> · ${escapeHtml(t.question)}</span></a></li>`).join('\n');
  return `<section class="journey-card" id="for-${role}s" aria-labelledby="${role}-title" data-carousel>
<header><h2 id="${role}-title">${role === 'owner' ? 'Owners &amp; managers' : 'Renters'}</h2>
<div class="journey-pager" hidden><button type="button" data-rotation data-role="${role}" aria-label="Pause ${role} topics">Pause</button><button type="button" data-step="-1" aria-label="Previous ${role} topic">←</button><span data-count>1 of ${topics.length}</span><button type="button" data-step="1" aria-label="Next ${role} topic">→</button></div></header>
<ul class="journey-slides" aria-live="polite">${slides}</ul>
<div class="journey-card-actions">${marketLink(role, market || 'lk')}<a class="journey-all" href="${guidePath('', market)}#${role}">All ${role} topics</a></div></section>`;
}

const placeholder = /<!-- rental carousels -->[\s\S]*?<!-- end rental carousels -->/;
for (const market of ['', ...Object.keys(markets)]) {
  const countryHome = market ? '/' + market + '/' : '/';
  const leases = leaseGuides('lk', 'en', countryHome);
  const file = countryHome + 'index.html';
  const home = fs.readFileSync(path.join(root, file), 'utf8');
  if (!placeholder.test(home)) {throw new Error('Missing carousel markers in ' + file);}
  output(file, home.replace(placeholder, () => `<!-- rental carousels -->
<div class="container journey-grid">${carousel('renter', market)}\n${carousel('owner', market)}</div>
<!-- end rental carousels -->`));

  const directory = Object.keys(roles).map(role => `<section id="${role}"><h2>${roles[role]}</h2>${guides.map(guide => {
    const topics = catalog[role].filter(t => t.guide === guide.slug);
    if (!topics.length) {return '';}
    const links = topics.map(t => `<li><a href="${questionPath(t, market)}">${escapeHtml(t.question)}</a></li>`).join('\n');
    return `<h3><a href="${guidePath(guide.slug, market)}">${escapeHtml(guide.title)}</a></h3><ul>${links}</ul>`;
  }).join('\n')}</section>`).join('\n');
  const guideIndex = guidePath('', market);
  const region = markets.lk;
  output(guideIndex + 'index.html', document('Rental guides for renters and property owners', 'Answers to questions about finding a rental, signing a lease, paying rent, reporting repairs and managing property in ' + region + '.', '/guides/', `
<h1>Rental guides</h1><p class="guide-intro">Find the answer for the part of renting you’re dealing with today.</p>
<nav class="guide-roles" aria-label="Choose your role"><a href="#renter">I’m renting</a><a href="#owner">I own or manage a property</a></nav>
${leases.links}
${directory}`, market));

  for (const entry of leases.pages) {
    output(guidePath(entry.slug, market) + 'index.html', document(entry.title, entry.description, guidePath(entry.slug), `
<nav aria-label="Breadcrumb"><a href="${countryHome}">Home</a> / <a href="${guideIndex}">Rental guides</a></nav>
${entry.body}
<p><a href="${guideIndex}">Browse all rental questions</a></p>`, market));
  }
  for (const guide of guides) {
    const sections = Object.keys(roles).map(role => {
      const topics = catalog[role].filter(t => t.guide === guide.slug);
      if (!topics.length) {return '';}
      return `<p class="guide-role">${roles[role]}</p>\n` + topics.map(t => `<section id="${t.id}"><h2>${escapeHtml(t.question)}</h2><p>${escapeHtml(t.answer)}</p></section>`).join('\n');
    }).join('\n');
    const actions = market ? marketLink('renter', market) + marketLink('owner', market)
      : marketLink('renter', 'lk') + marketLink('owner', 'lk');
    output(guidePath(guide.slug, market) + 'index.html', document(guide.title, guide.description.replace('Sri Lanka and Brunei', region), guidePath(guide.slug), `
<nav aria-label="Breadcrumb"><a href="${countryHome}">Home</a> / <a href="${guideIndex}">Rental guides</a></nav>
<h1>${escapeHtml(guide.title)}</h1><p class="guide-intro">${escapeHtml(guide.intro)}</p>
${guide.slug === existingLeaseGuide ? leases.disclaimer + leases.links : ''}${sections}<nav class="guide-next" aria-label="Rental actions">${actions}</nav><p><a href="${guideIndex}">Browse all rental questions</a></p>`, market));
  }
}
// Keep old bookmarks useful without opening a catalog, translating amounts or
// carrying listing IDs and query strings to a different country.
const retiredPage = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Existing customers | Quixo Homes</title>
<link rel="stylesheet" href="/styles.css"></head>
<body data-site="quixo-homes-marketing"><main class="container section"><h1>This page is no longer available</h1>
<p>Already use Quixo Homes? <a href="https://app.quixo.homes/login">Sign in to your account</a>.</p>
<p lang="ms">Sudah mempunyai akaun? <a href="https://app.quixo.homes/login">Log masuk</a>.</p>
<p><a href="/lk/">Browse rentals in Sri Lanka</a></p></main></body></html>
`;
for (const route of ['', 'search/', 'property/', 'how-it-works/', 'owners/', 'guides/',
  ...[...guides.map(g=>g.slug), ...leaseSlugs].map(slug=>'guides/'+slug+'/')]) {
  output('bn/'+route+'index.html',retiredPage);
}

const urls = ['/', '/guides/', ...guides.map(g => guidePath(g.slug)), ...leaseSlugs.map(slug => guidePath(slug))];
output('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  urls.map(url => '  <url><loc>' + site + url + '</loc></url>').join('\n') + '\n</urlset>\n');
const ids = new Set();
for (const { id, guide } of [...renter, ...owner]) {
  if (ids.has(id) || !guides.some(g => g.slug === guide) || !/^[a-z0-9-]+$/.test(id)) {
    throw new Error('Invalid topic ' + id);
  }
  ids.add(id);
}
console.log(`${ids.size} questions across ${guides.length} rental guides plus ${leaseSlugs.length} lease guides. ${urls.length} canonical pages.`);
