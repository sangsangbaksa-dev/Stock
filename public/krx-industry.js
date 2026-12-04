export function cleanIndustryLabel(value) {
  if (typeof value!=='string'||value.length>160) return null;
  const normalized=value.normalize('NFKC').trim().replace(/\s+/gu,' ');
  return normalized&&normalized.length<=100&&normalized!=='-'&&!/[\p{C}\uFFFD]/u.test(normalized)?normalized:null;
}

export function canonicalIndustryCode(value) {
  if (typeof value!=='string'||value.length>48) return null;
  const normalized=value.normalize('NFKC').trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9_.:-]{0,31}$/.test(normalized)?normalized:null;
}

// A pinned supplier code joins aliases; a normalized label also joins uncoded/manual peers.
// Contradictory aliases are conservatively merged rather than splitting a concentration cap.
export function groupKrxSectors(rows) {
  const parent=new Map();
  function root(key) {
    if (!parent.has(key)) parent.set(key,key);
    let at=key;
    while(parent.get(at)!==at) at=parent.get(at);
    return at;
  }
  const keys=rows.map(row=>{
    const label=cleanIndustryLabel(row.sector);
    const code=row.sectorSource==='KRX KIND'?canonicalIndustryCode(row.sectorCode):null;
    const labelKey=label?'label:'+label.toLowerCase():null;
    const codeKey=code?'code:'+code:null;
    if (labelKey&&codeKey) {
      const a=root(codeKey), b=root(labelKey);
      if (a!==b) parent.set(b,a);
    }
    return codeKey??labelKey;
  });
  return keys.map(key=>key?root(key):null);
}
