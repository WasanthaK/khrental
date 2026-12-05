import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../marketing/', import.meta.url));
const catalog = JSON.parse(fs.readFileSync(new URL('./rental-guide-content.json', import.meta.url), 'utf8'));
const { guides, renter, owner } = catalog;
const site = 'https://quixo.homes';
const roles = { renter: 'For renters', owner: 'For owners and managers' };
const escapeHtml = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const guidePath = slug => '/guides/' + slug + '/';
const questionPath = topic => guidePath(topic.guide) + '#' + topic.id;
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

function document(title, description, url, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | Quixo Homes</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${site}${url}">
<meta name="robots" content="index,follow"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/assets/rental-guides.css"></head>
<body data-site="quixo-homes-marketing"><a class="skip" href="#main">Skip to content</a>
<header class="site-header"><div class="container header-inner"><a class="brand" href="/" aria-label="Quixo Homes home"><img class="approved-wordmark" src="/assets/quixo-homes-primary.svg" width="993" height="194" alt="Quixo Homes"></a><nav class="guide-nav" aria-label="Main navigation"><a href="/guides/">Rental guides</a><a class="signin" href="https://app.quixo.homes/login">Sign in</a></nav></div></header>
<main id="main" class="guide-content">${body}</main>
<footer class="footer"><div class="container footer-flex"><a href="/">Quixo Homes</a><nav aria-label="Legal"><a href="/terms/">Terms of service</a> · <a href="/privacy/">Privacy notice</a></nav></div></footer></body></html>
`;
}

function marketLinks(role) {
  const route = role === 'owner' ? 'owners' : 'search';
  const label = role === 'owner' ? 'List or manage a property' : 'Find a rental';
  return `<details class="journey-action"><summary>${label}</summary><div><a href="/lk/${route}/">Sri Lanka</a><a href="/bn/${route}/">Brunei</a></div></details>`;
}

function carousel(role) {
  const topics = catalog[role];
  const slides = topics.map((t, i) => `<li${i ? ' hidden' : ''}><p class="journey-label">${escapeHtml(t.label)}</p><h3>${escapeHtml(t.question)}</h3><p>${escapeHtml(t.answer)}</p><a class="guide-link" href="${questionPath(t)}">Read the guide<span class="sr-only"> · ${escapeHtml(t.question)}</span></a></li>`).join('\n');
  return `<section class="journey-card" id="for-${role}s" aria-labelledby="${role}-title" data-carousel>
<header><h2 id="${role}-title">${role === 'owner' ? 'Owners &amp; managers' : 'Renters'}</h2>
<div class="journey-pager" hidden><button type="button" data-step="-1" aria-label="Previous ${role} topic">←</button><span data-count>1 of ${topics.length}</span><button type="button" data-step="1" aria-label="Next ${role} topic">→</button></div></header>
<ul class="journey-slides" aria-live="polite">${slides}</ul>
<div class="journey-card-actions">${marketLinks(role)}<a class="journey-all" href="/guides/#${role}">All ${role} topics</a></div></section>`;
}

const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const placeholder = /<!-- rental carousels -->[\s\S]*?<!-- end rental carousels -->/;
if (!placeholder.test(home)) {
  throw new Error('Homepage carousel markers are missing');
}
output('index.html', home.replace(placeholder, () => `<!-- rental carousels -->
<div class="container journey-grid">${carousel('renter')}\n${carousel('owner')}</div>
<!-- end rental carousels -->`));

const directory = Object.keys(roles).map(role => `<section id="${role}"><h2>${roles[role]}</h2>${guides.map(guide => {
  const topics = catalog[role].filter(t => t.guide === guide.slug);
  if (!topics.length) { return ''; }
  const links = topics.map(t => `<li><a href="${questionPath(t)}">${escapeHtml(t.question)}</a></li>`).join('\n');
  return `<h3><a href="${guidePath(guide.slug)}">${escapeHtml(guide.title)}</a></h3><ul>${links}</ul>`;
}).join('\n')}</section>`).join('\n');
output('guides/index.html', document('Rental guides for renters and property owners', 'Answers to questions about finding a rental, signing a lease, paying rent, reporting repairs and managing property in Sri Lanka and Brunei.', '/guides/', `
<h1>Rental guides</h1><p class="guide-intro">Find the answer for the part of renting you’re dealing with today.</p>
<nav class="guide-roles" aria-label="Choose your role"><a href="#renter">I’m renting</a><a href="#owner">I own or manage a property</a></nav>
${directory}`));

for (const guide of guides) {
  const sections = Object.keys(roles).map(role => {
    const topics = catalog[role].filter(t => t.guide === guide.slug);
    if (!topics.length) { return ''; }
    return `<p class="guide-role">${roles[role]}</p>\n` + topics.map(t => `<section id="${t.id}"><h2>${escapeHtml(t.question)}</h2><p>${escapeHtml(t.answer)}</p></section>`).join('\n');
  }).join('\n');
  const more = guide.slug === 'finding-a-rental'
    ? '<nav class="guide-roles" aria-label="Browse rentals by country"><a href="/lk/search/">Sri Lanka rentals · LKR</a><a href="/bn/search/">Brunei rentals · BND</a></nav>' : '';
  output(guidePath(guide.slug) + 'index.html', document(guide.title, guide.description, guidePath(guide.slug), `
<nav aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/guides/">Rental guides</a></nav>
<h1>${escapeHtml(guide.title)}</h1><p class="guide-intro">${escapeHtml(guide.intro)}</p>${more}
${sections}<aside class="guide-next" aria-label="Use Quixo Homes in your country">
${marketLinks('renter')}${marketLinks('owner')}</aside><p><a href="/guides/">Browse all rental questions</a></p>`));
}
const urls = ['/', '/guides/', ...guides.map(g => guidePath(g.slug))];
output('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  urls.map(url => '  <url><loc>' + site + url + '</loc></url>').join('\n') + '\n</urlset>\n');
const ids = new Set();
for (const { id, guide } of [...renter, ...owner]) {
  if (ids.has(id) || !guides.some(g => g.slug === guide) || !/^[a-z0-9-]+$/.test(id)) {
    throw new Error('Invalid topic ' + id);
  }
  ids.add(id);
}
console.log(`${ids.size} questions across ${guides.length} rental guides. ${urls.length} canonical pages.`);
