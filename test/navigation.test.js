import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {deskViewUrl,readDeskView,startDeskNavigation} from '../public/navigation.js';

const origin = 'https://market-desk.test';
const names = ['overview','universe','latest-decision','comparison','portfolio','flow','team','ops','guide','human-guide','commands','account'];

function fixture(url) {
  const focused = [], views = [], clicks = {}, events = {}, entries = [], anchors = new Map();
  const nodes = names.map(name=>({dataset:{deskView:name},hidden:false,
    querySelector(selector){return selector==='[data-view-heading]'?{focus(options){focused.push([name,options])}}:null}}));
  const links = names.map(name=>({dataset:{deskRoute:name}, textContent:name,
    setAttribute(name,value){this[name]=value}, removeAttribute(name){delete this[name]},
    hasAttribute(name){return Boolean(this[name])}, closest(selector){return selector==='details.desk-more'?null:this}}));
  const submenus={overview:['overview','latest-decision'],flow:['flow','team'],comparison:['comparison'],
    guide:['guide','ops','commands','account','human-guide']};
  const sections=Object.entries(submenus).map(([deskSection,routes])=>({dataset:{deskSection},
    querySelectorAll(){return routes.map(route=>links.find(l=>l.dataset.deskRoute===route));}}));
  const primary=links.filter(l=>['overview','universe','portfolio','comparison','flow','guide'].includes(l.dataset.deskRoute))
    .map(l=>({...l}));
  const doc = {title:'Market Desk', querySelectorAll(selector){return selector==='.desk-nav a[data-desk-route]'?primary:
    selector==='[data-desk-section]'?sections:nodes},
    getElementById(id){return id==='desk-main'?{focus(options){focused.push(['main',options])}}:anchors.get(id)},
    addEventListener(type,fn){clicks[type]=fn}};
  const win = {
    location:{href:origin+url}, scrollX:0,scrollY:0,
    scrollTo(options){views.push(options);win.scrollX=options.left;win.scrollY=options.top;},
    history:{scrollRestoration:'auto',state:null,
      pushState(state,_title,next){this.replaceState(state,_title,next);entries.push(next.href)},
      replaceState(state,_title,next){this.state=state;win.location.href=next.href}},
    addEventListener(type,fn){events[type]=fn}
  };
  const click = (name,overrides={})=>{
    let handled=false;
    clicks.click({button:0,target:links.find(node=>node.dataset.deskRoute===name),preventDefault(){handled=true},...overrides});
    return handled;
  };
  return {doc,win,nodes,links,focused,views,events,entries,click,anchors,primary,sections};
}
const active = nodes => nodes.filter(node=>!node.hidden).map(node=>node.dataset.deskView);

test('view URLs preserve unrelated parameters and migrate known legacy anchors',()=>{
  const routes = new Set(names);
  assert.equal(readDeskView(new URL(origin+'/#latest-decision'),routes),'latest-decision');
  assert.equal(readDeskView(new URL(origin+'/?view=flow#universe'),routes),'flow');
  assert.equal(readDeskView(new URL(origin+'/?view=<script>'),routes),'overview');
  assert.equal(deskViewUrl(origin+'/?keep=1&view=team#old','overview').href,origin+'/?keep=1&view=overview');
  assert.equal(deskViewUrl(origin+'/?keep=1#old','universe').href,origin+'/?keep=1&view=universe');
});

test('separate top menu routes, active indicator, keyboard focus and Back preserve the panel elements',()=>{
  const f=fixture('/#universe');
  let guides=0, universeLoads=0;
  startDeskNavigation(f.doc,f.win,async()=>{guides++},async()=>{universeLoads++});
  assert.deepEqual(active(f.nodes),['universe']);
  assert.equal(universeLoads,1);
  assert.equal(f.win.location.href,origin+'/?view=universe');
  assert.equal(f.primary[1]['aria-current'],'page');
  assert.equal(f.click('team',{ctrlKey:true}),false);
  assert.equal(f.click('latest-decision'),true);
  assert.deepEqual(active(f.nodes),['latest-decision']);
  assert.deepEqual(f.sections.filter(nav=>!nav.hidden).map(nav=>nav.dataset.deskSection),['overview']);
  assert.equal(f.primary[0]['aria-current'],'location');
  assert.equal(f.links.find(l=>l.dataset.deskRoute==='latest-decision')['aria-current'],'page');
  assert.equal(f.primary[1]['aria-current'],undefined);
  assert.deepEqual(f.focused.at(-1),['latest-decision',{preventScroll:true}]);
  const retained = f.nodes[2]; retained.localImport='retained';
  assert.equal(f.click('guide'),true);
  assert.equal(guides,1);
  assert.deepEqual(active(f.nodes),['guide']);
  f.win.location.href=f.entries[0];
  f.events.popstate();
  assert.deepEqual(active(f.nodes),['latest-decision']);
  assert.equal(f.nodes[2].localImport,'retained');
  assert.equal(f.click('guide'),true);
  assert.equal(guides,1);
  assert.equal(f.click('commands'),true);
  assert.deepEqual(active(f.nodes),['commands']);
  assert.deepEqual(f.focused.at(-1),['commands',{preventScroll:true}]);
  f.win.location.href=f.entries.at(-2);
  f.events.popstate();
  assert.deepEqual(active(f.nodes),['guide']);
});

test('Back and Forward restore Guide and Commands reading positions by visit, not by view',()=>{
  const f=fixture('/?view=guide&keep=1');
  startDeskNavigation(f.doc,f.win,async()=>{});
  const firstGuide={href:f.win.location.href,state:f.win.history.state};
  const travel=entry=>{
    f.win.location.href=entry.href;
    f.win.history.state=entry.state;
    f.events.popstate();
  };
  const pos=()=>[f.win.scrollX,f.win.scrollY];
  // Clicking a different view captures even the last scroll before a scroll event arrives.
  f.win.scrollY=1024;
  f.win.scrollX=18;
  f.click('commands');
  assert.deepEqual(pos(),[0,0]);
  assert.deepEqual(f.focused.at(-1),['commands',{preventScroll:true}]);
  const commands={href:f.win.location.href,state:f.win.history.state};
  assert.equal(new URL(commands.href).searchParams.get('keep'),'1');
  f.win.scrollY=390;
  f.events.scroll?.();
  travel(firstGuide);
  assert.deepEqual(active(f.nodes),['guide']);
  assert.deepEqual(pos(),[18,1024]);
  assert.deepEqual(f.focused.at(-1),['main',{preventScroll:true}]);
  travel(commands);
  assert.deepEqual(active(f.nodes),['commands']);
  assert.deepEqual(pos(),[0,390]);
  f.click('guide');
  assert.deepEqual(pos(),[0,0],'a new visit to the same URL starts at the top');
  assert.deepEqual(f.focused.at(-1),['guide',{preventScroll:true}]);
  const secondGuide={href:f.win.location.href,state:f.win.history.state};
  assert.equal(secondGuide.href,firstGuide.href);
  assert.notDeepEqual(secondGuide.state,firstGuide.state);
  f.win.scrollY=205;
  f.events.scroll?.();
  travel(commands);
  travel(firstGuide);
  assert.deepEqual(pos(),[18,1024]);
  travel(commands);
  travel(secondGuide);
  assert.deepEqual(pos(),[0,205]);
  for(const {state} of [firstGuide,commands,secondGuide]) {
    assert.doesNotMatch(JSON.stringify(state),/"top"|"left"/);
  }
});

test('stock list is fetched on first visit only, not on overview',()=>{
  const f=fixture('/?view=overview');
  let loads=0;
  startDeskNavigation(f.doc,f.win,async()=>{},async()=>{loads++});
  assert.equal(loads,0);
  f.click('universe');
  f.click('overview');
  f.click('universe');
  assert.equal(loads,1);
});

test('dashboard keeps every prior direct link in one of seven sections and retains import and guide elements', async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const nav=html.match(/<nav class="desk-nav"[^>]*>(.*?)<\/nav>/s)[1];
  assert.equal([...nav.matchAll(/<a\b/g)].length,7);
  const menus=[...html.matchAll(/<nav[^>]*>(.*?)<\/nav>/gs)].map(m=>m[1]).join('');
  assert.deepEqual([...new Set([...menus.matchAll(/data-desk-route="([^"]+)"/g)].map(m=>m[1]))].sort(),[...names].sort());
  assert.match(menus,/href="\/research.html">전략 실험실/);
  assert.deepEqual([...html.matchAll(/data-desk-view="([^"]+)"/g)].map(x=>x[1]).sort(),[...names].sort());
  assert.equal((html.match(/id="desktop-file"/g)||[]).length,1);
  assert.equal((html.match(/id="guide-text"/g)||[]).length,1);
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
  assert.equal(new Set(ids).size,ids.length);
});

test('flow lane anchors restore after graph mount, support Back and reset via the top menu',()=>{
  const f=fixture('/?keep=1&view=flow#krx-flow-rules');
  startDeskNavigation(f.doc,f.win);
  const events=[];
  f.anchors.set('krx-flow-rules',{
    focus(options){events.push(['focus',options.preventScroll])},
    scrollIntoView(options){events.push(['scroll',options.block])},
  });
  f.events.load();
  assert.deepEqual(events,[['scroll','start']]);
  const deepLinkState=f.win.history.state;
  f.win.scrollY=731;
  f.events.scroll?.();
  f.win.location.href=origin+'/?keep=1&view=flow';
  f.events.popstate();
  assert.equal(f.focused.at(-1)[0],'flow');
  assert.equal(f.views.at(-1).top,0);
  f.win.location.href=origin+'/?keep=1&view=flow#krx-flow-rules';
  f.win.history.state=deepLinkState;
  f.events.popstate();
  assert.deepEqual(events.slice(-2),[['focus',true],['scroll','start']]);
  assert.equal(f.win.scrollY,0,'history coordinates do not override an explicit flow anchor');
  assert.equal(f.click('flow'),true);
  assert.equal(f.win.location.href,origin+'/?keep=1&view=flow');
  f.win.location.href=origin+'/?view=commands#krx-flow-rules';
  f.events.popstate();
  assert.deepEqual(active(f.nodes),['commands']);
  assert.equal(events.length,3);
});


test('bare root serves the new single dashboard while every old dashboard view keeps an explicit entry',async()=>{
  const config=JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
  const exactRoot=config.routes.filter(route=>route.src==='^/$');
  assert.deepEqual(exactRoot,[
    {src:'^/$',has:[{type:'query',key:'view'}],dest:'/index.html'},
    {src:'^/$',dest:'/home.html'},
  ]);
  assert.ok(config.routes.indexOf(exactRoot[1])<config.routes.findIndex(route=>route.handle==='filesystem'));
  assert.equal(config.routes[0].headers['X-Content-Type-Options'],'nosniff');
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(html,/<a href="\/" class="brand">/);
  assert.match(html,/data-desk-route="overview" href="\/\?view=overview"/);
});

test('deferred renderer restores only the current flow anchor even after page load',async()=>{
  for(const leave of [false,true]){
    const f=fixture('/?view=flow#krx-flow-rules'),scrolled=[];
    let resolve;const pending=new Promise(r=>{resolve=r;});
    startDeskNavigation(f.doc,f.win,async()=>{},async()=>{},view=>view==='flow'?pending:null);
    f.events.load();
    if(leave)f.click('guide');
    f.anchors.set('krx-flow-rules',{scrollIntoView(){scrolled.push('rules');}});
    resolve(true);await pending;
    assert.deepEqual(scrolled,leave?[]:['rules']);
  }
});
