import {cleanupNotice,removeLegacy} from './desktop-legacy.js';

const overview = 'overview';
const flowAnchors = new Set(['#krx-flow-common','#krx-flow-auto','#krx-flow-rules','#krx-flow-manual']);
function sectionAnchor(url, view) {
  if (view === 'flow') return flowAnchors.has(url.hash) ? url.hash.slice(1) : null;
  if (view !== 'guide') return null;
  try {
    const id = decodeURIComponent(url.hash.slice(1));
    return id.startsWith('guide-section-') ? id : null;
  } catch { return null; }
}

const legacy = new Map([['performance', overview], ['latest-decision', 'latest-decision'],
  ['universe', 'universe'], ['comparison', 'comparison'], ['portfolio', 'portfolio'],
  ['flow', 'flow'], ['team', 'team'], ['ops', 'ops'], ['guide', 'guide'], ['human-guide', 'human-guide'], ['commands', 'commands']]);

export function readDeskView(url, available) {
  const query = url.searchParams.get('view');
  if (available.has(query)) return query;
  const old = legacy.get(url.hash.slice(1));
  return available.has(old) ? old : overview;
}

export function deskViewUrl(url, view) {
  const next = new URL(url);
  next.searchParams.set('view', view);
  next.hash = '';
  return next;
}

export function startDeskNavigation(doc, win, loadGuide = () => import('./guide.js'),
  loadUniverse = () => import('./universe.js').then(module=>module.startUniverse(doc)),
  activateRuntime = () => null) {
  const panels = new Map([...doc.querySelectorAll('[data-desk-view]')].map(panel=>[panel.dataset.deskView,panel]));
  const primary = [...doc.querySelectorAll('.desk-nav a[data-desk-route]')];
  const sections = [...doc.querySelectorAll('[data-desk-section]')];
  const secondary = sections.flatMap(nav => [...nav.querySelectorAll('a[data-desk-route]')]);
  const parent = new Map(sections.flatMap(nav => [...nav.querySelectorAll('a[data-desk-route]')]
    .map(link => [link.dataset.deskRoute, nav.dataset.deskSection])));
  if (!panels.has(overview) || !primary.length) return;
  const title = doc.title;
  const scrollPositions = new Map();
  // History stores entry identity only; scroll coordinates never leave this page.
  const visit = Math.random().toString(36).slice(2);
  let sequence = 0, activeEntry;
  let current, pendingGuide, pendingUniverse;
  let anchored=false;
  if ('scrollRestoration' in win.history) win.history.scrollRestoration = 'manual';

  function makeEntry(url) {
    return {visit,id:++sequence,url:url.href};
  }

  function rememberScroll() {
    if (activeEntry?.url !== win.location.href) return;
    scrollPositions.delete(activeEntry.id);
    scrollPositions.set(activeEntry.id,{top:win.scrollY || 0,left:win.scrollX || 0});
    if (scrollPositions.size > 32) scrollPositions.delete(scrollPositions.keys().next().value);
  }

  function show(view, {focus = false, reset = false, position = null} = {}) {
    const previous = current;
    current = view;
    for (const [id, panel] of panels) panel.hidden = id !== view;
    const group = parent.get(view) || view;
    for (const nav of sections) nav.hidden = nav.dataset.deskSection !== group;
    for (const link of primary) {
      if (link.dataset.deskRoute === group) link.setAttribute('aria-current', group === view ? 'page' : 'location');
      else link.removeAttribute('aria-current');
    }
    for (const link of secondary) {
      if (link.dataset.deskRoute === view) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    const name = [...secondary, ...primary].find(link=>link.dataset.deskRoute===view)?.textContent.trim();
    doc.title = view === overview || !name ? title : name + ' · Market Desk';
    const appReady=activateRuntime(view);
    // The async graph may mount after even the load event; only restore an
    // anchor that is still in the active URL when the renderer becomes ready.
    if(view==='flow'&&appReady)void appReady.then(ready=>{
      if(ready&&current==='flow')restoreFlowAnchor(new URL(win.location.href),current,false);
    });
    if (view === 'guide' && !pendingGuide) {
      pendingGuide = loadGuide().catch(()=>{
        const status = panels.get(view).querySelector('#guide-state');
        if (status) status.textContent = '운영 지침을 불러오지 못했습니다. 원본 링크를 이용하세요.';
        pendingGuide = null;
      });
    }
    if (view === 'universe' && !pendingUniverse) {
      pendingUniverse = loadUniverse().catch(()=>{
        const status = panels.get(view).querySelector('#universe-status');
        if (status) status.textContent = '검색을 열지 못했어요. 페이지를 새로고침해 주세요.';
        pendingUniverse = null;
      });
    }
    if ((focus && previous !== view) || reset || position) {
      if (focus) {
        // Don't focus a heading hidden above the restored reading position.
        const target = position && (position.top || position.left)
          ? doc.getElementById('desk-main') : panels.get(view).querySelector('[data-view-heading]');
        target?.focus({preventScroll:true});
      }
      win.scrollTo({...(position ?? {top:0,left:0}),behavior:'instant'});
    }
  }

  function restoreFlowAnchor(url, view, focus) {
    if (view !== 'flow' || !flowAnchors.has(url.hash)) return;
    const target=doc.getElementById(url.hash.slice(1));
    if (!target) return;
    if (focus) target.focus({preventScroll:true});
    target.scrollIntoView({block:'start',behavior:'instant'});
  }

  function restore({focus = false} = {}) {
    const url = new URL(win.location.href);
    const view = readDeskView(url, panels);
    const convert = legacy.has(url.hash.slice(1)) && !panels.has(url.searchParams.get('view'));
    const target = convert ? deskViewUrl(url,view) : url;
    let entry = win.history.state?.marketDeskEntry;
    if (entry?.visit !== visit || entry.url !== target.href) {
      entry = makeEntry(target);
      win.history.replaceState({...win.history.state,marketDeskEntry:entry},'',target);
    }
    const hasAnchor=Boolean(sectionAnchor(url,view));
    const reset=convert || (view===current && anchored && !hasAnchor);
    const position = !hasAnchor && entry.id !== activeEntry?.id ? scrollPositions.get(entry.id) : null;
    activeEntry = entry;
    if (view !== current || reset || position) show(view, {focus,reset,position});
    anchored=hasAnchor;
    restoreFlowAnchor(url,view,focus);
    if (view === 'guide' && hasAnchor) {
      const target = doc.getElementById(sectionAnchor(url,view));
      if (focus) target?.focus({preventScroll:true});
      target?.scrollIntoView({block:'start',behavior:'instant'});
    }
  }

  doc.addEventListener('click',event=>{
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (current === 'guide' && event.target?.closest?.('#guide-contents a')) rememberScroll();
    const link = event.target?.closest?.('a[data-desk-route]');
    const view = link?.dataset.deskRoute;
    if (!link || !panels.has(view) || link.hasAttribute('download') || link.target && link.target !== '_self') return;
    event.preventDefault();
    const url = new URL(win.location.href);
    if (view === current && !sectionAnchor(url,view)) return;
    rememberScroll();
    anchored=false;
    const target = deskViewUrl(url,view);
    activeEntry = makeEntry(target);
    win.history.pushState({marketDeskEntry:activeEntry},'',target);
    show(view,{focus:true,reset:view===current});
  });
  win.addEventListener('scroll',rememberScroll,{passive:true});
  win.addEventListener('popstate',()=>restore({focus:true}));
  win.addEventListener('hashchange',()=>restore({focus:true}));
  restore();
  // The graph headings are generated by app.js after navigation starts.
  win.addEventListener('load',()=>restore(),{once:true});
}

// The guide, account, shared instructions and universe already have their own
// modules. Opening them directly must not start portfolio rendering or polling.
const runtimeViews=new Set(['overview','latest-decision','comparison','portfolio','team','ops','flow']);
// 금방 열리면 상태 문구를 바꾸지 않는다(깜빡임 방지). 오래 멈추면 다시 불러오기를 안내한다.
export function createDeskRuntime(doc,win,load=()=>import('./app.js'),
  {later=(run,ms)=>setTimeout(run,ms),cancel=id=>clearTimeout(id)}={}) {
  const mode=doc.getElementById('mode'),error=doc.getElementById('desk-runtime-error');
  doc.getElementById('desk-runtime-reload')?.addEventListener('click',()=>win.location.reload());
  let pending=null,loaded=false,active=null,first=true,stalled=false;
  return view=>{
    active=view;
    const needed=runtimeViews.has(view);
    if(first){
      first=false;
      // Preserve remove-only cleanup even on a direct, lightweight guide entry.
      if(!needed&&!removeLegacy(()=>win.localStorage)){
        const feedback=doc.getElementById('import-feedback');
        if(feedback){feedback.textContent=cleanupNotice;feedback.hidden=false;}
      }
    }
    if(error)error.hidden=!(stalled&&needed);
    if(loaded)return null;
    if(!needed){
      if(mode&&!pending)mode.textContent='운용 상태 미조회';
      return null;
    }
    if(pending)return pending;
    if(mode)mode.textContent='';
    const timers=[later(()=>{if(mode&&runtimeViews.has(active))mode.textContent='불러오는 중';},700),
      later(()=>{stalled=true;if(error)error.hidden=!runtimeViews.has(active);},12000)];
    const settle=()=>{timers.forEach(cancel);stalled=false;};
    pending=Promise.resolve().then(load).then(()=>{
      settle();loaded=true;
      if(error)error.hidden=true;
      return true;
    }).catch(()=>{
      settle();pending=null;
      if(error)error.hidden=!runtimeViews.has(active);
      if(mode)mode.textContent=runtimeViews.has(active)?'불러오지 못함':'운용 상태 미조회';
      return false;
    });
    return pending;
  };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined')
  startDeskNavigation(document,window,undefined,undefined,createDeskRuntime(document,window));
