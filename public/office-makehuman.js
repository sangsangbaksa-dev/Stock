// Offline-authored people. No models, telemetry, remote assets or trading endpoints.
// Scene coordinates: +Y up, viewer-facing chair at (x,z), its monitor towards −Z.
const asset=new URL('./office-makehuman-people.json',import.meta.url),LIMIT=64*1024;
const names=['stand','sit','walkA','walkB'], required=['skin','hair','jacket','shirt','trouser','shoe','lapel','badge','iris','sclera'];
const pin='1f508f6083b2f823dab15de924b3bde72e08d77c',hex=/^#[\da-f]{6}$/i;
const bounded=(n,lo,hi)=>Number.isInteger(n)&&n>=lo&&n<=hi;
const number=(n,lo,hi,defaultValue=0)=>Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):defaultValue;
const fail=()=>{throw new Error('Invalid office people asset');};
const ar=(v,count)=>Array.isArray(v)&&v.length===count;
const triplet=(v,min,max)=>ar(v,3)&&v.every(x=>bounded(x,min,max));
function rgb(h){return [1,3,5].map(i=>parseInt(h.slice(i,i+2),16));}

export function createOfficePeople(m){
  if(!m||m.format!=='market-desk-makehuman-v1'||m.units!=='mm'||m.up!=='+Y'||m.front!=='+Z'||
     m.source?.revision!==pin||m.source?.base!=='hm08'||m.source?.sourceAssetLicense!=='CC0-1.0'||
     !ar(m.slots,required.length)||required.some((n,i)=>m.slots[i]!==n)||!Array.isArray(m.palettes)||
     m.palettes.length<1||m.palettes.length>8)fail();
  const palette=m.palettes.map(p=>required.map(n=>p&&typeof p[n]==='string'&&hex.test(p[n])?rgb(p[n]):fail()));
  if(!Array.isArray(m.indices)||m.indices.length%3||m.indices.length<3||m.indices.length>3000||
     !ar(m.materials,m.indices.length/3)||!m.materials.every(v=>bounded(v,0,required.length-1))||
     !m.poses||!m.head||!Array.isArray(m.poses.stand))fail();
  const coords=m.poses.stand.length;
  if(coords%3||coords<9||coords>2700||!ar(m.arm,coords/3)||!m.arm.every(v=>bounded(v,-7,7))||!m.indices.every(i=>bounded(i,0,coords/3-1)))fail();
  for(const n of names){
    if(!ar(m.poses[n],coords)||!m.poses[n].every(i=>bounded(i,-3000,3000))||
       !triplet(m.head[n],-3000,3000)||m.head[n][1]<700)fail();
  }
  if(!Array.isArray(m.optionalRanges)||m.optionalRanges.length>8)fail();
  let last=0;
  for(const r of m.optionalRanges){
    if(!ar(r,3)||!bounded(r[0],last,m.materials.length-1)||!bounded(r[1],r[0]+1,m.materials.length)||
       !Array.isArray(r[2])||!r[2].length||r[2].length>palette.length||!r[2].every(i=>bounded(i,0,palette.length-1)))fail();
    last=r[1];
  }
  // Read-only local templates. Frames contain geometry only, never work/status evidence.
  const arm=Int8Array.from(m.arm),topology=Uint16Array.from(m.indices), variant=palette.map((_,i)=>{
    const ids=[];for(let f=0;f<m.materials.length;f++){if(!m.optionalRanges.some(([lo,hi,bits])=>f>=lo&&f<hi&&!bits.includes(i)))ids.push(f);}
    return Uint16Array.from(ids);
  });
  const frames={},head={};
  for(const n of names){
    frames[n]=Float32Array.from(m.poses[n],x=>x*.001);head[n]=m.head[n].map(x=>x*.001);
  }
  // Bind-space head membership does not depend on palette, posture or camera.
  // Includes the measured scalp, eyes and accessory geometry, fades through the neck;
  // high cuffs must not follow a head turn when the forearms are raised.
  const neckMask=new Float32Array(coords/3),bind=frames.stand;
  for(let j=0;j<neckMask.length;j++){
    const k=3*j;if(Math.abs(bind[k])<.112)
      neckMask[j]=Math.max(0,Math.min(1,(bind[k+1]-1.407)/.065));
  }
  const colors=new Map(),cache=new Map();
  function lighting(n,pi){
    const key=n+':'+pi;if(colors.has(key))return colors.get(key);
    const c=frames[n],out=[];
    for(let f=0;f<m.materials.length;f++){
      const a=topology[f*3]*3,b=topology[f*3+1]*3,d=topology[f*3+2]*3;
      const ux=c[b]-c[a],uy=c[b+1]-c[a+1],uz=c[b+2]-c[a+2],vx=c[d]-c[a],vy=c[d+1]-c[a+1],vz=c[d+2]-c[a+2];
      const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,len=Math.hypot(nx,ny,nz);
      const k=.79+.21*Math.max(0,len?(nx*.38+ny*.86-nz*.33)/len:0);
      out.push('rgb('+palette[pi][m.materials[f]].map(v=>Math.round(v*k)).join(',')+')');
    }
    colors.set(key,out);return out;
  }
  function poseActor(out,{x=0,z=0,index=0,status='idle',elapsed=0,motion=false,travel=0,cosmetic=null}={}){
    if(!Array.isArray(out)||!Number.isFinite(x)||!Number.isFinite(z)||Math.abs(x)>100||Math.abs(z)>100||!bounded(index,0,255))throw new Error('Invalid office seat');
    const pi=index%palette.length,ms=number(elapsed,0,86400000);
    let offset=motion?number(travel,0,1):0;
    if(status==='walking')offset=motion?1-Math.max(0,Math.min(1,ms/1250)):0;
    const walking=motion&&offset>.025, standing=status==='talking';
    // Blend only retained local poses; phase steps and immutable cached world faces avoid
    // redoing all the geometry on camera updates. Camera motion is never agent activity.
    // Only the scene's explicitly labelled, stationary, opt-in rest frame may
    // adjust posture. A stale or stopped role, arbitrary object, physical input
    // or an observed action cannot acquire rest motion via this adapter.
    const rest=motion===true&&status==='idle'&&offset===0&&cosmetic?.cosmetic===true&&
      ['look','rise','stretch'].includes(cosmetic.kind)&&cosmetic.xOffset===0&&cosmetic.zOffset===0&&
      ![['headYaw',-.30,.30],['headTilt',0,.08],['rise',0,1],['stretch',0,.13],['liftY',0,.12]]
        .some(([k,lo,hi])=>!Number.isFinite(cosmetic[k])||cosmetic[k]<lo||cosmetic[k]>hi)?cosmetic:null;
    const snap=(v,n)=>Math.round(v*n)/n;
    const rise=rest?.kind==='rise'?snap(rest.rise,8):0,yaw=rest?snap(rest.headYaw,20):0,
      tilt=rest?.kind==='stretch'?snap(rest.headTilt,50):0,stretch=rest?.kind==='stretch'?snap(rest.stretch,50):0;
    const n=walking?'walkA':standing?'stand':'sit',other=walking?'walkB':rise?'stand':n;
    const t=walking?Math.round((.5-.5*Math.cos(ms*.011))*8)/8:rise;
    const distance=Math.round(offset*48)/48,dx=x+distance*.84,dz=z+distance*1.16;
    const reach=status==='working'&&!walking&&rise===0;
    const task=motion&&reach?'typing':motion&&standing?'gesture':'none';
    const phase=task==='none'?0:Math.round(Math.sin(ms*(task==='typing'?.011:.0032)+index)*3)/3;
    const key=[x,z,n,other,t,distance,pi,reach,task,phase,yaw,tilt,stretch].join('/'),previous=cache.get(index);
    if(previous?.key===key){for(const f of previous.faces)out.push(f);return previous.head;}
    const primary=frames[n],secondary=frames[other],vs=new Array(coords/3);
    // This building has a 0.645 m task-chair cushion and 1.095 m input surface.
    // Calibrate seated knees/waist to the cushion without translating the shoes off the floor.
    const seat=n==='sit'?1-t:0;
    const position=(a,b,c)=>{
      const y=b*1.12+seat*.19*Math.min(1,Math.max(0,b/.445));
      return [dx-a*1.12,y,dz-c*1.12-seat*.065];
    };
    const rot=!!(yaw||tilt),cx=Math.cos(yaw),sx=Math.sin(yaw),cz=Math.cos(tilt),sz=Math.sin(tilt);
    const anchorY=head[n][1]+(head[other][1]-head[n][1])*t-.153,anchorZ=.033;
    for(let i=0,j=0;i<coords;i+=3,j++){
      let a=primary[i]+(secondary[i]-primary[i])*t,b=primary[i+1]+(secondary[i+1]-primary[i+1])*t,c=primary[i+2]+(secondary[i+2]-primary[i+2])*t;
      if(rot&&neckMask[j]){
        const w=neckMask[j],ry=b-anchorY,rz=c-anchorZ,xx=a*cx+rz*sx,zz=-a*sx+rz*cx;
        a+=(xx*cz-ry*sz-a)*w;b+=(xx*sz+ry*cz-ry)*w;c+=(zz-rz)*w;
      }
      const point=position(a,b,c),w=arm[j]/7;
      // Gait is cosmetic. Keyboard/gesturing accents only accompany already observed
      // working/talking state. Blank, stale, reduced-motion and stopped sessions are still.
      if(w&&reach){
        // A real work event places the left hand on the authored keyboard and
        // the right on the mouse. The source posture is shared; taper the offset
        // from elbow to wrist using the measured forearm influence, then pitch
        // the palm down toward the key surface (or 3 mm higher mouse surface).
        // No generic idle/stale/rest limb is lifted; reduced motion is static.
        const influence=Math.abs(w),mouse=w<0,surface=mouse?1.098:1.095;
        const relativeZ=point[2]-dz+.85;
        const placement=surface+.39*(point[1]-.940)+.14*(relativeZ-.302);
        point[1]+=(placement-point[1])*influence;
        point[0]+=(mouse?.177:-.012)*influence;
        point[2]-=(mouse?.061:.041)*influence;
        if(task==='typing'){
          if(mouse)point[0]+=.0025*phase*influence;
          else point[1]+=.005*(.5+.5*phase)*influence;
        }
      }
      else if(w>0&&task==='gesture'){point[1]+=(.052+.027*phase)*w;point[2]-=(.058+.018*phase)*w;}
      if(w&&stretch){point[0]-=.57*stretch*w;point[1]+=.93*stretch*Math.abs(w);point[2]+=.20*stretch*Math.abs(w);}
      vs[j]=point;
    }
    const shade=lighting(t>.5?other:n,pi),faces=[];
    for(const f of variant[pi]){
      const j=3*f,poly={vertices:[vs[topology[j]],vs[topology[j+1]],vs[topology[j+2]]],color:shade[f]};
      faces.push(poly);out.push(poly);
    }
    const p=position(...head[n].map((v,k)=>v+(head[other][k]-v)*t)),pick={x:p[0],y:p[1],z:p[2]};
    if(cache.size>=32&&!cache.has(index))cache.delete(cache.keys().next().value);
    cache.set(index,{key,faces,head:pick});return pick;
  }
  return {poseActor};
}

export async function loadOfficePeople(signal){
  const res=await fetch(asset,{signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
  if(!res.ok||!/^application\/json(?:;|$)/i.test(res.headers.get('content-type')??''))fail();
  const declared=res.headers.get('content-length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>LIMIT))fail();
  // Do not call response.json()/text() on unbounded input, even when no length is supplied.
  const reader=res.body?.getReader();if(!reader)fail();
  const parts=[];let total=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
      if(total>LIMIT){await reader.cancel();fail();}parts.push(value);}
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);let p=0;
  for(const part of parts){bytes.set(part,p);p+=part.length;}
  return createOfficePeople(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
}
