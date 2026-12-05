import test from 'node:test';
import assert from 'node:assert/strict';
import {updateFlow} from '../public/flow.js';

const all=node=>[node,...node.children.flatMap(all)];

test('Escape resets the zoomed mobile map without moving focus or selecting a different role',()=>{
  const previous=globalThis.document;
  const doc={};
  const node=tag=>{
    const values=new Map();
    return {tag,children:[],dataset:{},events:{},attributes:new Map(),textContent:'',
      offsetWidth:320,clientWidth:320,clientHeight:460,scrollCalls:[],visibilityCalls:[],
      style:{setProperty:(key,value)=>values.set(key,value),getPropertyValue:key=>values.get(key)},
      classList:{add(){}},
      setAttribute(key,value){this.attributes.set(key,String(value));},
      getAttribute(key){return this.attributes.get(key)??null;},
      removeAttribute(key){this.attributes.delete(key);},
      addEventListener(key,call){this.events[key]=call;},
      replaceChildren(...nodes){this.children=nodes;},
      append(...nodes){this.children.push(...nodes);},
      focus(){doc.activeElement=this;},
      scrollIntoView(options){this.visibilityCalls.push(options);},
      scrollTo(options){this.scrollCalls.push(options);},
    };
  };
  const graph=node('div'),details=node('div'),badge=node('span'),legend=node('div');
  graph.parentElement={querySelector:key=>key==='.flow-legend'?legend:null};
  Object.assign(doc,{createElement:node,createElementNS:(_,tag)=>node(tag),querySelector:()=>null,
    getElementById:id=>({'flow-map':graph,'flow-details':details,'flow-state':badge})[id]});
  globalThis.document=doc;
  try{
    updateFlow('desktop',null,'KRX');
    const pick=className=>all(graph).find(el=>el.className===className);
    const viewport=pick('krx-network-viewport'),canvas=pick('krx-network-canvas');
    const hint=pick('krx-network-hint');
    const [fit,zoom]=all(graph).filter(el=>el.className==='krx-network-view-button');
    const mapNodes=all(graph).filter(el=>el.dataset.flowNode);
    const gate=mapNodes.find(el=>el.dataset.flowNode==='gate'),last=mapNodes.at(-1);
    function key(target,key,extra={}){
      const event={target,key,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...extra};
      viewport.events.keydown?.(event);
      return event;
    }
    assert.equal(viewport.getAttribute('aria-describedby'),hint.id);
    assert.equal(canvas.dataset.compact,'true');
    assert.equal(fit.getAttribute('aria-pressed'),'true');
    assert.equal(key(last,'Escape').defaultPrevented,false);

    zoom.events.click();
    assert.equal(viewport.dataset.mode,'actual');
    const zoomedHint=hint.textContent;
    last.focus();
    for(const [pressed,extra] of [['ArrowRight',{}],['Escape',{ctrlKey:true}],['Escape',{isComposing:true}]]){
      assert.equal(key(last,pressed,extra).defaultPrevented,false);
      assert.equal(viewport.dataset.mode,'actual');
    }
    assert.equal(key(last,'Escape').defaultPrevented,true);
    assert.equal(viewport.dataset.mode,'fit');
    assert.equal(hint.getAttribute('role'),'status');
    assert.match(zoomedHint,/방향키.*Esc/);
    assert.equal(canvas.dataset.compact,'true');
    assert.equal(fit.getAttribute('aria-pressed'),'true');
    assert.equal(zoom.getAttribute('aria-pressed'),'false');
    assert.match(hint.textContent,/^전체 보기입니다/);
    assert.equal(doc.activeElement,last);
    assert.equal(last.visibilityCalls.length,1);
    assert.equal(last.getAttribute('aria-pressed'),'false');
    assert.equal(gate.getAttribute('aria-pressed'),'true');

    zoom.events.click();
    viewport.focus();
    assert.equal(key(viewport,'Escape').defaultPrevented,true);
    assert.equal(doc.activeElement,viewport);
    assert.equal(viewport.dataset.mode,'fit');
    assert.equal(last.visibilityCalls.length,1);
  }finally{
    if(previous===undefined) delete globalThis.document;
    else globalThis.document=previous;
  }
});
