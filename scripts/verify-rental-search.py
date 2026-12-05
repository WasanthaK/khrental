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
        self.feed(read(path))

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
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

# A renter or owner entering either market can follow every topic without
# JavaScript, with that market's search and owner links on the answer page.
for market in ('lk', 'bn'):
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
for market, language in [('lk', 'si'), ('lk', 'ta'), ('bn', 'ms')]:
    prefix = f'/{market}/{language}/'
    assert prefix in pages['/'].links, prefix
    localized_home = Page(prefix)
    assert localized_home.h1_count == 1 and prefix+'search/' in localized_home.links, prefix
    for topic in catalog['renter'] + catalog['owner']:
        href = prefix + 'guides/' + topic['guide'] + '/#' + topic['id']
        assert href in localized_home.links, href
    assert 'rent-within-budget' in Page(prefix+'guides/finding-a-rental/').ids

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
