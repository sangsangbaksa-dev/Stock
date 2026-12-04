import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {deskViewUrl,readDeskView,startDeskNavigation} from '../public/navigation.js';

const origin = 'https://market-desk.test';
const names = ['overview','universe','latest-decision','comparison','portfolio','flow','team','ops','guide','commands','account'];

function fixture(url) {
  const focused = [], views = [], clicks = {}, events = {}, entries = [], anchors = new Map();
  const nodes = names.map(name=>({dataset:{deskView:name},hidden:false,
    querySelector(selector){return selector==='[data-view-heading]'?{focus(options){focused.push([name,options])}}:null}}));
  const links = names.map(name=>({dataset:{deskRoute:name}, textContent:name,
    setAttribute(name,value){this[name]=value}, removeAttribute(name){delete this[name]},
    hasAttribute(name){return Boolean(this[name])}, closest(){return this}}));
  const doc = {title:'Market Desk', querySelectorAll(selector){return selector==='.desk-nav a[data-desk-route]'?links:nodes},
    getElementById(id){return anchors.get(id)},
    addEventListener(type,fn){clicks[type]=fn}};
  const win = {
    location:{href:origin+url}, scrollTo(options){views.push(options)},
    history:{scrollRestoration:'auto',
      pushState(_state,_title,next){entries.push(next.href);win.location.href=next.href},
      replaceState(_state,_title,next){win.location.href=next.href}},
    addEventListener(type,fn){events[type]=fn}
  };
  const click = (name,overrides={})=>{
    let handled=false;
    clicks.click({button:0,target:links.find(node=>node.dataset.deskRoute===name),preventDefault(){handled=true},...overrides});
    return handled;
  };
  return {doc,win,nodes,links,focused,views,events,entries,click,anchors};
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
  assert.equal(f.links[1]['aria-current'],'page');
  assert.equal(f.click('team',{ctrlKey:true}),false);
  assert.equal(f.click('latest-decision'),true);
  assert.deepEqual(active(f.nodes),['latest-decision']);
  assert.equal(f.links[1]['aria-current'],undefined);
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

test('dashboard keeps one matching link per view and actual import and guide elements', async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const nav=html.match(/<nav class="desk-nav"[^>]*>(.*?)<\/nav>/s)[1];
  assert.deepEqual([...nav.matchAll(/data-desk-route="([^"]+)"/g)].map(x=>x[1]),names);
  assert.deepEqual([...html.matchAll(/data-desk-view="([^"]+)"/g)].map(x=>x[1]),names);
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
  f.win.location.href=origin+'/?keep=1&view=flow';
  f.events.popstate();
  assert.equal(f.focused.at(-1)[0],'flow');
  assert.equal(f.views.at(-1).top,0);
  f.win.location.href=origin+'/?keep=1&view=flow#krx-flow-rules';
  f.events.popstate();
  assert.deepEqual(events.slice(-2),[['focus',true],['scroll','start']]);
  assert.equal(f.click('flow'),true);
  assert.equal(f.win.location.href,origin+'/?keep=1&view=flow');
  f.win.location.href=origin+'/?view=commands#krx-flow-rules';
  f.events.popstate();
  assert.deepEqual(active(f.nodes),['commands']);
  assert.equal(events.length,3);
});


test('bare root can serve the landing page while every dashboard view has an explicit entry',async()=>{
  const config=JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
  const exactRoot=config.routes.filter(route=>route.src==='^/$');
  assert.deepEqual(exactRoot,[
    {src:'^/$',has:[{type:'query',key:'view'}],dest:'/index.html'},
    {src:'^/$',dest:'/landing.html'},
  ]);
  assert.ok(config.routes.indexOf(exactRoot[1])<config.routes.findIndex(route=>route.handle==='filesystem'));
  assert.equal(config.routes[0].headers['X-Content-Type-Options'],'nosniff');
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(html,/<a href="\/" class="brand">/);
  assert.match(html,/data-desk-route="overview" href="\/\?view=overview"/);
});
