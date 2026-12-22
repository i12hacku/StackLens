import { h, download, silhouette, sendMessage } from '../shared/dom.js';
import { groupByLayer, categoryLabel, toJSON, toMarkdown, reportFilename, formatBytes, formatMs } from '../shared/format.js';
import { registrableDomain, filterHostnames, SOURCE_NAMES } from '../shared/subdomains.js';

const params = new URLSearchParams(location.search);
const main = document.getElementById('main');
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const longFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'short' });
const SUBDOMAIN_RENDER_LIMIT = 1000;

// Subdomain lookup for the report on screen. Exports read `subdomains.result`.
const subdomains = { result: null };
// Updates the subdomain tile in the summary strip: (value, note, tone).
let showSubdomainStat = () => {};

init();

async function init() {
  document.getElementById('clear-history').addEventListener('click', async () => {
    if (!confirm('Clear all saved scans? This can’t be undone.')) return;
    await sendMessage({ type: 'clearHistory' });
    renderHistory([], null);
  });

  const history = await sendMessage({ type: 'getHistory' });
  const report = history.find((r) => r.id === params.get('id')) || history[0];
  renderHistory(history, report?.id);
  if (!report) {
    main.replaceChildren(h('p', { class: 'message' }, 'No scans yet. Open StackLens from the toolbar on any website and its report will appear here.'));
    return;
  }
  renderReport(report);
}

function renderHistory(history, currentId) {
  const nav = document.getElementById('history');
  document.getElementById('clear-history').hidden = !history.length;
  if (!history.length) {
    nav.replaceChildren(h('p', { class: 'empty-history' }, 'Sites you scan will be listed here.'));
    return;
  }
  nav.replaceChildren(
    ...history.map((r) =>
      h(
        'a',
        { href: `?id=${encodeURIComponent(r.id)}`, 'aria-current': r.id === currentId ? 'page' : null },
        silhouette(groupByLayer(r.technologies), { size: 'tiny' }),
        h('span', { class: 'h-host' }, r.hostname),
        h('span', { class: 'h-date' }, `${dateFmt.format(new Date(r.scannedAt))}, ${r.technologies.length} found`),
      ),
    ),
  );
}

function renderReport(r) {
  document.title = `${r.hostname} – StackLens`;
  const layers = groupByLayer(r.technologies);
  const p = r.performance || {};
  const s = r.page || {};
  const headers = r.server?.headers || {};
  const warnings = r.technologies.filter((t) => t.warning);
  const used = layers.filter((l) => l.technologies.length).length;

  const hero = h(
    'header',
    { class: 'hero' },
    h(
      'div',
      {},
      h('h1', { class: 'display' }, r.hostname.split('.').flatMap((part, i) => (i ? ['.', h('wbr'), part] : [part]))),
      h('a', { class: 'url', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, r.url),
      h('p', { class: 'scanned' }, `Scanned ${longFmt.format(new Date(r.scannedAt))}.${r.title ? ` Page title: “${r.title}”.` : ''}`),
      h(
        'div',
        { class: 'hero-actions' },
        h('button', { class: 'btn', onclick: () => download(reportFilename(r, 'json'), toJSON(r, { subdomains: subdomains.result }), 'application/json') }, 'Save as JSON'),
        h('button', { class: 'btn', onclick: () => download(reportFilename(r, 'md'), toMarkdown(r, { subdomains: subdomains.result }), 'text/markdown') }, 'Save as Markdown'),
        h('button', { class: 'btn primary', onclick: () => window.print() }, 'Print or save PDF'),
      ),
    ),
    h(
      'figure',
      {},
      silhouette(layers, { size: 'large', labels: true }),
      h('figcaption', {}, `${r.technologies.length} technologies ${used === 4 ? "across all 4 layers" : `in ${used} of 4 layers`}`),
    ),
  );

  const score = r.security?.score;
  const hasScore = score !== null && score !== undefined;
  const scoreTone = !hasScore ? 'muted' : score >= 80 ? 'good' : score >= 50 ? 'fair' : 'poor';
  const subTile = statTile('#subdomains', '…', 'Subdomains', 'Checking', 'busy');
  showSubdomainStat = (value, note, tone = '') => {
    subTile.querySelector('.stat-val').textContent = value;
    subTile.querySelector('.stat-note').textContent = note;
    subTile.dataset.tone = tone;
  };
  const stats = h(
    'div',
    { class: 'stats' },
    statTile('#stack', r.technologies.length, r.technologies.length === 1 ? 'Technology' : 'Technologies', used === 4 ? 'In all 4 layers' : `In ${used} of 4 layers`),
    statTile('#security', hasScore ? `${score}%` : '–', 'Security headers', hasScore ? `${(r.security.checks || []).filter((c) => c.present).length} of ${(r.security.checks || []).filter((c) => c.present !== null).length} in place` : 'Not captured', scoreTone),
    statTile('#server', formatMs(p.load), 'Fully loaded', s.requests ? `${s.requests} requests` : 'Timing from this visit'),
    subTile,
  );

  const warningBlock = warnings.length
    ? h('section', { class: 'warnings', role: 'note' }, h('h2', { class: 'display' }, warnings.length === 1 ? 'One thing to fix' : `${warnings.length} things to fix`), h('ul', {}, warnings.map((t) => h('li', {}, t.warning))))
    : null;

  const strata = h('div', { class: 'strata', id: 'stack' }, layers.map(layerSection));

  const facts = h(
    'div',
    { class: 'facts' },
    h(
      'section',
      { id: 'server' },
      h('h2', { class: 'display' }, 'Server and speed'),
      dl([
        ['Status', r.server?.statusCode],
        ['IP address', r.server?.ip],
        ['Server', headers.server],
        ['Protocol', r.server?.protocol],
        ['Compression', headers['content-encoding'] || 'None reported'],
        ['First byte', formatMs(p.ttfb)],
        ['Page ready', formatMs(p.domContentLoaded)],
        ['Fully loaded', formatMs(p.load)],
        ['Requests', s.requests],
        ['Transferred', formatBytes((p.documentTransferSize || 0) + (s.resourceTransferSize || 0))],
        ['Elements on page', s.domElements],
      ]),
    ),
    h(
      'section',
      { id: 'security' },
      h('h2', { class: 'display' }, 'Security headers'),
      hasScore
        ? h(
            'div',
            { class: 'score', 'data-tone': scoreTone },
            h('div', { class: 'meter', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': score, 'aria-label': 'Security headers in place' }, h('span', { style: { width: `${score}%` } })),
            h('p', {}, `${score}% of recommended protections are in place.`),
          )
        : null,
      h(
        'ul',
        { class: 'checks' },
        (r.security?.checks || []).map((c) => {
          const [cls, mark, label] = c.present === null ? ['unknown', '?', 'unknown'] : c.present ? ['ok', '✓', 'present'] : ['bad', '✕', 'missing'];
          return h('li', {}, h('span', { class: `mark ${cls}`, 'aria-label': label }, mark), h('span', {}, c.label, h('span', { class: 'why' }, c.why)));
        }),
      ),
      r.security?.versionLeaks?.length ? h('p', { class: 'leaks' }, `These headers reveal software versions: ${r.security.versionLeaks.join(', ')}.`) : null,
    ),
  );

  const domains = s.thirdPartyHosts?.length
    ? h('section', { class: 'domains', id: 'domains' }, h('h2', { class: 'display' }, `Other domains this page contacted (${s.thirdPartyHosts.length})`), h('ul', {}, s.thirdPartyHosts.map((x) => h('li', {}, x))))
    : null;

  const raw = h(
    'details',
    { class: 'raw', id: 'headers' },
    h('summary', {}, `Response headers (${Object.keys(headers).length})`),
    Object.keys(headers).length
      ? dl(Object.keys(headers).sort().map((k) => [k, headers[k]]))
      : h('p', {}, 'Headers weren’t captured for this page. Reload it and scan again.'),
  );

  const toc = pageNav([
    ['stack', 'Stack'],
    ['server', 'Server and speed'],
    ['security', 'Security'],
    domains ? ['domains', 'Other domains'] : null,
    ['subdomains', 'Subdomains'],
    ['headers', 'Response headers'],
  ]);

  main.replaceChildren(...[hero, stats, toc, warningBlock, strata, facts, domains, subdomainSection(r), raw].filter(Boolean));
  watchSections(toc);
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

function statTile(href, value, label, note, tone = '') {
  const tile = h('a', { class: 'stat', href }, h('span', { class: 'stat-val display' }, value), h('span', { class: 'stat-label' }, label), h('span', { class: 'stat-note' }, note));
  tile.dataset.tone = tone;
  return tile;
}

// Sticky "jump to" bar. Opening the headers link also opens that collapsed section.
function pageNav(items) {
  return h(
    'nav',
    { class: 'toc', 'aria-label': 'Sections of this report' },
    items.filter(Boolean).map(([id, label]) =>
      h('a', {
        href: `#${id}`,
        'data-target': id,
        onclick: () => {
          const el = document.getElementById(id);
          if (el?.tagName === 'DETAILS') el.open = true;
        },
      }, label),
    ),
  );
}

// Highlight the section currently in view.
function watchSections(toc) {
  if (!('IntersectionObserver' in window)) return;
  const links = new Map([...toc.querySelectorAll('a')].map((a) => [a.dataset.target, a]));
  const visible = new Set();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) (e.isIntersecting ? visible.add : visible.delete).call(visible, e.target.id);
      const current = [...links.keys()].find((id) => visible.has(id));
      for (const [id, a] of links) a.toggleAttribute('aria-current', id === current);
      // On narrow screens the bar scrolls sideways: keep the highlighted link in sight.
      const active = links.get(current);
      if (active && toc.scrollWidth > toc.clientWidth) toc.scrollTo({ left: Math.max(0, active.offsetLeft - 12), behavior: 'smooth' });
    },
    { rootMargin: '-56px 0px -55% 0px' },
  );
  for (const id of links.keys()) {
    const el = document.getElementById(id);
    if (el) io.observe(el);
  }
}

// ---------- Subdomains (public sources, runs when the report opens if auto lookup is on) ----------
function subdomainSection(r) {
  const domain = registrableDomain(r.hostname);
  const body = h('div', { class: 'sub-body', 'aria-live': 'polite' });
  const section = h('section', { class: 'subdomains', id: 'subdomains', 'aria-labelledby': 'h-subdomains' }, h('h2', { class: 'display', id: 'h-subdomains' }, 'Subdomains'), body);
  subdomains.result = null;

  if (!domain) {
    body.append(h('p', { class: 'sub-note' }, 'Subdomain lookup isn’t available for this address.'));
    queueMicrotask(() => showSubdomainStat('–', 'Not available for this address', 'muted'));
    return section;
  }

  let auto = true;
  const autoBox = h('input', { type: 'checkbox', id: 'sub-auto' });
  autoBox.addEventListener('change', () => {
    auto = autoBox.checked;
    sendMessage({ type: 'setSettings', settings: { autoSubdomains: auto } }).catch(() => {});
  });
  const notice = h(
    'div',
    { class: 'sub-notice' },
    h('p', { class: 'sub-note' }, `Searches ${SOURCE_NAMES.length} public sources for names under ${domain}: ${SOURCE_NAMES.join(', ')}. This sends the domain name to them.`),
    h('label', { class: 'sub-auto', for: 'sub-auto' }, autoBox, 'Look up automatically when StackLens opens'),
  );
  const view = h('div', { class: 'sub-view' });
  body.replaceChildren(notice, view);

  const showIdle = () => {
    showSubdomainStat('–', 'Not looked up yet', 'muted');
    view.replaceChildren(h('div', { class: 'sub-actions' }, h('button', { class: 'btn primary', onclick: () => run(false) }, 'Find subdomains')));
  };

  const showError = (message) => {
    showSubdomainStat('–', 'Lookup failed', 'muted');
    view.replaceChildren(
      h('p', { class: 'sub-error', role: 'alert' }, message),
      h('div', { class: 'sub-actions' }, h('button', { class: 'btn', onclick: () => run(true) }, 'Try again')),
    );
  };

  let touched = false; // a lookup has started, so a late cache read mustn't replace it
  const run = async (refresh) => {
    touched = true;
    showSubdomainStat('…', `Searching ${SOURCE_NAMES.length} sources`, 'busy');
    view.replaceChildren(h('div', { class: 'sub-actions' }, h('button', { class: 'btn primary', disabled: true }, `Searching ${SOURCE_NAMES.length} sources…`)));
    try {
      const result = await sendMessage({ type: 'findSubdomains', hostname: r.hostname, refresh });
      if (!section.isConnected) return;
      subdomains.result = stripLookupFlags(result);
      showResults(subdomains.result);
    } catch (err) {
      if (section.isConnected) showError(err.message);
    }
  };

  const showResults = (result) => {
    const list = h('ul', { class: 'sub-list' });
    const shown = h('span', { class: 'sub-shown' });
    const copyBtn = h('button', { class: 'btn' }, 'Copy list');
    const filter = h('input', { type: 'search', class: 'sub-filter', placeholder: 'Filter subdomains', 'aria-label': 'Filter subdomains', autocomplete: 'off' });
    let current = result.names;

    const render = () => {
      current = filterHostnames(result.names, filter.value);
      const visible = current.slice(0, SUBDOMAIN_RENDER_LIMIT);
      list.replaceChildren(...visible.map((n) => h('li', {}, n)));
      if (!current.length) list.replaceChildren(h('li', { class: 'sub-empty' }, result.names.length ? 'No subdomains match that filter.' : 'None of the sources know any subdomains.'));
      const total = result.names.length;
      shown.textContent =
        current.length === total && visible.length === total
          ? ''
          : visible.length < current.length
            ? `Showing the first ${visible.length} of ${current.length} matches. Copy or save to get them all.`
            : `Showing ${current.length} of ${total}.`;
    };
    filter.addEventListener('input', render);

    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(current.join('\n'));
        copyBtn.textContent = 'Copied';
      } catch {
        copyBtn.textContent = 'Couldn’t copy';
      }
      setTimeout(() => (copyBtn.textContent = 'Copy list'), 1500);
    });

    const sources = result.sources || [];
    const answered = sources.filter((x) => x.ok).length;
    showSubdomainStat(String(result.names.length), `From ${answered} of ${sources.length} sources`);
    view.replaceChildren(
      h(
        'p',
        { class: 'sub-meta' },
        h('span', { class: 'sub-count display' }, result.names.length),
        ` ${result.names.length === 1 ? 'name' : 'names'} under ${result.domain}, from ${answered} of ${sources.length} sources, checked ${longFmt.format(new Date(result.fetchedAt))}. `,
        h('button', { class: 'link-btn', onclick: () => run(true) }, 'Check again'),
      ),
      h(
        'ul',
        { class: 'sub-sources', 'aria-label': 'Sources' },
        sources.map((x) =>
          h(
            'li',
            { class: x.ok ? 'ok' : 'bad', title: x.ok ? `${x.count} found` : x.error },
            h('span', { class: 'src-name' }, x.name),
            h('span', { class: 'src-state' }, x.ok ? String(x.count) : x.error),
          ),
        ),
      ),
      result.names.length
        ? h(
            'div',
            { class: 'sub-toolbar' },
            filter,
            copyBtn,
            h('button', { class: 'btn', onclick: () => download(`stacklens-subdomains-${result.domain}.txt`, `${current.join('\n')}\n`, 'text/plain') }, 'Save as text'),
          )
        : null,
      shown,
      list,
      h('p', { class: 'sub-note sub-foot' }, 'Names come from certificates, archives, DNS datasets and public scans. Some may no longer exist; StackLens doesn’t contact them.'),
    );
    render();
  };

  view.replaceChildren(h('p', { class: 'sub-note' }, 'Checking for a saved lookup…'));
  Promise.all([sendMessage({ type: 'getSettings' }).catch(() => ({})), sendMessage({ type: 'getSubdomains', hostname: r.hostname }).catch(() => null)]).then(([settings, cached]) => {
    if (!section.isConnected || touched) return;
    auto = settings.autoSubdomains !== false;
    autoBox.checked = auto;
    if (cached?.sources) {
      // Saved lookup (shown even if older than a day; "Check again" refreshes it).
      subdomains.result = stripLookupFlags(cached);
      showResults(subdomains.result);
      if (auto) {
        // findSubdomains reuses a fresh cache, so this only asks the sources when it's stale.
        sendMessage({ type: 'findSubdomains', hostname: r.hostname }).then((fresh) => {
          if (section.isConnected && !touched && fresh.fetchedAt !== cached.fetchedAt) {
            subdomains.result = stripLookupFlags(fresh);
            showResults(subdomains.result);
          }
        }, () => {});
      }
    } else if (auto) {
      run(false);
    } else {
      showIdle();
    }
  });
  return section;
}

function stripLookupFlags({ cached, ...rest }) {
  return rest;
}

function layerSection(l) {
  const section = h(
    'section',
    { class: 'layer', id: `layer-${l.id}`, 'aria-labelledby': `h-${l.id}` },
    h(
      'div',
      { class: 'layer-head' },
      h('h2', { class: 'display', id: `h-${l.id}` }, l.name),
      h('span', { class: 'hint' }, l.hint),
      h('span', { class: 'count' }, l.technologies.length),
    ),
    l.technologies.length
      ? h(
          'table',
          {},
          h('thead', {}, h('tr', {}, h('th', { class: 'c-name' }, 'Technology'), h('th', { class: 'c-ver' }, 'Version'), h('th', { class: 'c-cat' }, 'Type'), h('th', {}, 'How it was found'))),
          h(
            'tbody',
            {},
            l.technologies.map((t) =>
              h(
                'tr',
                {},
                h(
                  'td',
                  { class: 'name' },
                  t.website ? h('a', { href: t.website, target: '_blank', rel: 'noopener noreferrer' }, t.name) : t.name,
                  t.warning ? h('span', { class: 'flag', title: t.warning }, 'Issue') : null,
                  t.confidence < 100 ? h('span', { class: 'likely' }, `Likely, ${t.confidence}% confidence`) : null,
                ),
                h('td', { class: 'ver' }, t.version || '–'),
                h('td', { class: 'cat' }, categoryLabel(t.categories[0])),
                h('td', { class: 'how' }, t.evidence.map((e) => h('div', {}, e))),
              ),
            ),
          ),
        )
      : h('p', { class: 'none' }, l.id === 'backend' ? 'Nothing detected. Many servers hide what they run.' : 'Nothing detected.'),
  );
  section.dataset.layer = l.id;
  return section;
}

function dl(pairs) {
  return h('dl', { class: 'kv' }, pairs.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v === null || v === undefined || v === '' ? '–' : v)]));
}
