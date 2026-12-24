// 브라우저 없이 index.html과 app.js를 함께 돌려 보기 위한 아주 작은 DOM. 화면 배치는 다루지 않는다.
const voids=new Set(['meta','link','img','input','br','wbr','hr']);
const kebab=name=>name.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());

class Node {
  constructor(tag,doc){this.tagName=tag;this.ownerDocument=doc;this.attrs=new Map();this.childNodes=[];this.parentElement=null;this.events={};
    this.style={setProperty(key,value){this[key]=value;},removeProperty(key){delete this[key];}};
    this.dataset=new Proxy({},{get:(_,key)=>typeof key==='string'?this.attrs.get('data-'+kebab(key)):undefined,
      set:(_,key,value)=>{this.attrs.set('data-'+kebab(key),String(value));return true;},
      deleteProperty:(_,key)=>{this.attrs.delete('data-'+kebab(key));return true;}});
    this.classList={add:(...names)=>{this.className=[...new Set([...this.className.split(' ').filter(Boolean),...names])].join(' ');}};
    this.clientWidth=0;this.clientHeight=0;this.offsetWidth=0;this.value='';}
  getAttribute(name){return this.attrs.get(name)??null;}
  setAttribute(name,value){this.attrs.set(name,String(value));}
  removeAttribute(name){this.attrs.delete(name);}
  hasAttribute(name){return this.attrs.has(name);}
  get id(){return this.attrs.get('id')??'';} set id(value){this.attrs.set('id',value);}
  get className(){return this.attrs.get('class')??'';} set className(value){this.attrs.set('class',value??'');}
  get hidden(){return this.attrs.has('hidden');} set hidden(value){value?this.attrs.set('hidden',''):this.attrs.delete('hidden');}
  get open(){return this.attrs.has('open');} set open(value){value?this.attrs.set('open',''):this.attrs.delete('open');}
  get children(){return this.childNodes.filter(node=>node instanceof Node);}
  get tBodies(){return this.children.filter(node=>node.tagName==='tbody');}
  get textContent(){return this.childNodes.map(node=>node instanceof Node?node.textContent:node.data).join('');}
  set textContent(value){this.replaceChildren(...(value==null||value===''?[]:[String(value)]));}
  get isConnected(){return this===this.ownerDocument.body||Boolean(this.parentElement?.isConnected);}
  // 자신이나 조상이 hidden이면 화면에 없다.
  get offsetParent(){let node=this;while(node){if(node.hidden)return null;node=node.parentElement;}return this.ownerDocument.body;}
  append(...nodes){for(const node of nodes){const item=node instanceof Node||node?.data!=null?node:{data:String(node)};
    if(item instanceof Node){item.remove();item.parentElement=this;}this.childNodes.push(item);}}
  replaceChildren(...nodes){for(const node of this.children)node.parentElement=null;this.childNodes=[];this.append(...nodes);this.ownerDocument.mutations++;}
  remove(){const parent=this.parentElement;if(parent)parent.childNodes=parent.childNodes.filter(node=>node!==this);this.parentElement=null;}
  contains(node){while(node){if(node===this)return true;node=node.parentElement;}return false;}
  matches(selector){return selector.split(',').some(one=>chain(this,one.trim().split(/\s+/)));}
  closest(selector){let node=this;while(node){if(node.matches(selector))return node;node=node.parentElement;}return null;}
  querySelectorAll(selector){return this.children.flatMap(node=>[...(node.matches(selector)?[node]:[]),...node.querySelectorAll(selector)]);}
  querySelector(selector){return this.querySelectorAll(selector)[0]??null;}
  addEventListener(type,run){(this.events[type]??=[]).push(run);}
  dispatch(type,event={}){return Promise.all((this.events[type]??[]).map(run=>run({type,target:this,preventDefault(){},...event})));}
  click(){this.dispatch('click');this.onclick?.();this.ownerDocument.dispatch('click',{target:this,button:0});}
  focus(){this.ownerDocument.activeElement=this;}
  getBoundingClientRect(){return {height:0,width:0};}
  scrollTo(){} scrollIntoView(){}
  getContext(){return new Proxy({},{get:(_,key)=>key==='createLinearGradient'?()=>({addColorStop(){}}):()=>{},set:()=>true});}
}
function simple(node,part){
  const text=part.replace(/:not\(\[([a-z-]+)\]\)/g,(_,name)=>node.hasAttribute(name)?'!':'');
  if(text.includes('!'))return false;
  const pieces=text.match(/^[a-z0-9]+|[.#][\w-]+|\[[^\]]+\]/g)??[];
  if(pieces.join('')!==text)throw Error('unsupported selector '+part);
  return pieces.every(piece=>{
    if(piece[0]==='.')return node.className.split(' ').includes(piece.slice(1));
    if(piece[0]==='#')return node.id===piece.slice(1);
    if(piece[0]!=='[')return node.tagName===piece;
    const [name,value]=piece.slice(1,-1).split('=');
    return node.hasAttribute(name)&&(value===undefined||node.getAttribute(name)===value.replace(/"/g,''));
  });
}
function chain(node,parts){
  if(!simple(node,parts.at(-1)))return false;
  if(parts.length===1)return true;
  let parent=node.parentElement;
  while(parent){if(chain(parent,parts.slice(0,-1)))return true;parent=parent.parentElement;}
  return false;
}

export function legacyDesk(html){
  const doc={mutations:0,events:{},hidden:false,
    addEventListener:Node.prototype.addEventListener,dispatch(type,event){return Promise.all((this.events[type]??[]).map(run=>run(event)));},
    createElement:tag=>new Node(tag,doc),createElementNS:(_,tag)=>new Node(tag,doc),createTextNode:text=>({data:String(text)}),
    getElementById:id=>doc.body.querySelector('#'+id),querySelector:s=>doc.body.querySelector(s),querySelectorAll:s=>doc.body.querySelectorAll(s)};
  doc.body=new Node('body',doc);
  let at=doc.body;
  const source=html.slice(html.indexOf('>',html.indexOf('<body'))+1,html.indexOf('</body>'));
  for(const [token,close,tag,attrs] of source.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|[^<]+/g)){
    if(!tag)at.append(token);
    else if(close)at=at.parentElement??at;
    else{
      const node=new Node(tag,doc);
      for(const [,name,value] of attrs.matchAll(/([a-z-]+)(?:="([^"]*)")?/g))node.setAttribute(name,value??'');
      at.append(node);if(!voids.has(tag))at=node;
    }
  }
  doc.activeElement=doc.body;
  return doc;
}
