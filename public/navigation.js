const overview = 'overview';
const legacy = new Map([['performance', overview], ['latest-decision', 'latest-decision'],
  ['universe', 'universe'], ['comparison', 'comparison'], ['portfolio', 'portfolio'],
  ['flow', 'flow'], ['team', 'team'], ['ops', 'ops'], ['guide', 'guide'], ['commands', 'commands']]);

export function readDeskView(url, available) {
  const query = url.searchParams.get('view');
  if (available.has(query)) return query;
  const old = legacy.get(url.hash.slice(1));
  return available.has(old) ? old : overview;
}

export function deskViewUrl(url, view) {
  const next = new URL(url);
  if (view === overview) next.searchParams.delete('view');
  else next.searchParams.set('view', view);
  next.hash = '';
  return next;
}

export function startDeskNavigation(doc, win, loadGuide = () => import('./guide.js')) {
  const panels = new Map([...doc.querySelectorAll('[data-desk-view]')].map(panel=>[panel.dataset.deskView,panel]));
  const links = [...doc.querySelectorAll('.desk-nav a[data-desk-route]')];
  if (!panels.has(overview) || !links.length) return;
  const title = doc.title;
  let current, pendingGuide;
  if ('scrollRestoration' in win.history) win.history.scrollRestoration = 'manual';

  function show(view, {focus = false, reset = false} = {}) {
    const previous = current;
    current = view;
    for (const [id, panel] of panels) panel.hidden = id !== view;
    for (const link of links) {
      if (link.dataset.deskRoute === view) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    const name = links.find(link=>link.dataset.deskRoute===view)?.textContent.trim();
    doc.title = view === overview || !name ? title : name + ' · Market Desk';
    if (view === 'guide' && !pendingGuide) {
      pendingGuide = loadGuide().catch(()=>{
        const status = panels.get(view).querySelector('#guide-state');
        if (status) status.textContent = '운영 지침을 불러오지 못했습니다. 원본 링크를 이용하세요.';
      });
    }
    if ((focus && previous !== view) || reset) {
      if (focus) panels.get(view).querySelector('[data-view-heading]')?.focus({preventScroll:true});
      win.scrollTo({top:0,left:0,behavior:'instant'});
    }
  }

  function restore({focus = false} = {}) {
    const url = new URL(win.location.href);
    const view = readDeskView(url, panels);
    const convert = legacy.has(url.hash.slice(1)) && !panels.has(url.searchParams.get('view'));
    if (convert) win.history.replaceState(null,'',deskViewUrl(url, view));
    if (view !== current || convert) show(view, {focus,reset:convert});
  }

  doc.addEventListener('click',event=>{
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target?.closest?.('a[data-desk-route]');
    const view = link?.dataset.deskRoute;
    if (!link || !panels.has(view) || link.hasAttribute('download') || link.target && link.target !== '_self') return;
    event.preventDefault();
    if (view === current) return;
    win.history.pushState(null,'',deskViewUrl(win.location.href,view));
    show(view,{focus:true});
  });
  win.addEventListener('popstate',()=>restore({focus:true}));
  win.addEventListener('hashchange',()=>restore({focus:true}));
  restore();
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') startDeskNavigation(document,window);
