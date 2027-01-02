"""Check the public discovery path from homepage to every answer using raw HTML."""
import json
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'https://quixo.homes'
LIVE = '--live' in sys.argv


def read(path):
    if LIVE:
        req = Request(ORIGIN + path, headers={'User-Agent': 'QuixoHomes-Marketing-Release/1.0'})
        with urlopen(req, timeout=15) as response:
            assert response.status == 200 and urlsplit(response.geturl()).netloc == 'quixo.homes', path
            assert 'noindex' not in response.headers.get('X-Robots-Tag', '').lower() or path.startswith(('/lk/', '/bn/')), path
            return response.read().decode('utf-8')
    return (ROOT / 'marketing' / path.lstrip('/') / 'index.html').read_text() if path.endswith('/') else (ROOT / 'marketing' / path.lstrip('/')).read_text()


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.ids, self.links, self.canonicals, self.meta, self.titles = [], set(), [], {}, []
        self.start_titles = self.h1_count = 0
        self.markets = []
        self.notice_before_sections = False
        self.seen_section = False
        self.feed(read(path))

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == 'aside' and values.get('class') == 'lease-notice':
            self.notice_before_sections = not self.seen_section
        if tag == 'section':
            self.seen_section = True
            if 'data-lease-market' in values:
                self.markets.append(values['data-lease-market'])
        if 'id' in values:
            self.ids.append(values['id'])
        if tag == 'a':
            self.links.add(values.get('href'))
        if tag == 'link' and values.get('rel') == 'canonical':
            self.canonicals.append(values.get('href'))
        if tag == 'meta':
            self.meta[values.get('name')] = values.get('content')
        if tag == 'h1':
            self.h1_count += 1
        if tag == 'title':
            self.start_titles += 1

    def handle_data(self, data):
        if self.start_titles:
            self.titles.append(data.strip())

    def handle_endtag(self, tag):
        if tag == 'title':
            self.start_titles = 0


catalog = json.loads((ROOT / 'scripts/rental-guide-content.json').read_text())
expected = {'/', '/guides/'} | {'/guides/' + g['slug'] + '/' for g in catalog['guides']}
lease_slugs = ('home-lease-checklist', 'lease-signing-and-stamp-duty')
expected.update('/guides/' + slug + '/' for slug in lease_slugs)
xml = ElementTree.fromstring(read('/sitemap.xml'))
listed = [node.text for node in xml.findall('{*}url/{*}loc')]
assert sorted(listed) == sorted(ORIGIN + path for path in expected), 'Unexpected sitemap contents'
pages = {path: Page(path) for path in expected}
for path, page in pages.items():
    assert page.canonicals == [ORIGIN + path] and page.h1_count == 1, path
    assert page.meta['robots'] == 'index,follow' and page.meta['description'] and len(page.titles) == 1, path
    assert len(page.ids) == len(set(page.ids)), path
assert len({p.titles[0] for p in pages.values()}) == len(expected)
assert len({p.meta['description'] for p in pages.values()}) == len(expected)
assert '/guides/' in pages['/'].links
for topic in catalog['renter'] + catalog['owner']:
    path = '/guides/' + topic['guide'] + '/'
    href = path + '#' + topic['id']
    assert path in pages['/guides/'].links and href in pages['/guides/'].links and href in pages['/'].links, href
    assert topic['id'] in pages[path].ids, href

# A renter or owner entering Sri Lanka can follow every topic without
# JavaScript, with that market's search and owner links on the answer page.
for market in ('lk',):
    prefix = '/' + market
    assert prefix + '/' in pages['/'].links
    home = Page(prefix + '/')
    index = Page(prefix + '/guides/')
    regional_guides = {}
    for topic in catalog['renter'] + catalog['owner']:
        canonical = '/guides/' + topic['guide'] + '/'
        path = prefix + canonical
        link = path + '#' + topic['id']
        assert link in home.links and link in index.links, link
        if path not in regional_guides:
            regional_guides[path] = Page(path)
        guide = regional_guides[path]
        assert guide.canonicals == [ORIGIN + canonical] and topic['id'] in guide.ids, path
        assert {prefix + '/search/', prefix + '/owners/'} <= guide.links, path
        assert not any(a.startswith('/bn/' if market == 'lk' else '/lk/') for a in guide.links), path

# Check the language entry links and raw HTML answers, including on the live host.
for market, language in [('lk', 'si'), ('lk', 'ta')]:
    prefix = f'/{market}/{language}/'
    assert prefix in pages['/'].links, prefix
    localized_home = Page(prefix)
    assert localized_home.h1_count == 1 and prefix+'search/' in localized_home.links, prefix
    for topic in catalog['renter'] + catalog['owner']:
        href = prefix + 'guides/' + topic['guide'] + '/#' + topic['id']
        assert href in localized_home.links, href
    assert 'rent-within-budget' in Page(prefix+'guides/finding-a-rental/').ids

# A language switch, direct visit or no-script visit must retain the disclaimer
# and show only the appropriate country's formalities and official sources.
for prefix in ('/', '/lk/', '/lk/si/', '/lk/ta/'):
    root = prefix + 'guides/'
    directory = pages[root] if prefix == '/' else Page(root)
    existing = Page(root + 'lease-agreements-and-renewals/')
    assert existing.notice_before_sections, root
    markets = ['lk']
    for slug in lease_slugs:
        path = root + slug + '/'
        assert path in directory.links and path in existing.links, path
        article = pages[path] if prefix == '/' else Page(path)
        assert article.h1_count == 1 and article.notice_before_sections, path
        assert root in article.links and root + next(s for s in lease_slugs if s != slug) + '/' in article.links, path
        if prefix != '/':
            assert article.meta['robots'] == 'noindex,nofollow', path
        if slug == 'lease-signing-and-stamp-duty':
            assert article.markets == markets, path
            for code, domain in [('lk', 'www.ird.gov.lk'), ('bn', 'www.mof.gov.bn')]:
                assert any(urlsplit(link).hostname == domain for link in article.links) == (code in markets), path

# All entry points must work without script, including the signed-out path.
for prefix in ('/', '/lk/', '/lk/si/', '/lk/ta/'):
    for route in (('', 'guides/') if prefix == '/' else ('', 'owners/', 'search/', 'property/', 'how-it-works/', 'guides/')):
        html = read(prefix + route)
        assert all(word not in html.lower() for word in ('/bn/', 'brunei', 'country=bn', 'ownercountry=bn')), prefix + route
        for task in ('find', 'join'):
            suffix = '-si' if prefix == '/lk/si/' else ''
            assert f'href="https://app.quixo.homes/login?broker={task}{suffix}"' in html, prefix + route
for prefix in ('/bn/', '/bn/ms/'):
    for route in ('', 'search/', 'property/', 'owners/', 'guides/lease-signing-and-stamp-duty/'):
        old = Page(prefix + route)
        assert old.meta['robots'] == 'noindex,nofollow'
        assert old.links == {'https://app.quixo.homes/login', '/lk/'}, prefix + route

robots = read('/robots.txt')
groups = robots.strip().split('\n\n')
assert 'User-agent: Googlebot\nUser-agent: OAI-SearchBot\n' in groups[0]
assert set(groups[0].splitlines()[2:]) == {
    'Allow: /$', 'Allow: /guides/', 'Allow: /styles.css$', 'Allow: /review.css$',
    'Allow: /assets/', 'Allow: /sitemap.xml$', 'Allow: /favicon.ico$', 'Disallow: /'
}
assert groups[1:] == ['User-agent: *\nDisallow: /', 'Sitemap: ' + ORIGIN + '/sitemap.xml']
for path in ['/lk/search/', '/bn/property/']:
    assert Page(path).meta['robots'] == 'noindex,nofollow', path
print(f'Verified {len(pages)} canonical pages and all {len(catalog["renter"]) + len(catalog["owner"])} question links.')
