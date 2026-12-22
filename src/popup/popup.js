import { h, download, silhouette, sendMessage } from '../shared/dom.js';
import { groupByLayer, categoryLabel, toJSON, toMarkdown, reportFilename, formatMs } from '../shared/format.js';

const $ = (id) => document.getElementById(id);
let report = null;
let tabId = null;
let savedSubdomains = null; // latest subdomain lookup, included in exports

init();

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  try {
    $('hostname').textContent = new URL(tab.url).hostname || 'StackLens';
  } catch {
    /* keep default */
  }
  $('rescan').addEventListener('click', () => load('scan'));
  $('search').addEventListener('input', () => renderLayers());
  const openReport = (hash = '') => chrome.tabs.create({ url: chrome.runtime.getURL(`src/report/report.html?id=${encodeURIComponent(report.id)}${hash}`) });
  $('open-report').addEventListener('click', () => openReport());
  $('find-subdomains').addEventListener('click', () => openReport('#subdomains'));
  $('export-json').addEventListener('click', () => download(reportFilename(report, 'json'), toJSON(report, { subdomains: savedSubdomains }), 'application/json'));
  $('export-md').addEventListener('click', () => download(reportFilename(report, 'md'), toMarkdown(report, { subdomains: savedSubdomains }), 'text/markdown'));
  $('copy').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText(toMarkdown(report, { subdomains: savedSubdomains }));
    flash(e.currentTarget, 'Copied');
  });
  load('getResult');
}

// Fill one tile of the quick-facts strip.
function setQuick(id, value, label, tone = '') {
  const el = $(id);
  el.querySelector('.q-val').textContent = value;
  el.querySelector('.q-label').textContent = label;
  el.dataset.tone = tone;
}

// Subdomains: if auto lookup is on (the default), start it now. The service worker keeps
// going and saves the result even if the popup closes; a fresh saved result is reused.
async function loadSubdomains(hostname) {
  const tile = $('find-subdomains');
  tile.title = 'Open the subdomain list in the full report';
  setQuick('find-subdomains', '…', 'Subdomains', 'busy');
  try {
    const settings = await sendMessage({ type: 'getSettings' });
    if (settings.autoSubdomains === false) {
      savedSubdomains = await sendMessage({ type: 'getSubdomains', hostname });
    } else {
      setQuick('find-subdomains', '…', 'Finding subdomains', 'busy');
      const { cached, ...result } = await sendMessage({ type: 'findSubdomains', hostname });
      savedSubdomains = result;
    }
    if (report?.hostname !== hostname) return;
    if (savedSubdomains) setQuick('find-subdomains', String(savedSubdomains.names.length), savedSubdomains.names.length === 1 ? 'Subdomain' : 'Subdomains');
    else setQuick('find-subdomains', 'Find', 'Subdomains');
  } catch (err) {
    if (report?.hostname !== hostname) return;
    setQuick('find-subdomains', '–', 'Subdomains unavailable', 'muted');
    tile.title = err.message;
  }
}

function skeleton() {
  return h(
    'div',
    { class: 'skeleton', 'aria-hidden': 'true' },
    [0, 1, 2, 3].map((i) => h('div', { class: 'sk-layer', 'data-i': i, style: { '--i': String(i) } }, h('span', { class: 'sk-line wide' }), h('span', { class: 'sk-line' }), h('span', { class: 'sk-line short' }))),
  );
}

async function load(type) {
  $('rescan').disabled = true;
  if (type === 'scan' || !report) {
    $('summary').textContent = type === 'scan' ? 'Scanning again…' : 'Reading this page…';
    $('content').replaceChildren(skeleton());
  }
  try {
    report = await sendMessage({ type, tabId });
    $('hostname').textContent = report.hostname;
    $('actions').hidden = false;
    $('quick').hidden = false;
    loadSubdomains(report.hostname);
    render();
  } catch (err) {
    report = null;
    $('summary').textContent = 'Can’t scan this page';
    $('actions').hidden = true;
    $('quick').hidden = true;
    $('filter-wrap').hidden = true;
    $('warnings').hidden = true;
    $('silhouette').replaceChildren();
    $('content').replaceChildren(h('div', { class: 'message error' }, h('p', {}, err.message)));
  } finally {
    $('rescan').disabled = false;
    $('rescan').hidden = false;
  }
}

function render() {
  const techs = report.technologies;
  const layers = groupByLayer(techs);
  const used = layers.filter((l) => l.technologies.length).length;

  $('summary').textContent = techs.length
    ? `${techs.length} ${techs.length === 1 ? 'technology' : 'technologies'} ${used === 4 ? "across all 4 layers" : `in ${used} of 4 layers`}`
    : 'No technologies found';

  $('silhouette').replaceChildren(
    techs.length
      ? silhouette(layers, {
          onPick: (l) => document.querySelector(`.layer[data-layer="${l.id}"]`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }),
        })
      : '',
  );

  const score = report.security?.score;
  setQuick('q-security', score === null || score === undefined ? '–' : `${score}%`, 'Security headers', score === null || score === undefined ? 'muted' : score >= 80 ? 'good' : score >= 50 ? 'fair' : 'poor');
  setQuick('q-load', formatMs(report.performance?.load), 'Fully loaded');

  const warnings = techs.filter((t) => t.warning);
  $('warnings').hidden = !warnings.length;
  $('warnings').replaceChildren(...warnings.map((t) => h('p', {}, t.warning)));

  $('filter-wrap').hidden = techs.length < 10;
  renderLayers();
}

function renderLayers() {
  const techs = report.technologies;
  if (!techs.length) {
    $('content').replaceChildren(
      h('div', { class: 'message' }, h('p', {}, 'Nothing recognizable yet. If the page is still loading, wait a moment and scan again.')),
    );
    return;
  }

  const q = $('search').value.trim().toLowerCase();
  const matches = (t) => !q || t.name.toLowerCase().includes(q) || t.categories.some((c) => categoryLabel(c).toLowerCase().includes(q));

  const sections = [];
  for (const layer of groupByLayer(techs)) {
    const items = layer.technologies.filter(matches);
    if (q && !items.length) continue;
    const section = h(
      'section',
      { class: `layer${items.length ? '' : ' is-empty'}`, 'aria-label': layer.name },
      h(
        'h2',
        { class: 'layer-head display' },
        layer.name,
        items.length ? null : h('span', { class: 'hint' }, 'Nothing detected'),
        items.length ? h('span', { class: 'count' }, items.length) : null,
      ),
      items.map(techRow),
    );
    section.dataset.layer = layer.id;
    sections.push(section);
  }
  if (!sections.length) sections.push(h('p', { class: 'no-match' }, `Nothing matches “${q}”.`));
  $('content').replaceChildren(...sections);
}

function techRow(t) {
  return h(
    'details',
    { class: 'tech' },
    h(
      'summary',
      {},
      h('span', { class: 't-name' }, t.name),
      t.version ? h('span', { class: 't-ver' }, t.version) : null,
      t.warning ? h('span', { class: 't-flag issue' }, 'Issue') : null,
      t.confidence < 100 ? h('span', { class: 't-flag likely', title: `${t.confidence}% confidence` }, 'Likely') : null,
      h('span', { class: 't-cat' }, categoryLabel(t.categories[0])),
      h('span', { class: 't-chev', 'aria-hidden': 'true' }),
    ),
    h(
      'div',
      { class: 't-detail' },
      t.warning ? h('p', { class: 't-warn' }, t.warning) : null,
      h('p', {}, t.implied ? 'Not seen directly. Inferred because:' : `Found by (${t.confidence}% confidence):`),
      h('ul', {}, t.evidence.map((e) => h('li', {}, e))),
      t.website ? h('a', { href: t.website, target: '_blank', rel: 'noopener noreferrer' }, new URL(t.website).hostname.replace(/^www\./, '')) : null,
    ),
  );
}

function flash(btn, text) {
  const prev = btn.textContent;
  btn.textContent = text;
  setTimeout(() => (btn.textContent = prev), 1200);
}
