// One local synthetic account per folder. Never connect this rehearsal journal
// to a live account. In particular, a simulated acknowledgement is not a fill.
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,lstatSync,mkdirSync,openSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {krxSymbol} from '../public/krx-result.js';
import {krxPaperDay,krxPaperObject,krxPaperPrice,krxPaperTime} from '../public/krx-paper-execution.js';
import {kisPreviewLimits} from './krx-kis-plan.js';

const schema='CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL CHECK(length(payload)<=1024), digest TEXT NOT NULL) STRICT';
const session=randomUUID();
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const check=ok=>{if(!ok)throw Error();};
const nonnegative=n=>Number.isSafeInteger(n)&&n>=0;
const digest=(previous,payload)=>createHash('sha256').update(previous).update(payload).digest('hex');
const key=order=>order.checkedAt+'|'+order.symbol;
const summary=({ids,pending,dayCount,dayNotionalKrw})=>{
  if(!pending)return {count:ids.size,dayCount,dayNotionalKrw,unresolved:null};
  const {state,id,checkedAt,reservedAt,symbol,side,shares,limitKrw,initialShares,filledShares}=pending;
  return {count:ids.size,dayCount,dayNotionalKrw,unresolved:{state,id,checkedAt,reservedAt,symbol,side,shares,limitKrw,initialShares,filledShares}};
};

// Deliberately project fields rather than persisting arbitrary requests, broker
// payloads or error messages. Equivalent ISO offsets identify the same decision.
function intentFields(input,at){
  check(krxPaperObject(input));
  const {checkedAt,symbol,side,shares,limitKrw,initialShares}=input,stamp=krxPaperTime(checkedAt);
  check(stamp<=at&&krxSymbol(symbol)&&['buy','sell'].includes(side)&&nonnegative(shares)&&shares>0&&
    shares<=kisPreviewLimits.maxShares&&krxPaperPrice(limitKrw)&&shares*limitKrw<=kisPreviewLimits.maxOrderKrw&&
    nonnegative(initialShares)&&
    (side==='sell'?initialShares>=shares:Number.isSafeInteger(initialShares+shares)));
  return {checkedAt:new Date(stamp).toISOString(),symbol,side,shares,limitKrw,initialShares};
}

// Pin the full acknowledgement, including on the first matched inquiry after
// a lost response. Two internally consistent messages can still refer to
// different orders. A later timeout must retain the first identity.
function orderReference(book,prior,input,at,required){
  let {orderNo,branchNo,orderedAt}=input;
  if(!required&&orderNo==null&&branchNo==null&&orderedAt==null){
    return {orderNo:prior.orderNo,branchNo:prior.branchNo,orderedAt:prior.orderedAt};
  }
  check(typeof orderNo==='string'&&/^\d{1,10}$/.test(orderNo)&&/[1-9]/.test(orderNo)&&
    typeof branchNo==='string'&&/^\d{5}$/.test(branchNo)&&/[1-9]/.test(branchNo));
  const orderTime=krxPaperTime(orderedAt),reserved=Date.parse(prior.reservedAt);
  check(orderTime%1000===0&&krxPaperDay(orderTime)===prior.day&&orderTime<=at&&
    orderTime>=Math.floor(reserved/1000)*1000&&orderTime-reserved<30_000);
  orderedAt=new Date(orderTime).toISOString();
  orderNo=orderNo.padStart(10,'0');
  const orderKey=prior.day+'|'+orderNo;
  if(prior.orderNo===null){
    check(!book.orders.has(orderKey));
    book.orders.add(orderKey);
  }else check(prior.orderNo===orderNo&&prior.branchNo===branchNo&&prior.orderedAt===orderedAt);
  return {orderNo,branchNo,orderedAt};
}

function apply(book,kind,id,at,input){
  check(Number.isSafeInteger(at)&&at>=book.lastAt&&at<=book.now&&krxPaperObject(input));
  book.lastAt=at;
  if(kind==='reserve'){
    const intent=intentFields(input,at),day=krxPaperDay(at),owner=input.owner;
    check(!book.pending&&!book.ids.has(key(intent))&&uuid(id)&&uuid(owner)&&!book.usedIds.has(id));
    check(!book.positions.has(intent.symbol)||book.positions.get(intent.symbol)===intent.initialShares);
    book.positions.set(intent.symbol,intent.initialShares);
    book.ids.set(key(intent),id);
    book.usedIds.add(id);
    book.pending={id,owner,...intent,day,reservedAt:new Date(at).toISOString(),state:'reserved',
      orderNo:null,branchNo:null,orderedAt:null,filledShares:0};
    if(day===book.day){
      book.dayCount++;
      book.dayNotionalKrw+=intent.shares*intent.limitKrw;
      check(nonnegative(book.dayNotionalKrw));
    }
    return {kind,id,at,owner,...intent};
  }
  const prior=book.pending;
  check(prior&&prior.id===id);
  const {state}=input;
  let {filledShares}=input,proof;
  if(kind==='outcome'){
    // A timeout may follow an acknowledgement or a partial fill. No second
    // response can clear that uncertainty. Only explicit reconciliation can.
    check(state==='unknown'&&['reserved','accepted','partial'].includes(prior.state)||
      prior.state==='reserved'&&['accepted','rejected'].includes(state));
    if(filledShares===undefined)filledShares=prior.filledShares;
    check(filledShares===prior.filledShares);
  }else{
    check(kind==='reconcile');
    proof=intentFields(input,at);
    check(Object.keys(proof).every(field=>proof[field]===prior[field]));
    check(nonnegative(filledShares)&&prior.filledShares<=filledShares&&filledShares<=prior.shares);
    check((state==='accepted'||state==='rejected')&&filledShares===0||
      state==='partial'&&filledShares>0&&filledShares<prior.shares||
      state==='filled'&&filledShares===prior.shares||
      state==='cancelled'&&filledShares<prior.shares);
  }
  const ref=orderReference(book,prior,input,at,kind==='reconcile'||state==='accepted');
  if(filledShares>prior.filledShares){
    const {symbol,side,limitKrw,initialShares,day}=prior;
    const beforeShares=book.positions.get(symbol);
    // Project only confirmed increments for deterministic offline cash recovery.
    book.fills?.push({day,symbol,side,limitKrw,beforeShares,shares:filledShares-prior.filledShares});
    book.positions.set(symbol,initialShares+(side==='buy'?filledShares:-filledShares));
  }
  book.pending=['filled','cancelled','rejected'].includes(state)?null:{...prior,...ref,state,filledShares};
  return {kind,id,at,...proof,state,...ref,filledShares};
}

// The directory doubles as the initialization marker. A missing or truncated
// file inside an existing journal must never be re-created as an empty history.
function journalPath(folder,create){
  check(typeof folder==='string'&&folder.length>0);
  if(create)mkdirSync(folder,{recursive:true,mode:0o700});
  const scope=join(folder,'kis-synthetic-journal'),path=join(scope,'events.sqlite');
  let fresh=false;
  try{
    check(lstatSync(folder).isDirectory());
    if(create){
      try{mkdirSync(scope,{mode:0o700});fresh=true;}
      catch(error){if(error.code!=='EEXIST')throw error;}
    }
    const dir=lstatSync(scope);
    check(dir.isDirectory()&&(process.platform==='win32'||(dir.mode&0o077)===0));
  }catch(error){if(!create&&error.code==='ENOENT')return null;throw error;}
  if(fresh)closeSync(openSync(path,'wx',0o600));
  for(const name of readdirSync(scope)){
    check(name==='events.sqlite'||name==='events.sqlite-journal');
    const info=lstatSync(join(scope,name));
    check(info.isFile()&&info.nlink===1&&(process.platform==='win32'||(info.mode&0o077)===0));
  }
  const first=lstatSync(path,{bigint:true});
  check(first.isFile()&&first.nlink===1n&&(fresh||first.size>0n));
  const sameFile=()=>{
    const file=lstatSync(path,{bigint:true});
    check(file.isFile()&&file.nlink===1n&&file.dev===first.dev&&file.ino===first.ino);
  };
  return {path,fresh,sameFile};
}

function replay(db,book){
  const tables=db.prepare("SELECT sql FROM sqlite_schema WHERE name!='sqlite_sequence'").all();
  check(tables.length===1&&tables[0].sql===schema&&db.prepare('PRAGMA quick_check').get().quick_check==='ok');
  let seq=0,previous='kis-synthetic-v2';
  // Replay enforces the same transitions on restart. The digest detects
  // accidental changes, not malicious rewriting of the entire local database.
  for(const row of db.prepare('SELECT seq,payload,digest FROM events ORDER BY seq').iterate()){
    check(row.seq===++seq&&row.digest===digest(previous,row.payload));
    const event=JSON.parse(row.payload);
    check(row.payload===JSON.stringify(apply(book,event.kind,event.id,event.at,event)));
    previous=row.digest;
  }
  const cursor=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='events'").all();
  check(seq?cursor.length===1&&cursor[0].seq===seq:cursor.length===0);
  return previous;
}

function operate(folder,now,kind,id,input,limits){
  try{
    check(now instanceof Date&&Number.isSafeInteger(+now));
    const at=+now,book={now:at,day:krxPaperDay(at),lastAt:-Infinity,ids:new Map(),usedIds:new Set(),
      orders:new Set(),positions:new Map(),pending:null,dayCount:0,dayNotionalKrw:0};
    if(kind==='fills')book.fills=[];
    let {maxOrdersPerDay,maxDailyKrw}=kisPreviewLimits;
    if(kind==='reserve'){
      input={...intentFields(input,at),owner:session};
      check(krxPaperObject(limits)&&[Object.prototype,null].includes(Object.getPrototypeOf(limits)));
      // A lower test budget may tighten the preview policy, never relax it.
      for(const [name,value] of Object.entries(limits)){
        check(nonnegative(value));
        if(name==='maxOrdersPerDay')maxOrdersPerDay=Math.min(maxOrdersPerDay,value);
        else if(name==='maxDailyKrw')maxDailyKrw=Math.min(maxDailyKrw,value);
        else check(false);
      }
    }
    const file=journalPath(folder,kind==='reserve');
    if(!file){check(kind==='inspect'||kind==='fills');return book.fills??summary(book);}
    const db=new DatabaseSync(file.path,{timeout:0});
    try{
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
      file.sameFile();
      if(file.fresh)db.exec(schema);
      const previous=replay(db,book);
      if(kind==='inspect')return summary(book);
      if(kind==='fills')return book.fills;
      if(kind==='reserve'){
        if(book.ids.has(key(input)))return {state:'duplicate',id:book.ids.get(key(input))};
        if(book.pending)return {state:'unresolved',id:book.pending.id};
        if(book.dayCount>=maxOrdersPerDay||book.dayNotionalKrw>maxDailyKrw-input.shares*input.limitKrw){
          if(file.fresh)db.exec('COMMIT');
          return {state:'daily-limit'};
        }
        id=randomUUID();
      }
      // After a restart only matched inquiry evidence may settle a reservation.
      // Reading its ID back does not authorize a direct "rejected" response.
      const owner=book.pending?.owner,priorFilled=book.pending?.filledShares;
      const event=apply(book,kind,id,at,input),payload=JSON.stringify(event);
      if(kind==='outcome'&&event.state!=='unknown')check(owner===session);
      db.prepare('INSERT INTO events(payload,digest) VALUES(?,?)').run(payload,digest(previous,payload));
      // No simulated dispatch until this durable reservation has returned.
      db.exec('COMMIT');
      file.sameFile();
      if(kind==='reserve')return {state:'reserved',id};
      const result={state:event.state,id,filledShares:event.filledShares};
      // Only the value replayed inside this transaction can determine the
      // increment. A caller's earlier inspection may predate another process.
      if(kind==='reconcile')result.addedShares=event.filledShares-priorFilled;
      return result;
    }finally{db.close();}
  }catch{
    throw Object.assign(Error('모의 주문 원장·대조 자료·동시 실행 상태를 확인하세요. 재전송하지 마세요.'),{code:'KIS_JOURNAL_BLOCKED'});
  }
}

export const reserveKisIntent=(folder,intent,now=new Date(),limits={})=>operate(folder,now,'reserve',null,intent,limits);
export const recordKisOutcome=(folder,id,outcome,now=new Date())=>operate(folder,now,'outcome',id,outcome);
export const reconcileKisIntent=(folder,id,proof,now=new Date())=>operate(folder,now,'reconcile',id,proof);
export const inspectKisJournal=(folder,now=new Date())=>operate(folder,now,'inspect');
export const readSyntheticKisFills=(folder,now=new Date())=>operate(folder,now,'fills');
