import fs from 'node:fs';
import { leaseGuides, existingLeaseGuide } from './lease-guides.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('.', import.meta.url));
const languages = { en:'English', si:'සිංහල', ta:'தமிழ்', ms:'Bahasa Melayu' };
const choices = { lk:['en','si','ta'] };
const columns = ['si','ta','ms'];
const guideNames = {
  'finding-a-rental':'Rental search and listings', 'viewings-applications-and-offers':'Viewings and applications',
  'lease-agreements-and-renewals':'Agreements and renewals', 'rent-payments-and-receipts':'Rent payments and receipts',
  'rental-income-and-tax-records':'Rental income records', 'rental-repairs-and-maintenance':'Repairs and maintenance',
  'utility-bills-and-meter-readings':'Utilities and meter readings', 'move-in-deposits-and-move-out':'Deposits and handovers'
};
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const base = (market, language) => '/' + market + '/' + (language === 'en' ? '' : language + '/');

function rows(file, size) {
  const lines = fs.readFileSync(path.join(source,file),'utf8').trimEnd().split(/\r?\n/).slice(1);
  const entries = lines.map(line => line.split('\t'));
  if (entries.some(row=>row.length!==size || row.some(field=>!field.trim())) || new Set(entries.map(row=>row[0])).size!==entries.length) {
    throw new Error('Missing or duplicate translation in '+file);
  }
  return entries;
}
const ui = rows('ui.tsv',4);
const topics = new Map(rows('topics.tsv',7).map(([id,...translations])=>[id,translations]));

export function languageNav(market, language, page) {
  const label = language === 'en' ? 'Language' : ui.find(row=>row[0]==='Choose your language')[1+columns.indexOf(language)];
  return `<nav class="market-languages" aria-label="${label}"><div class="container">${choices[market].map(code=>
    `<a data-language="${code}" lang="${code}" hreflang="${code}" ${code===language?'aria-current="page" ':''}href="${base(market,code)}${page}">${languages[code]}</a>`).join('')}</div></nav>`;
}

export function buildMarketLanguages(root, catalog, output) {
  const ids = [...catalog.renter,...catalog.owner].map(t=>t.id);
  if (topics.size!==ids.length || ids.some(id=>!topics.has(id))) {throw new Error('Translate every rental question in topics.tsv');}
  for (const [market, codes] of Object.entries(choices)) {
    for (const lang of codes.filter(code=>code!=='en')) {
      const n=columns.indexOf(lang);
      const strings=Object.fromEntries(ui.map(([key,...values])=>[key,values[n]]));
      const t=key=>{ if (!(key in strings)) {throw new Error('Missing interface translation: '+key);} return esc(strings[key]); };
      const region = 'Sri Lanka', currency='LKR';
      delete strings.Brunei;
      delete strings['Change country'];
      const locale=lang+'-'+market.toUpperCase(), home=base(market,lang);
      const url=route=>home+route;
      const link=(route,key)=>`<a href="${url(route)}">${t(key)}</a>`;
      const action=(route,key)=>`<a class="journey-primary" href="${url(route)}">${t(key)}</a>`;
      const qa=topic=>topics.get(topic.id).slice(2*n,2*n+2).map(esc);
      const guide=topic=>url('guides/'+topic.guide+'/#'+topic.id);
      const copy = JSON.stringify(strings).replaceAll('<','\\u003c');
      const page = (route, title, body, scripts=[], cls='') => {
        const broker = lang==='si'
          ? ['තැරැව්කරුවන්','තැරැව්කරුවෙකු සොයන්න','තැරැව්කරුවෙකු ලෙස එක්වන්න']
          : ['வாடகைத் தரகர்கள்','தரகரைத் தேடுங்கள்','தரகராக இணையுங்கள்'];
        const suffix = lang==='si' ? '-si' : '';
        output(home+route+'index.html', `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${typeof title === 'string' ? t(title) : esc(title.text)} · ${t(region)} | Quixo Homes</title>
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/review.css"><link rel="stylesheet" href="/assets/rental-guides.css"><link rel="stylesheet" href="/assets/market-languages.css">
<script type="module" src="/assets/rental-market.mjs"></script></head>
<body class="localized-market ${cls}" data-country="${market.toUpperCase()}" data-site="quixo-homes-marketing"><a class="skip" href="#main">${t('Skip to content')}</a>
<header class="site-header"><div class="container locale-header"><a class="brand" href="${home}"><img class="approved-wordmark" src="/assets/quixo-homes-primary.svg" alt="Quixo Homes" width="993" height="194"></a>
<a href="https://app.quixo.homes/login">${t('Sign in (English)')}</a></div></header>
${languageNav(market,lang,route)}
<nav class="broker-entry container" aria-label="${broker[0]}"><a href="https://app.quixo.homes/login?broker=find${suffix}">${broker[1]}</a><a href="https://app.quixo.homes/login?broker=join${suffix}">${broker[2]}</a></nav>
<main id="main">${body}</main>
<footer class="footer"><div class="container footer-flex">${link('','Home')}${link('guides/','Rental guides')}${link('how-it-works/#help','Help')}<a href="/terms/">${t('Terms of service (English)')}</a><a href="/privacy/">${t('Privacy notice (English)')}</a></div></footer>
${scripts.length?`<script type="application/json" id="market-copy">${copy}</script>`:''}
${scripts.map(file=>`<script type="module" src="/assets/${file}.mjs"></script>`).join('\n')}</body></html>\n`);
      };
      const carousel = role => {
        const list=catalog[role], owner=role==='owner', label=owner?'Owners & managers':'Renters';
        const counter=t('{n} of {total}').replace('{n}','1').replace('{total}',list.length);
        return `<section class="journey-card" id="for-${role}s" data-carousel aria-labelledby="${role}-title"><header><h2 id="${role}-title">${t(label)}</h2>
<div class="journey-pager" hidden><button type="button" data-rotation data-role="${role}">${t('Pause')}</button><button type="button" data-step="-1" aria-label="${t('Previous')}">←</button><span data-count>${counter}</span><button type="button" data-step="1" aria-label="${t('Next')}">→</button></div></header>
<ul class="journey-slides" aria-live="polite">${list.map((topic,i)=>{const [question,answer]=qa(topic);return `<li${i?' hidden':''}><p class="journey-label">${t(guideNames[topic.guide])}</p><h3>${question}</h3><p>${answer}</p><a class="guide-link" href="${guide(topic)}">${t('Read the guide')}<span class="sr-only"> · ${question}</span></a></li>`;}).join('\n')}</ul>
<div class="journey-card-actions">${action(owner?'owners/':'search/',owner?'List or manage a property':'Find a rental')}<a class="journey-all" href="${url('guides/#'+role)}">${t(owner?'All owner topics':'All renter topics')}</a></div></section>`;
      };
      const categories=[['residential','houses & apartments'],['retail','shops & retail'],['office','offices & workspaces']];
      const inventory = kind => {
        const sourceRoute=kind==='home'?'':kind+'/';
        const english=fs.readFileSync(path.join(root,market,sourceRoute,'index.html'),'utf8');
        const enabled=english.match(/data-public-listing-enabled="(true|false)"/)?.[1];
        if (!enabled) {throw new Error('Missing regional listing status: '+sourceRoute);}
        return `<section class="container section public-live-results" data-public-listing-market="${market.toUpperCase()}" data-public-listing-enabled="${enabled}" ${kind==='property'?'data-public-listing-detail':kind==='home'?'data-public-listing-limit="3"':''}><h2 data-public-listing-heading>${t(kind==='property'?'Property details':'Available registered rentals')}</h2><div class="cards" data-public-listing-cards aria-live="polite">${t('Loading available properties…')}</div></section>`;
      };
      const catalogScript='public-listing-client';
      page('','Long-term rentals',`<section class="hero home-hero journey-hero"><div class="container hero-inner"><p class="eyebrow">${t(region)} · ${t('Monthly rent')} (${currency})</p><h1>${t('Find your next rental.')}<br>${t('Manage the one you own.')}</h1></div></section>
<div class="container journey-grid">${carousel('renter')}${carousel('owner')}</div>
<section class="container market-categories"><h2>${t('Browse by property type')}</h2><div class="category-grid">${categories.map(([type,key])=>`<a href="${url('search/?type='+type)}"><b>${t(key)}</b></a>`).join('')}</div></section>${inventory('home')}`,['rental-carousel',catalogScript],'journey-home');
      page('search/','Find a rental',`<section class="container section locale-intro"><h1>${t('Find a rental')}</h1><nav class="search-tabs" aria-label="${t('Browse by property type')}">${link('search/','All')}${[['commercial','commercial properties'],...categories].map(([type,key])=>link('search/?type='+type,key)).join('')}</nav>
<form class="locale-filters" role="search" data-rental-filters><label>${t('Location or property name')}<input name="location" type="search" maxlength="100"></label><label>${t('Maximum monthly rent')} (${currency})<input name="maxRent" type="number" min="1" step="1"></label><button class="button primary" type="submit">${t('Apply filters')}</button><a data-clear-rental-filters href="${url('search/')}">${t('Clear filters')}</a></form><p data-rental-filter-status aria-live="polite"></p></section>${inventory('search')}`,[catalogScript]);
      page('property/','Property details',`<div class="container section locale-intro">${link('search/','Find a rental')}<h1>${t('Property details')}</h1></div>${inventory('property')}`,[catalogScript]);
      page('owners/','For property owners',`<section class="container section locale-intro"><h1>${t('For property owners')}</h1><p>${t('Owner introduction')}</p><div class="guide-roles"><a class="journey-primary" href="https://app.quixo.homes/owner-sign-up?country=${market.toUpperCase()}">${t('Create an owner account (English)')}</a><a href="https://app.quixo.homes/login?ownerCountry=${market.toUpperCase()}">${t('Sign in (English)')}</a></div><p>${link('guides/#owner','All owner topics')}</p></section>`);
      page('how-it-works/','How it works',`<section class="container section locale-intro"><h1>${t('How it works')}</h1><h2>${t('Renters')}</h2><p>${t('Renter introduction')}</p>${action('search/','Find a rental')}<h2>${t('For property owners')}</h2><p>${t('Owner introduction')}</p>${action('owners/','List or manage a property')}<h2 id="help">${t('Help')}</h2><a href="mailto:support@quixo.online">support@quixo.online</a></section>`);
      const roles=['renter','owner'];
      const leases = leaseGuides(market, lang, home);
      for (const entry of leases.pages) {
        page('guides/'+entry.slug+'/', {text:entry.title}, `<article class="guide-content">${link('guides/','Rental guides')}${entry.body}</article>`);
      }
      page('guides/','Rental guides',`<div class="guide-content"><h1>${t('Rental guides')}</h1><nav class="guide-roles"><a href="#renter">${t('Renters')}</a><a href="#owner">${t('Owners & managers')}</a></nav>${leases.links}${roles.map(role=>`<section id="${role}"><h2>${t(role==='renter'?'Renters':'For property owners')}</h2><ul>${catalog[role].map(topic=>`<li><a href="${guide(topic)}">${qa(topic)[0]}</a></li>`).join('')}</ul></section>`).join('')}</div>`);
      for (const g of catalog.guides) {
        page('guides/'+g.slug+'/',guideNames[g.slug],`<article class="guide-content">${link('guides/','Rental guides')}<h1>${t(guideNames[g.slug])}</h1>${g.slug === existingLeaseGuide ? leases.disclaimer + leases.links : ''}${roles.flatMap(role=>catalog[role].filter(topic=>topic.guide===g.slug).map(topic=>{const [q,a]=qa(topic);return `<section id="${topic.id}"><h2>${q}</h2><p>${a}</p></section>`;})).join('')}<nav class="guide-next">${action('search/','Find a rental')}${action('owners/','List or manage a property')}</nav></article>`);
      }
    }
  }
}
