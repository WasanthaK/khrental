import fs from 'node:fs';

const copy = JSON.parse(fs.readFileSync(new URL('./lease-guides.json', import.meta.url), 'utf8'));
const esc = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const sources = {
  lk: [
    ['Prevention of Frauds (Amendment) Act 2024, section 2 (PDF)', 'https://www.documents.gov.lk/view/acts/2024/1/04-2024_E.pdf'],
    ['Notaries Ordinance, section 31(8) (PDF)', 'https://rgd.gov.lk/web/images/ActsPDF/notary/Notaries-English.pdf'],
    ['Registrar General’s Department — Notary directory', 'https://rgd.gov.lk/web/index.php?Itemid=335&lang=en&option=com_districts&view=districts'],
    ['Inland Revenue — Stamp duty and payment evidence', 'https://www.ird.gov.lk/en/type%20of%20taxes/sitepages/stampduty.aspx?menuid=1207'],
    ['Gazette 2429/39 — Lease duty, item 9 (PDF)', 'https://www.ird.gov.lk/en/publications/Gazette_Documents/2025_2429-39_E.pdf'],
    ['Registrar General’s Department — Registered title transactions', 'https://rgd.gov.lk/web/index.php/en/services/document-land-registration/title/transactions']
  ],
  bn: [
    ['Ministry of Finance — Stamp duty, exemptions and timing', 'https://www.mof.gov.bn/div_revenue_typesoftaxes_stampduty/'],
    ['Land Department — Land Code, sections 23 and 27 (PDF)', 'https://www.land.gov.bn/wp-content/uploads/2026/02/Chapter-40.pdf']
  ]
};

export const leaseSlugs = ['home-lease-checklist', 'lease-signing-and-stamp-duty'];
export const existingLeaseGuide = 'lease-agreements-and-renewals';

// Keep legal guidance off carousel snippets. Each full guide opens with its own notice.
export function leaseGuides(market, language, home) {
  const c = copy[language];
  const disclaimer = `<aside class="lease-notice" role="note"><strong>${esc(c.label)}</strong> ${esc(c.disclaimer)}</aside>`;
  const link = slug => `<a href="${home}guides/${slug}/">${esc(c[slug].title)}</a>`;
  const links = `<nav class="lease-links" aria-label="${esc(c.heading)}"><strong>${esc(c.heading)}</strong><ul>${leaseSlugs.map(s => '<li>' + link(s) + '</li>').join('')}</ul></nav>`;
  const sections = entries => entries.map(([title, ...lines]) =>
    `<section><h2>${esc(title)}</h2>${lines.map(line => '<p>' + esc(line) + '</p>').join('')}</section>`
  ).join('\n');
  const country = key => {
    const places = c[key];
    const refs = sources[key].map(([name,url]) => `<li><a lang="en" href="${esc(url)}">${esc(name)}</a></li>`).join('');
    return `<section data-lease-market="${key}"><h2>${esc(places.title)}</h2>${places.entries.map(([title, ...lines]) =>
      `<h3>${esc(title)}</h3>${lines.map(line => '<p>' + esc(line) + '</p>').join('')}`
    ).join('\n')}<h3>${esc(c.sources)}</h3><ul>${refs}</ul></section>`;
  };
  const pages = leaseSlugs.map(slug => {
    const article = c[slug];
    const localRules = slug === 'lease-signing-and-stamp-duty' ? (market ? country(market) : country('lk') + country('bn')) : '';
    const body = `<h1>${esc(article.title)}</h1>
${disclaimer}
<p class="lease-date"><time datetime="2026-12-18">${esc(c.date)}</time></p>
<p class="guide-intro">${esc(article.intro)}</p>
${sections(article.entries)}
${localRules}
<nav class="lease-links" aria-label="${esc(c.heading)}">${link(leaseSlugs.find(s => s !== slug))}</nav>`;
    return {slug, title: article.title, description: article.intro, body};
  });
  return {pages, links, disclaimer};
}
