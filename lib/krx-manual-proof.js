import {createHash,randomUUID} from 'node:crypto';
import {link,mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {seoulDay,validateKrxEntryEligibility} from './krx-universe.js';
import {krxSymbol} from '../public/krx-result.js';
import {juryRoles,krxBarMs,priceOrigin} from '../public/trade-case.js';

const dayMs=86400000, evidenceDays=7;
const receiptId=/^\d{14}$/;
const claimKey=/^\d{1,15}(?:-[1-9]\d{0,2})?$/;
const text=(value,max)=>typeof value==='string'&&!!value.trim()&&value.length<=max&&!/[\u0000-\u001f\u007f]/u.test(value);
const filingUrl=id=>'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+id;
const filingKey=id=>'krx:opendart:'+id;
const digest=raw=>createHash('sha256').update(raw).digest('hex');
const quoted=(time,checkedAt)=>{const age=Date.parse(checkedAt)-Date.parse(time);return age>=0&&age<krxBarMs;};
const positiveChanges=result=>result.rows.filter(row=>row.route==='debate'&&Object.hasOwn(row,'targetBps')&&row.targetBps>row.currentBps);

function officialEntry(value,checkedAt) {
  return value?.source==='OpenDART'&&receiptId.test(value.filingId??'')&&krxSymbol(value.symbol)&&
    value.id===filingKey(value.filingId)&&value.url===filingUrl(value.filingId)&&text(value.title,500)&&
    /^\d{4}-\d\d-\d\d$/.test(value.publishedDate??'')&&value.filingId.startsWith(value.publishedDate.replaceAll('-',''))&&
    Number.isFinite(Date.parse(value.observedAt))&&seoulDay(new Date(value.observedAt))===value.publishedDate&&
    Date.parse(value.observedAt)<=Date.parse(checkedAt)&&Date.parse(checkedAt)-Date.parse(value.observedAt)<evidenceDays*dayMs;
}

// Only exact issuer-linked disclosures observed and cached by the official watcher are independent.
// Receipt day / observed time do not pretend to be publication timestamps or produce urgent signals.
export function pinKrxIndependentEvidence(rows,snapshots,checkedAt) {
  const wanted=new Set(rows.map(row=>row.symbol)), out={};
  for (const snapshot of [...snapshots].sort((a,b)=>Date.parse(b?.checkedAt)-Date.parse(a?.checkedAt))) {
    if(snapshot?.version!==1||snapshot.source!=='OpenDART'||snapshot.complete!==true||
        !Number.isFinite(Date.parse(snapshot.checkedAt))||seoulDay(new Date(snapshot.checkedAt))!==snapshot.day||
        !Array.isArray(snapshot.currentMaterial)||snapshot.currentMaterial.length>5000) continue;
    const conflicts=new Set(Array.isArray(snapshot.conflicts)?snapshot.conflicts:[]);
    const counts=new Map();
    for (const filing of snapshot.currentMaterial) {
      if (receiptId.test(filing?.filingId??'')) counts.set(filing.filingId,(counts.get(filing.filingId)??0)+1);
    }
    for (const filing of snapshot.currentMaterial) {
      if (!wanted.has(filing?.symbol)||conflicts.has(filing.symbol)||counts.get(filing.filingId)!==1||
          !/^\d{8}$/.test(filing.corpCode??'')||filing.publishedDate!==snapshot.day) continue;
      const pin={id:filingKey(filing.filingId),source:'OpenDART',filingId:filing.filingId,
        symbol:filing.symbol,publishedDate:filing.publishedDate,observedAt:snapshot.checkedAt,
        title:filing.title,url:filing.url};
      if (!officialEntry(pin,checkedAt)) continue;
      const list=(out[filing.symbol]??=[]);
      if (list.length<5&&!list.some(item=>item.id===pin.id)) list.push(pin);
    }
  }
  return out;
}

export async function loadKrxIndependentEvidence(folder,rows,checkedAt) {
  const captured=Date.parse(checkedAt);
  if(!Number.isFinite(captured)) return {};
  const days=Array.from({length:evidenceDays},(_,i)=>seoulDay(new Date(captured-i*dayMs)));
  const snapshots=await Promise.all(days.map(day=>readFile(join(folder,'disclosures',day+'.json'),'utf8')
    .then(JSON.parse).catch(()=>null)));
  return pinKrxIndependentEvidence(rows,snapshots,checkedAt);
}

// An early eligibility check, not a judgment on what a cited filing says.
// Candidate windows reuse the same structural and observation-time checks as validation.
export function hasKrxFrozenIndependentBasis(packet,symbol,checkedAt) {
  if(packet.priceEvidenceIds?.[symbol]!==priceOrigin(symbol))return false;
  const docs=packet.independentEvidence?.[symbol];
  if(!Array.isArray(docs)||docs.length>5)return false;
  const occurrences=new Map();
  for(const row of docs){
    if(row?.symbol!==symbol||!officialEntry(row,checkedAt))continue;
    occurrences.set(row.id,(occurrences.get(row.id)??0)+1);
  }
  return [...occurrences.values()].some(count=>count===1);
}

export function validateKrxIndependentBasis(packet,result) {
  for (const row of result.rows.filter(row=>row.route==='debate'&&Object.hasOwn(row,'targetBps')&&row.targetBps!==row.currentBps)) {
    const basis=row.evidenceBasis, docs=packet.independentEvidence?.[row.symbol];
    if (basis?.priceId!==priceOrigin(row.symbol)||basis.priceId!==packet.priceEvidenceIds?.[row.symbol]||
        !text(basis.support,600)||!Array.isArray(docs)||
        docs.filter(item=>item?.symbol===row.symbol&&item.id===basis.independentId&&officialEntry(item,result.checkedAt)).length!==1) {
      throw Error('일반 비중 변경에는 같은 시세 인용과 별도로 점검에서 동결한 종목별 공식 공시 근거가 필요합니다.');
    }
  }
}

export function prepareKrxScaleApproval(raw,spec,receipt,now=new Date()) {
  const packet=JSON.parse(raw), {claimId,symbol,minTargetBps,maxTargetBps,reviewNote}=spec??{};
  const row=packet.draft?.rows?.find(row=>row.symbol===symbol);
  if (!claimKey.test(claimId??'')||!krxSymbol(symbol)||receipt?.claimId!==claimId||
      receipt.packetHash!==digest(raw)||!receipt.claimedSymbols?.includes(symbol)||
      !Number.isInteger(row?.currentBps)||!Number.isInteger(minTargetBps)||!Number.isInteger(maxTargetBps)||
      minTargetBps<=row.currentBps||maxTargetBps<minTargetBps||maxTargetBps>3000||
      !text(reviewNote,600)||!quoted(packet.draft.checkedAt,now.toISOString())||!quoted(row.quoteAt,now.toISOString())) {
    throw Error('시세와 검토권을 확인하고 현재보다 높으면서 30% 이하인 독립 위험 승인 구간을 입력하세요.');
  }
  validateKrxEntryEligibility(packet,{rows:[{...row,targetBps:maxTargetBps}]});
  return {version:1,kind:'local-operator-scale-confirmation',claimId,symbol,currentBps:row.currentBps,minTargetBps,maxTargetBps,
    reviewNote:reviewNote.trim(),packetHash:receipt.packetHash,checkedAt:packet.draft.checkedAt,confirmedAt:now.toISOString()};
}

function approveFile(folder,{checkedAt,claimId,symbol}) {
  if (!claimKey.test(claimId??'')||!krxSymbol(symbol)||!Number.isFinite(Date.parse(checkedAt))) {
    throw Error('위험 승인 기록의 점검 시각·종목·검토권을 확인하세요.');
  }
  return join(folder,'scale-confirmations',new Date(checkedAt).toISOString().replaceAll(':','-')+'.'+claimId+'.'+symbol+'.json');
}

export async function saveKrxScaleApproval(folder,approval) {
  const file=approveFile(folder,approval), tmp=file+'.'+randomUUID()+'.tmp';
  await mkdir(join(folder,'scale-confirmations'),{mode:0o700,recursive:true});
  try {
    await writeFile(tmp,JSON.stringify(approval)+'\n',{mode:0o600,flag:'wx'});
    await link(tmp,file);
  } catch (error) {
    if (error.code==='EEXIST') throw Error('이미 확정한 위험 승인 범위는 변경할 수 없습니다. 별도로 다시 검토하세요.');
    throw error;
  } finally {await unlink(tmp).catch(error=>{if (error.code!=='ENOENT') throw error;});}
  return file;
}

export async function checkKrxScaleApprovals(folder,result,receipt,now=new Date(),load=async file=>JSON.parse(await readFile(file,'utf8'))) {
  for (const row of positiveChanges(result)) {
    if (!row.votes?.some(vote=>vote.voter==='위험'&&vote.action==='buy')) {
      throw Error('일반 비중 확대에는 위험 검토의 매수 동의가 필요합니다. 위험 의견이 유지면 확대하지 않습니다.');
    }
    // 축소는 2표로 충분하지만 새 위험을 늘리는 쪽은 상시 배심 3명이 모두 같은 방향이어야 한다.
    if (!juryRoles.every(role=>row.votes.some(vote=>vote.voter===role&&vote.action==='buy'))) {
      throw Error('일반 비중 확대에는 증거·위험·반론 세 배심의 매수 동의가 모두 필요합니다. 의견이 갈리면 유지합니다.');
    }
    const {claimId,packetHash}=receipt??{}, checkedAt=result.checkedAt;
    if (!claimKey.test(claimId??'')||!krxSymbol(row.symbol)||!Number.isFinite(Date.parse(checkedAt))) {
      throw Error('원본 점검과 독립 위험 승인 검토권을 확인하세요.');
    }
    const proof=await load(approveFile(folder,{checkedAt,claimId,symbol:row.symbol})).catch(()=>null);
    if (proof?.version!==1||proof.kind!=='local-operator-scale-confirmation'||proof.claimId!==claimId||
        proof.packetHash!==packetHash||proof.symbol!==row.symbol||proof.checkedAt!==checkedAt||
        proof.currentBps!==row.currentBps||!Number.isInteger(proof.minTargetBps)||!Number.isInteger(proof.maxTargetBps)||
        proof.minTargetBps<=row.currentBps||proof.maxTargetBps>3000||
        row.targetBps<proof.minTargetBps||row.targetBps>proof.maxTargetBps||!text(proof.reviewNote,600)||
        !quoted(checkedAt,proof.confirmedAt)||!quoted(proof.confirmedAt,now.toISOString())) {
      throw Error('현재 점검·검토권에 기록한 독립 위험 승인 비중 범위를 벗어났거나 승인이 없습니다.');
    }
  }
}
