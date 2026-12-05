// Local ledger evidence only; never forwards the full budget/operator result.
import {lstat,open,opendir} from 'node:fs/promises';
import {join} from 'node:path';
import {budgetTier,dailyUsage} from '../public/krx-budget.js';
import {krxBudgetReceiptTime,parseKrxObservationBudgetReceipt as verify} from '../public/krx-budget-receipt.js';
const halfHour=1800000,capBytes=128*1024,roles=['full','urgent'];
const code=()=>Error('unreadable-local-budget-source');
const same=(a,b)=>a.length===b.length&&a.every((element,i)=>element===b[i]);
export function makeKrxObservationBudgetReceipt(now,{claims,usage}={}){
  if(!(now instanceof Date)||!Number.isFinite(+now))throw Error('invalid-budget-clock');
  const {date:day,slotAt}=krxBudgetReceiptTime(+now);
  const base={version:1,kind:'krx-observation-budget-receipt',market:'KRX',scope:'local-reservations',
    readAt:now.toISOString(),day,slotAt,usageRecordAt:null,guardState:'unknown',counts:null};
  const unknown=()=>verify(base,{now:+now});
  if(!Array.isArray(claims)||claims.length>128)return unknown();
  const slot=Math.floor(+now/halfHour), counts=()=>({ordinary:0,urgent:0});
  const dayAutomatic=counts(),slotAll=counts(),slotAutomatic=counts();
  let total=0, protectedUsed=0,lastClaimAt=null,anyUrgent=false;
  for(const x of claims){
    const claimed=Date.parse(x?.claimedAt);
    if(!x||!roles.includes(x.role)||typeof x.automatic!=='boolean'||!Number.isSafeInteger(x.slot)||
      !Number.isFinite(claimed)||new Date(claimed).toISOString()!==x.claimedAt||claimed>+now||
      krxBudgetReceiptTime(claimed).date!==day||Math.floor(claimed/halfHour)!==x.slot||
      !Number.isSafeInteger(x.reserveBps)||x.reserveBps<=0||x.reserveBps>dailyUsage.cap||
      !Number.isSafeInteger(x.protectedUsedBps)||x.protectedUsedBps<x.reserveBps||x.protectedUsedBps>dailyUsage.cap)return unknown();
    const lane=x.role==='full'?'ordinary':'urgent';
    if(x.automatic)dayAutomatic[lane]++;
    if(x.slot===slot){slotAll[lane]++;if(x.automatic)slotAutomatic[lane]++;}
    total+=x.reserveBps;protectedUsed=Math.max(protectedUsed,x.protectedUsedBps);
    if(!lastClaimAt||lastClaimAt<x.claimedAt)lastClaimAt=x.claimedAt;
    anyUrgent ||= x.role==='urgent';
  }
  const checked=Date.parse(usage?.checkedAt);
  if(Number.isFinite(checked)&&checked<=+now&&new Date(checked).toISOString()===usage.checkedAt&&
    krxBudgetReceiptTime(checked).date===day){
    base.usageRecordAt=usage.checkedAt;
    const tier=budgetTier(usage,now,{reservedBps:Math.max(total,protectedUsed),lastClaimAt,
      protectedUrgentBps:anyUrgent?0:dailyUsage.urgent}).tier;
    base.guardState=tier==='observe'?'rules-only':tier==='urgent'?'urgent-only':tier;
  }
  try{return verify({...base,counts:{dayAutomatic,slotAll,slotAutomatic}},{now:+now});}
  catch{return verify({...base,usageRecordAt:null,guardState:'unknown',counts:null},{now:+now});}
}

async function readRegular(path,fs,{missing=false}={}){
  let opened;
  try{
    const entry=await fs.lstat(path);
    if(!entry.isFile()||entry.nlink!==1||entry.size<2||entry.size>capBytes)throw code();
    opened=await fs.open(path,'r');
    const current=await opened.stat();
    if(!current.isFile()||current.nlink!==1||entry.dev!==current.dev||entry.ino!==current.ino||entry.size!==current.size)throw code();
    const out=Buffer.alloc(entry.size+1);let used=0;
    while(used<out.length){
      const {bytesRead}=await opened.read(out,used,out.length-used,used);
      if(!bytesRead)break;
      used+=bytesRead;
    }
    if(used!==entry.size)throw code();
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(out.subarray(0,used)));
  }catch(error){
    if(missing&&error.code==='ENOENT')return null;
    throw code();
  }finally{await opened?.close();}
}

export async function readKrxObservationBudgetReceipt(root,{now=new Date(),fs}={}){
  const access=fs??{lstat,open,opendir};
  const {date:day}=krxBudgetReceiptTime(+now),dated=join(root,day),ledger=join(dated,'claims');
  try {
    for(const path of [root,dated,ledger])if(!(await access.lstat(path)).isDirectory())throw code();
    const recent=async()=>{
      const result=[];let scanned=0;
      const directory=await access.opendir(ledger);
      for await(const hit of directory){
        if(++scanned>256)throw code();
        if(!/^\d+(?:-\d+)?\.json$/.test(hit.name))continue;
        if(!hit.isFile()||result.length>=128)throw code();
        result.push(hit.name);
      }
      return result.sort();
    };
    const before=await recent(),claims=[];
    for(const name of before){
      const record=await readRegular(join(ledger,name),access);
      if(!record||Number(name.split(/[.-]/)[0])!==record.slot)throw code();
      claims.push(record);
    }
    const usage=await readRegular(join(root,day+'-usage.json'),access,{missing:true});
    if(!same(before,await recent()))throw code();
    return makeKrxObservationBudgetReceipt(now,{claims,usage});
  }catch{return makeKrxObservationBudgetReceipt(now);}
}
