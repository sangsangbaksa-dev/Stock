// A private, single-account KIS VTS ledger. Never share the synthetic journal
// or treat an acknowledgement (including an acknowledgement of cancel) as a fill.
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,readdirSync,writeSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {krxPaperDay,krxPaperTime} from '../public/krx-paper-execution.js';
import {krxSymbol} from '../public/krx-result.js';
import {kisPreviewLimits,shareTick} from './krx-kis-plan.js';

const schema='CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,payload TEXT NOT NULL CHECK(length(payload)<=1024)) STRICT';
const digest=(prior,body)=>createHash('sha256').update(prior).update(body).digest('hex');
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const iso=ms=>new Date(ms).toISOString();
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
function fail(code='ledger-invalid'){
  throw Object.assign(Error('모의투자 주문 원장과 대조 상태를 확인하세요. 재전송하지 마세요.'),{code});
}
function check(ok){if(!ok)fail();}
function safe(action){
  try{return action();}
  catch(error){
    fail(['duplicate','unresolved','daily-limit'].includes(error?.code)?error.code:'ledger-invalid');
  }
}

function validateIntent(input,at){
  const {symbol,side,shares,limitKrw,initialShares}=input,stamp=krxPaperTime(input.checkedAt);
  check(stamp<=at&&krxPaperDay(stamp)===krxPaperDay(at)&&krxSymbol(symbol)&&['buy','sell'].includes(side)&&
    natural(shares)&&shares>0&&shares<=kisPreviewLimits.maxShares&&natural(limitKrw)&&limitKrw>0&&
    limitKrw*shares<=kisPreviewLimits.maxOrderKrw&&limitKrw%shareTick(limitKrw)===0&&natural(initialShares)&&
    (side==='sell'?initialShares>=shares:natural(initialShares+shares)));
  return {checkedAt:iso(stamp),symbol,side,shares,limitKrw,initialShares,...(input.cancelProbe===true?{cancelProbe:true}:{})};
}

function validateRef(input,reserved,at){
  const {branchNo,orderNo,orderedAt}=input,time=krxPaperTime(orderedAt);
  check(typeof branchNo==='string'&&/^\d{5}$/.test(branchNo)&&Number(branchNo)>0&&
    typeof orderNo==='string'&&/^\d{1,10}$/.test(orderNo)&&Number(orderNo)>0&&
    time%1000===0&&time<=at&&time>=Math.floor(reserved/1000)*1000&&krxPaperDay(time)===krxPaperDay(reserved));
  return {branchNo,orderNo,orderedAt:iso(time)};
}

function validateCounts(input,{intent,counts}){
  const {filledShares:f,cancelledShares:c,rejectedShares:r,remainingShares:m,filledAmountKrw:a}=input;
  check([f,c,r,m,a].every(natural)&&f+c+r+m===intent.shares&&c>=(counts?.cancelledShares??0)&&
    r>=(counts?.rejectedShares??0)&&m<=(counts?.remainingShares??intent.shares));
  // Check each newly filled slice against the limit. A valid average could
  // otherwise conceal a later impossible price or a revision to a past fill.
  const delta=f-(counts?.filledShares??0),amount=a-(counts?.filledAmountKrw??0);
  check(delta===0?amount===0:delta>0&&amount>=delta&&
    (intent.side==='buy'?amount<=delta*intent.limitKrw:amount>=delta*intent.limitKrw));
  return {filledShares:f,cancelledShares:c,rejectedShares:r,remainingShares:m,filledAmountKrw:a};
}

function advance(book,{op,id,at,value}){
  check(natural(at)&&at>=book.lastAt&&uuid(id));
  book.lastAt=at;
  const day=krxPaperDay(at),item=book.pending;
  if(op==='reserve'){
    const intent=validateIntent(value,at),key=intent.symbol+'|'+intent.checkedAt;
    if(book.keys.has(key))fail('duplicate');
    if(item)fail('unresolved');
    const spent=book.days.get(day)??{dayCount:0,dayNotionalKrw:0};
    spent.dayCount++;
    spent.dayNotionalKrw+=intent.limitKrw*intent.shares;
    if(intent.cancelProbe){
      const prior=book.completed.filter(entry=>entry.day===day);
      check(spent.dayCount===3&&intent.side==='buy'&&intent.initialShares===0&&intent.shares===1&&intent.limitKrw<=100000&&
        prior.length===2&&prior.every(({intent:i,counts},n)=>i.symbol===intent.symbol&&i.side===(n?'sell':'buy')&&
          i.initialShares===n&&i.shares===1&&counts.filledShares===1&&i.limitKrw<=100000));
    }
    if(spent.dayCount>kisPreviewLimits.maxOrdersPerDay+(intent.cancelProbe?1:0)||spent.dayNotionalKrw>kisPreviewLimits.maxDailyKrw)fail('daily-limit');
    const before=book.balances.get(day+'|'+intent.symbol);
    check(!book.ids.has(id)&&(before===undefined||before===intent.initialShares));
    book.days.set(day,spent);book.keys.add(key);book.ids.add(id);
    book.reserved=at;
    book.pending={id,day,intent,ref:null,counts:null,cancelClaimed:false};
    return {op,id,at,value:intent};
  }
  check(item&&item.id===id);
  if(op==='accept'){
    check(!item.ref);
    const ref=validateRef(value,book.reserved,at),key=item.day+'|'+ref.branchNo+'|'+ref.orderNo.padStart(10,'0');
    check(!book.refs.has(key));
    book.refs.add(key);item.ref=ref;
    return {op,id,at,value:ref};
  }
  check(item.ref);
  if(op==='observe'){
    item.counts=validateCounts(value,item);
    return {op,id,at,value:item.counts};
  }
  check(item.counts);
  if(op==='cancel'){
    if(item.cancelClaimed)fail('duplicate');
    // Another process can receive a fill between the transport's last read
    // and this lock. Do not consume the claim for an outdated request body.
    const {remainingShares,cancelledShares,rejectedShares}=item.counts;
    check(item.day===day&&remainingShares>0&&!cancelledShares&&!rejectedShares&&
      (value===undefined||value===remainingShares));
    item.cancelClaimed=true;
    return {op,id,at};
  }
  const {intent,counts}=item;
  check(op==='finish'&&counts.remainingShares===0&&natural(value)&&
    value===intent.initialShares+(intent.side==='buy'?counts.filledShares:-counts.filledShares));
  book.completed.push(item);
  book.balances.set(day+'|'+intent.symbol,value);
  book.pending=null;
  return {op,id,at,value};
}

// Keep a separate, fsynced checkpoint for each event. An interrupted commit
// that leaves the two files inconsistent must stop dispatch, not reset history.
// This detects local damage or replacement, not a rewrite of all private state.
const stat=path=>lstatSync(path,{bigint:true});
const identity=st=>st.dev+':'+st.ino;
function privateEntry(st,dir=false){
  check((dir?st.isDirectory():st.isFile()&&st.nlink===1n)&&(process.platform==='win32'||(st.mode&0o077n)===0n));
  return identity(st);
}
function storage(dir,binding){
  check(typeof dir==='string'&&dir.length&&typeof binding==='string'&&/^[a-f0-9]{64}$/.test(binding));
  const folder=join(dir,'vts-ledger'),file=join(folder,'entries.sqlite'),anchor=join(dir,'vts-ledger.identity');
  privateEntry(stat(dir),true);
  let fresh=false;
  try{privateEntry(stat(folder),true);}
  catch(error){
    if(error.code!=='ENOENT')throw error;
    // Loss of only the scope is an incomplete recovery, never a fresh ledger.
    try{stat(anchor);fail();}catch(e){if(e.code!=='ENOENT')throw e;}
    mkdirSync(folder,{mode:0o700});
    fresh=true;
  }
  if(fresh){
    closeSync(openSync(anchor,'wx',0o600));
    closeSync(openSync(file,'wx',0o600));
  }
  const fingerprint=()=>[privateEntry(stat(dir),true),privateEntry(stat(folder),true),
    privateEntry(stat(file)),privateEntry(stat(anchor))].join('|');
  const expected=fingerprint(),head=digest('vts-order-ledger-v1|'+binding,expected);
  function verify(){
    check(fingerprint()===expected);
    for(const name of readdirSync(folder)){
      check(name==='entries.sqlite'||name==='entries.sqlite-journal');
      privateEntry(stat(join(folder,name)));
    }
  }
  function append(line){
    verify();
    const fd=openSync(anchor,'r+');
    try{
      const st=fstatSync(fd,{bigint:true});
      check(privateEntry(st)===identity(stat(anchor))&&st.size<16777216n);
      check(writeSync(fd,line+'\n',Number(st.size),'utf8')===65);
      fsyncSync(fd);
    }finally{closeSync(fd);}
  }
  verify();
  if(fresh)append(head);
  else check(stat(file).size>0n);
  function checkpoints(){
    const size=stat(anchor).size;
    check(size>0n&&size<=16777216n&&size%65n===0n);
    const lines=readFileSync(anchor,'utf8').split('\n');
    check(lines.pop()===''&&lines[0]===head&&BigInt(lines.length*65)===size);
    return lines;
  }
  return {file,fresh,verify,append,checkpoints};
}

function replay(db,lines){
  const tables=db.prepare("SELECT sql FROM sqlite_schema WHERE name!='sqlite_sequence'").all();
  check(tables.length===1&&tables[0].sql===schema&&db.prepare('PRAGMA quick_check').get().quick_check==='ok');
  const book={completed:[],pending:null,keys:new Set(),ids:new Set(),refs:new Set(),days:new Map(),balances:new Map(),lastAt:0};
  let seq=0;
  for(const {seq:n,payload} of db.prepare('SELECT seq,payload FROM events ORDER BY seq').iterate()){
    check(n===++seq&&lines[n]===digest(lines[n-1],payload));
    check(payload===JSON.stringify(advance(book,JSON.parse(payload))));
  }
  const cursor=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='events'").all();
  check(lines.length===seq+1&&(seq?cursor.length===1&&cursor[0].seq===seq:cursor.length===0));
  return book;
}

// Only the handle that reserved can bind a direct submit response. A reservation
// without a matched reference after a crash is deliberately left unresolved.
export function openVtsLedger(dir,binding){
  return safe(()=>{
    const store=storage(dir,binding),db=new DatabaseSync(store.file,{timeout:1500});
    let owned,closed=false;
    function close(){
      if(!closed){closed=true;db.close();}
    }
    function transact(op,now,id,value){
      return safe(()=>{
        check(!closed);store.verify();
        db.exec('BEGIN IMMEDIATE');
        try{
          store.verify();
          if(op==='open'&&store.fresh)db.exec(schema);
          const lines=store.checkpoints(),book=replay(db,lines);
          let result;
          if(op!=='open'){
            check(now instanceof Date&&natural(+now)&&+now>=book.lastAt);
            if(op==='inspect'){
              const totals=book.days.get(krxPaperDay(+now))??{dayCount:0,dayNotionalKrw:0};
              result={pending:book.pending,...totals};
            }else{
              if(op==='accept')check(owned===id);
              const pending=book.pending,previous=pending?.counts;
              const event=advance(book,{op,id,at:+now,value});
              result=book.pending??pending;
              if(op!=='observe'||JSON.stringify(previous)!==JSON.stringify(event.value)){
                const payload=JSON.stringify(event);
                db.prepare('INSERT INTO events(payload) VALUES(?)').run(payload);
                store.append(digest(lines.at(-1),payload));
              }
            }
          }
          db.exec('COMMIT');
          store.verify();
          if(op==='reserve')owned=id;
          return result;
        }catch(error){
          if(db.isTransaction)db.exec('ROLLBACK');
          throw error;
        }
      });
    }
    try{
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL');
      transact('open');
    }catch(error){close();throw error;}
    return {
      inspect:(now=new Date())=>transact('inspect',now),
      reserve:(intent,now=new Date())=>transact('reserve',now,randomUUID(),intent),
      accept:(id,ref,now=new Date())=>transact('accept',now,id,ref),
      observe:(id,counts,now=new Date())=>transact('observe',now,id,counts),
      claimCancel:(id,now=new Date(),expectedRemaining)=>transact('cancel',now,id,expectedRemaining),
      finish:(id,shares,now=new Date())=>transact('finish',now,id,shares),
      close:()=>safe(close)
    };
  });
}
