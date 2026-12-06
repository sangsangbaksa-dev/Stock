const source = '/market-desk-guide.md';
const listLine = /^ {0,3}([-*+]|\d+[.)])\s+(.+)$/;
const rule = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const columns = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(text => text.trim().replaceAll('\\|', '|'));
const divider = line => line?.includes('|') && columns(line).every(cell => /^:?-{3,}:?$/.test(cell));

function node(doc, parent, name, text) {
  const element = doc.createElement(name);
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

export function safeGuideLink(value) {
  if (/[\u0000-\u0020\u007f\\]/.test(value)) return null;
  if (/^(?:\/(?!\/)|#)/.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function inlines(doc, parent, value) {
  const token = /\x60([^\x60]+)\x60|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;
  let end = 0;
  for (const match of value.matchAll(token)) {
    const [raw, code, strong, em, label, href] = match;
    if (match.index > end) parent.append(doc.createTextNode(value.slice(end, match.index)));
    if (code) node(doc, parent, 'code', code);
    else if (strong) node(doc, parent, 'strong', strong);
    else if (em) node(doc, parent, 'em', em);
    else {
      const safe = safeGuideLink(href);
      if (safe) node(doc, parent, 'a', label).setAttribute('href', safe);
      else parent.append(doc.createTextNode(raw));
    }
    end = match.index + raw.length;
  }
  if (end < value.length) parent.append(doc.createTextNode(value.slice(end)));
}

const words = value => value.normalize('NFKC').toLowerCase();
const slug = value => words(value).replace(/[^\p{Letter}\p{Number}]+/gu, '-').replace(/^-|-$/g, '') || 'section';

export function renderGuide(doc, markdown) {
  const body = doc.createDocumentFragment();
  const lines = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  let paragraph = [], list, listTag, quote;
  const flush = () => {
    if (paragraph.length) inlines(doc, node(doc, body, 'p'), paragraph.join(' '));
    paragraph = [];
  };
  let ignoredDocumentHeading = false;
  const usedIds = new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd(), fence = /^ {0,3}(\x60{3,}|~{3,})/.exec(line),
      heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*$/.exec(line),
      item = listLine.exec(line), cited = /^ {0,3}>\s?(.*)$/.exec(line);

    if (!item) list = null;
    if (!cited) quote = null;
    if (!line.trim()) {
      flush();
    } else if (fence) {
      flush();
      const snippet = [];
      const close = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      while (++i < lines.length && !close.test(lines[i])) snippet.push(lines[i]);
      const pre = node(doc, body, 'pre');
      pre.tabIndex = 0;
      node(doc, pre, 'code', snippet.join('\n'));
    } else if (heading) {
      flush();
      const depth = heading[1].length;
      // The page already supplies its sole H1; preserve all subsequent section titles.
      if (!ignoredDocumentHeading && depth === 1 && !body.childNodes.length) {
        ignoredDocumentHeading = true;
      } else {
        const section = node(doc, body, 'h' + Math.max(2, depth));
        inlines(doc, section, heading[2]);
        const base = 'guide-section-' + slug(section.textContent);
        let id = base;
        for (let suffix = 2; usedIds.has(id); suffix++) id = base + '-' + suffix;
        usedIds.add(id);
        section.id = id;
        section.tabIndex = -1;
      }
    } else if (rule.test(line)) {
      flush();
      node(doc, body, 'hr');
    } else if (item) {
      flush();
      const tag = /^\d/.test(item[1]) ? 'ol' : 'ul';
      if (!list || listTag !== tag) {
        list = node(doc, body, tag);
        listTag = tag;
        if (tag === 'ol' && parseInt(item[1], 10) !== 1) list.start = parseInt(item[1], 10);
      }
      inlines(doc, node(doc, list, 'li'), item[2]);
    } else if (cited) {
      flush();
      quote ??= node(doc, body, 'blockquote');
      inlines(doc, node(doc, quote, 'p'), cited[1]);
    } else if (line.includes('|') && divider(lines[i + 1])) {
      flush();
      const header = columns(line);
      const wrapper = node(doc, body, 'div');
      wrapper.className = 'guide-table';
      wrapper.tabIndex = 0;
      wrapper.setAttribute('role', 'region');
      wrapper.setAttribute('aria-label', '운영 지침 표');
      const table = node(doc, wrapper, 'table');
      const row = node(doc, node(doc, table, 'thead'), 'tr');
      for (const col of header) {
        const th = node(doc, row, 'th');
        th.scope = 'col';
        inlines(doc, th, col);
      }
      const rows = node(doc, table, 'tbody');
      i++;
      while (lines[i + 1]?.trim() && lines[i + 1].includes('|') && columns(lines[i + 1]).length === header.length) {
        const tr = node(doc, rows, 'tr');
        for (const col of columns(lines[++i])) inlines(doc, node(doc, tr, 'td'), col);
      }
    } else {
      paragraph.push(line.trim());
    }
  }
  flush();
  return body;
}

function mountContents(doc, target) {
  const toc = doc.querySelector('#guide-contents');
  const input = toc?.querySelector('input'), count = toc?.querySelector('p'), list = toc?.querySelector('ul');
  const headings = [...target.querySelectorAll('h2[id], h3[id], h4[id], h5[id], h6[id]')];
  if (!input || !count || !list || !headings.length) return;
  const links = headings.map(heading => {
    const item = node(doc, list, 'li');
    item.dataset.level = heading.tagName.slice(1);
    node(doc, item, 'a', heading.textContent).href = '#' + encodeURIComponent(heading.id);
    return [item, words(heading.textContent)];
  });
  const filter = () => {
    const query = words(input.value.trim()).split(/\s+/u).filter(Boolean);
    const matched = links.reduce((total, [item, title]) => {
      item.hidden = !query.every(term => title.includes(term));
      return total + Number(!item.hidden);
    }, 0);
    count.textContent = matched ? '항목 ' + matched + '개' : '일치하는 항목이 없습니다.';
  };
  input.addEventListener('input', filter);
  input.addEventListener('search', filter);
  filter();
  toc.hidden = false;
  // The desk already manages history for its panels. On the standalone
  // page, preserve the reading position before the first chapter jump.
  if (!target.closest('[data-desk-view]')) {
    const win = doc.defaultView;
    win.history.scrollRestoration = 'manual';
    let beforeJump = null;
    toc.addEventListener('click', event => {
      if (!win.location.hash && event.button === 0 && !event.ctrlKey && !event.metaKey &&
          !event.shiftKey && !event.altKey && event.target.closest('a')) {
        beforeJump = {top:win.scrollY,left:win.scrollX};
      }
    });
    win.addEventListener('hashchange', () => {
      if (win.location.hash) showChapter(doc, target);
      else win.scrollTo({...(beforeJump ?? {top:0,left:0}),behavior:'instant'});
    });
  }
}

function showChapter(doc, target) {
  // Fragment targets do not exist until the Markdown request finishes.
  try {
    const id = decodeURIComponent(doc.defaultView.location.hash.slice(1));
    if (id.startsWith('guide-section-') && !target.closest('[hidden]'))
      doc.getElementById(id)?.scrollIntoView({block:'start',behavior:'instant'});
  } catch {
    // A malformed external fragment is not a guide load failure.
  }
}

async function loadGuide(doc) {
  const status = doc.querySelector('#guide-state'), target = doc.querySelector('#guide-text');
  if (!status || !target) return;
  try {
    const response = await fetch(source);
    if (!response.ok || /text\/html/i.test(response.headers.get('content-type') ?? '')) throw Error('guide');
    const markdown = await response.text();
    if (!markdown.trim() || markdown.length > 256_000) throw Error('guide');
    const body = renderGuide(doc, markdown);
    if (!body.childNodes.length) throw Error('guide');
    target.replaceChildren(body);
    status.hidden = true;
    mountContents(doc, target);
    showChapter(doc, target);
  } catch {
    status.textContent = '운영 지침을 불러오지 못했습니다. 잠시 후 새로고침하거나 원본 링크를 이용하세요.';
  }
}

if (typeof document !== 'undefined') loadGuide(document);
