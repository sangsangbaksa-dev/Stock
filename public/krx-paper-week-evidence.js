const topFields=['version','kind','mode','state','weekId','generatedAt','expectedDays','days','verifiedDays','noLiveOrders'];
const states=new Set(['waiting','complete','expired']);
const dayStates=new Set(['waiting','verified','coverage-only','missing','rejected']);
const stamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const date=/^\d{4}-\d{2}-\d{2}$/;
const exact=(value,fields)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const invalid=()=>Error('모의 5거래일 상태 JSON 형식이 아닙니다.');

export function parseKrxPaperWeekEvidence(value,{now=Date.now()}={}){
  if(!exact(value,topFields)||value.version!==1||value.kind!=='krx-paper-week'||value.mode!=='paper-only'||
    value.noLiveOrders!==true||!states.has(value.state)||typeof value.weekId!=='string'||
    !/^[a-z0-9][a-z0-9-]{0,47}$/.test(value.weekId)||typeof value.generatedAt!=='string'||
    !stamp.test(value.generatedAt)||!Array.isArray(value.expectedDays)||value.expectedDays.length!==5||
    !Array.isArray(value.days)||value.days.length!==5)throw invalid();
  const generatedAt=Date.parse(value.generatedAt);
  if(!Number.isFinite(generatedAt)||new Date(generatedAt).toISOString()!==value.generatedAt||generatedAt>now+300000)throw invalid();
  const asOfKstDay=new Date(generatedAt+9*3600000).toISOString().slice(0,10);
  const expectedDays=value.expectedDays.map((day,index)=>{
    if(typeof day!=='string'||!date.test(day)||(index>0&&day<=value.expectedDays[index-1]))throw invalid();
    const dateAt=Date.parse(day+'T00:00:00.000Z');
    if(!Number.isFinite(dateAt))throw invalid();
    const actual=new Date(dateAt);
    if(actual.toISOString().slice(0,10)!==day||[0,6].includes(actual.getUTCDay()))throw invalid();
    return day;
  });
  const days=value.days.map((record,index)=>{
    if(!exact(record,['day','state'])||record.day!==expectedDays[index]||!dayStates.has(record.state)||
      (['verified','coverage-only'].includes(record.state)&&record.day>asOfKstDay))throw invalid();
    return {day:record.day,state:record.state};
  });
  const verifiedDays=days.filter(record=>record.state==='verified').length;
  if(verifiedDays!==value.verifiedDays||(value.state==='complete')!==(verifiedDays===5))throw invalid();
  return {...value,expectedDays,days,verifiedDays};
}
