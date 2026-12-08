// Retained, dependency-free 3-D diorama. Geometry has world-space X/Y/Z coordinates;
// a movable orthographic camera projects and depth-orders its visible polygon faces.
import {krxReviewRoles} from './krx-review-roles.js';

const roles=Object.values(krxReviewRoles).filter(r=>r.model!=='local');
const labels=new Map(roles.map(r=>[r.name,r.label]));
labels.set('session','Claude Code 세션');
labels.set('scheduled-normal','일반 예약 관찰');labels.set('scheduled-urgent','긴급 예약 관찰');
const floors=[
  {name:'운영 관제',en:'OPERATIONS',purpose:'일반·긴급 관찰',wood:'#d1b695',floor:'#c6cabf',wall:'#dfe3d9',accent:'#50776d',carpet:'#a6b9ad'},
  {name:'리서치 스튜디오',en:'RESEARCH',purpose:'자료 검토·찬반 토론',wood:'#ccb48e',floor:'#c9c5b1',wall:'#e1d6bd',accent:'#616f87',carpet:'#abb8bd'},
  {name:'의사결정실',en:'BOARDROOM',purpose:'배심·최종 판단',wood:'#c09d7c',floor:'#c7b8ab',wall:'#ded0c3',accent:'#795f6e',carpet:'#b5a9b0'},
];
const facilities=Object.freeze([
  {floor:1,view:'plan',label:'로비 배치 안내',color:'#80b79f'},
  {floor:2,view:'stack',label:'연구층 리서치 관제',color:'#7ca7ba'},
  {floor:3,view:'terminal',label:'의사결정층 분석 터미널',color:'#d4a877'},
].map(room=>Object.freeze(room)));
const facilityBase=Object.freeze({x:2.85,z:3.12,w:1.12,d:.36});
const facilityFace=Object.freeze({z:3.31,half:.50,bottom:1.20,top:1.92,reach:2.7});
export const researchOrbitAnchor=Object.freeze({x:facilityBase.x,y:2.315,z:facilityBase.z,radius:.36});
export function officeFacilityAt(floor){return facilities[floor-1]??null;}
const desk=(key,floor,x,z,ink)=>({key,floor,x,z,ink});
const seats=[
  desk('session',1,-5.2,-2.3,'#d9b97f'),desk('scheduled-normal',1,-1.5,-2.3,'#88b5a0'),
  desk('scheduled-urgent',1,2.5,-2.3,'#d89576'),desk('krx-urgent-risk',1,4.9,1.65,'#ce8e83'),
  desk('debate-triage',2,-5.2,-2.3,'#91baa0'),desk('krx-debate-pro',2,-1.5,-2.3,'#82acc7'),
  desk('krx-debate-con',2,2.5,-2.3,'#a99dc7'),desk('krx-review-coordinator',2,4.9,1.65,'#91b9b3'),
  desk('evidence-juror',3,-5.2,-2.3,'#c6af70'),desk('risk-juror',3,-1.5,-2.3,'#d39370'),
  desk('countercase-juror',3,2.5,-2.3,'#b58da7'),desk('final-judge',3,4.9,1.65,'#b4a2c9'),
  desk('closing-reporter',3,-2.1,1.65,'#9eafc1'),
];
const seatFor=new Map(seats.map(s=>[s.key,s]));
const actions=new Set(['idle','working','walking','talking','stopped','stale']);
const actionCopy={idle:'활동 신호 없음',working:'컴퓨터 작업',walking:'이동 연출',talking:'소통 연출',stopped:'종료',stale:'신호 지연'};
const activeFloorStates=new Set(['working','walking','talking']);
export function officeFloorDirectory(input){return floorDirectory(safeState(input));}
function floorDirectory({agents,mode}){
  return floors.map((theme,i)=>{
    const level=i+1;
    const assigned=seats.filter(seat=>seat.floor===level);
    const active=assigned.filter(seat=>{
      const agent=agents.get(seat.key);
      return agent?.at&&!agent.error&&activeFloorStates.has(agent.status);
    }).length;
    return {level,name:theme.name,purpose:theme.purpose,seats:assigned.length,active,source:modes[mode]??modes.waiting};
  });
}
const palette={wood:'#d6b893',edge:'#a78868',steel:'#485653',plastic:'#344442',ceramic:'#eadfc7',screen:'#213936',mint:'#b8d8c4',gold:'#d8b375'};
const TAU=2*Math.PI;
const P=(x,y,z)=>[x,y,z];
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const colors=new Map();
function shade(hex,k=1){
  const id=hex+':'+k.toFixed(2);if(colors.has(id))return colors.get(id);
  const n=parseInt(hex.slice(1),16);
  const rgb='rgb('+[(n>>>16)&255,(n>>>8)&255,n&255].map(v=>Math.round(clamp(v*k,0,255))).join(',')+')';
  colors.set(id,rgb);return rgb;
}
function face(list,vertices,normal,hex){
  const center=[0,0,0];for(const p of vertices){center[0]+=p[0];center[1]+=p[1];center[2]+=p[2];}
  for(let i=0;i<3;i++)center[i]/=vertices.length;
  const intensity=.65+.35*Math.max(0,normal[0]*.41+normal[1]*.87+normal[2]*.27);
  list.push({vertices,normal,color:shade(hex,intensity),center});
}
function box(out,x,y,z,w,h,d,color){
  const a=x-w/2,b=x+w/2,c=y+h,e=z-d/2,f=z+d/2;
  face(out,[P(a,c,e),P(a,c,f),P(b,c,f),P(b,c,e)],P(0,1,0),color);
  face(out,[P(b,y,e),P(b,c,e),P(b,c,f),P(b,y,f)],P(1,0,0),color);
  face(out,[P(a,y,f),P(a,c,f),P(a,c,e),P(a,y,e)],P(-1,0,0),color);
  face(out,[P(a,y,f),P(b,y,f),P(b,c,f),P(a,c,f)],P(0,0,1),color);
  face(out,[P(b,y,e),P(a,y,e),P(a,c,e),P(b,c,e)],P(0,0,-1),color);
}
function taper(out,x,y,z,rBottom,rTop,h,color,n=8,stretch=1){
  const lo=[],hi=[];
  for(let i=0;i<n;i++){const t=TAU*i/n;lo.push(P(x+rBottom*Math.cos(t),y,z+rBottom*Math.sin(t)*stretch));hi.push(P(x+rTop*Math.cos(t),y+h,z+rTop*Math.sin(t)*stretch));}
  for(let i=0;i<n;i++){const j=(i+1)%n,t=TAU*(i+.5)/n,dy=(rBottom-rTop)/Math.max(.001,h),len=Math.hypot(1,dy);face(out,[lo[i],lo[j],hi[j],hi[i]],P(Math.cos(t)/len,dy/len,Math.sin(t)/len),color);}
  if(rTop>.002)face(out,hi,P(0,1,0),color);
}
function beam(out,a,b,r,color){
  // A capped rectangular prism between two points, used for limbs and furniture braces.
  const v=b.map((q,i)=>q-a[i]),len=Math.hypot(...v);if(!len)return;
  const u=v.map(q=>q/len),t=Math.hypot(u[0],u[2]);const side=t>.001?[u[2]/t,0,-u[0]/t]:[1,0,0];
  const second=[u[1]*side[2]-u[2]*side[1],u[2]*side[0]-u[0]*side[2],u[0]*side[1]-u[1]*side[0]];
  const ring=p=>[[1,1],[-1,1],[-1,-1],[1,-1]].map(([s,t])=>p.map((q,i)=>q+r*(s*side[i]+t*second[i])));
  const l=ring(a),h=ring(b);for(let i=0;i<4;i++){const j=(i+1)%4,normal=[second,side.map(n=>-n),second.map(n=>-n),side][i];face(out,[l[i],l[j],h[j],h[i]],normal,color);}face(out,h,u,color);
}
// The floor-two display is part of the scene's geometry, not a floating
// screen-space overlay. Both renderers depth-test it against the furniture.
const orbitRings=[
  [-.17,.318,0,0], [0,.36,0,0], [.17,.318,0,0],
  [0,.36,Math.PI/2,0],[0,.36,Math.PI/2,Math.PI/2],
  [0,.41,.63,.53],
];
export function researchOrbitFaces(angle=0){
  const {x,y,z}=researchOrbitAnchor,out=[],actor=[];
  const co=Math.cos(angle),si=Math.sin(angle);
  const rotate=p=>[p[0]*co+p[2]*si,p[1],p[2]*co-p[0]*si];
  const world=p=>{const q=rotate(p);return [q[0]+x,q[1]+y,q[2]+z];};
  // Solid, shallow pixel volumes retain the little icon from any angle.
  box(actor,0,-.108,0,.34,.23,.132,'#f5a66d');
  for(const a of [-.192,.192])box(actor,a,-.034,0,.056,.061,.13,'#ee9256');
  for(const a of [-.129,-.041,.041,.129])box(actor,a,-.153,0,.035,.07,.122,'#e9965c');
  for(const a of [-.083,.083])box(actor,a,.026,.067,.036,.045,.006,'#492924');
  for(const f of actor){
    const vertices=f.vertices.map(world);
    out.push({vertices,normal:rotate(f.normal),color:f.color,center:world(f.center)});
  }
  const steps=24;
  for(const [index,[rise,r,tilt,yaw]] of orbitRings.entries()){
    const ct=Math.cos(tilt),st=Math.sin(tilt),cy=Math.cos(yaw),sy=Math.sin(yaw);
    const ring=(i,dr=0)=>{
      const theta=i*TAU/steps,a=(r+dr)*Math.cos(theta),b=(r+dr)*Math.sin(theta);
      const c=rise*ct-b*st,d=b*ct+rise*st;
      return world([a*cy+d*sy,c,d*cy-a*sy]);
    };
    // Thin ribbon plus reverse side keeps the ring visible while viewed from
    // above or below. Color and node rhythm are decorative, not telemetry.
    const normal=rotate([st*sy,ct,st*cy]);
    for(let step=0;step<steps;step++){
      const end=step+1,w=index===5?.009:.006;
      const q=[ring(step,-w),ring(step,w),ring(end,w),ring(end,-w)];
      const ink=(step+index*3)%8===0?'#fff2ac':index===5?'#f6ce70':'#dcab55';
      face(out,q,normal,ink);face(out,[...q].reverse(),normal.map(v=>-v),ink);
    }
  }
  return out;
}
function disk(out,x,z,rx,rz,color,y=.018){
  const points=[];for(let i=0;i<12;i++)points.push(P(x+rx*Math.cos(i*TAU/12),y,z+rz*Math.sin(i*TAU/12)));
  face(out,points,P(0,1,0),color);
}
function plant(out,x,z,size=1){
  const s=size;taper(out,x,.03,z,.25*s,.34*s,.64*s,'#d8be97',8);
  for(let i=0;i<7;i++){
    const t=i*2.42,dx=Math.cos(t)*s,dz=Math.sin(t)*s,h=(.8+.19*(i%3))*s;
    beam(out,P(x,.56*s,z),P(x+.33*dx,h+.2*s,z+.33*dz),.025*s,'#58755b');
    taper(out,x+.27*dx,h-.01*s,z+.27*dz,.15*s,.23*s,.26*s,i%2?'#7caa83':'#59967e',6,.85);
    taper(out,x+.27*dx,h+.25*s,z+.27*dz,.23*s,.025*s,.23*s,i%2?'#95b18a':'#70a387',6,.85);
  }
}
function monitor(out,x,z,upper,active=false){
  box(out,x,upper,z,.53,.055,.34,'#616d62');box(out,x,upper+.045,z,.115,.27,.115,'#52605b');
  const first=out.length;
  box(out,x,upper+.25,z,1.06,.64,.094,'#414e48');
  box(out,x,upper+.29,z+.054,.95,.53,.016,active?'#496e60':'#2f4742');
  for(let i=0;i<3;i++){
    const widths=[.63,.42,.49];box(out,x-.43+widths[i]/2,upper+.64-i*.084,z+.069,widths[i],.025,.009,active?(i===0?'#e4c17d':'#97cbbb'):(i===0?'#6e9184':'#557669'));
  }
  // An LCD is one object: screen marks must paint above the bezel, not
  // behind it because a tiny line lies below its centre in perspective.
  for(let i=first;i<out.length;i++){out[i].orderAnchor=[x,upper+.56,z+.051];out[i].orderBias=(i-first)*0.000013;}
}
const desktopWidth=i=>i===3?2.55:2.67;
function workstation(out,s,i){
  const {x,z}=s;const w=desktopWidth(i);
  const desktop=['#d4b798','#c3af95','#b39378'][s.floor-1];
  for(const dx of [-w/2+.19,w/2-.19]){
    box(out,x+dx,.03,z,.115,.91,.7,palette.steel);
    box(out,x+dx,.035,z,.33,.075,.94,'#76837a');
  }
  box(out,x,.92,z,w,.14,1.16,desktop);
  monitor(out,x-.22,z-.24,1.06);
  box(out,x-.2,1.067,z+.28,.73,.039,.22,'#68736a');
  box(out,x+.03,1.11,z+.28,.13,.007,.10,'#899284');
  box(out,x+.39,1.067,z+.23,.12,.05,.16,'#575f5d');
  if(i%3===0){taper(out,x+.9,1.06,z-.19,.08,.09,.16,palette.ceramic,8);}
  else if(i%3===2){box(out,x+.93,1.06,z-.05,.31,.035,.43,'#cdcbb4');box(out,x+.92,1.095,z-.04,.29,.034,.41,'#71948b');}
  else {box(out,x+.89,1.06,z-.21,.32,.08,.32,'#c5a36b');}
  const cz=z+.82;
  taper(out,x,.12,cz,.18,.07,.43,'#65726c',6);
  box(out,x,.55,cz,.63,.12,.57,'#526862');box(out,x,.66,cz+.27,.61,.53,.10,'#688075');
  for(const dx of [-.24,.24])for(const dz of [-.17,.17])box(out,x+dx,.065,cz+dz,.1,.085,.13,'#414943');
}
function workingMonitor(out,s,actionTime,animate){
  box(out,s.x-.22,1.365,s.z-.176,.91,.49,.012,'#558b78');
  for(let row=0;row<3;row++)box(out,s.x-.37,1.74-row*.082,s.z-.16,.43-row*.075,.026,.008,row===0?'#efd293':'#addac0');
  const cursorShift=animate ? .11*Math.sin(actionTime*.009) : 0;
  box(out,s.x-.19+cursorShift,1.57,s.z-.15,.05,.055,.013,'#ecdda2');
}
function avatar(out,s,index,status,elapsed,animate,handwalk=0,cosmetic=null){
  // Render status, not a simulated performance metric or synthetic transcript.
  const working=status==='working',talking=status==='talking',walking=status==='walking';
  const actionTime=animate?Math.max(0,elapsed):0;
  const travel=walking?(animate?1-clamp(elapsed/1250,0,1):0):handwalk;
  const stepping=animate&&((walking&&travel>.001)||handwalk>.005);
  const gait=stepping?Math.sin(actionTime*.015)*.09:0;
  const x=s.x+travel*.84,z=s.z+.85+travel*1.16;
  const up=travel>.03||talking||(cosmetic?.rise??0)>.50, y=.15*(talking?1:travel)+Math.abs(gait)*.25+(cosmetic?.liftY??0);
  const skin=['#ce9e7b','#ae8567','#d4a789','#b88970','#d9b08e','#b98062'][index%6];
  const hair=['#51493e','#5f5444','#67523e','#554a46','#735a45','#474840'][index%6];
  const top=(working||talking||walking||handwalk>0)?s.ink:status==='stale'?'#89958d':status==='stopped'?'#849086':'#9ea99a';
  // Keep even inactive silhouettes distinct. Lanyards and jackets identify
  // desks, never imply live work. Motions alone remain event driven.
  const stripe=['#8caf9c','#7a98ac','#a48873','#a17b82','#85968a','#8294a7','#8d799d'][index%7];
  const trousers=index%2?'#586b65':'#566469';
  for(const sign of [-1,1]){
    const lx=x+sign*.14,dy=gait*sign;
    const hip=P(lx,.67+y,z),knee=up?P(lx,.41+y,z-.04+dy):P(lx,.66,z-.22),
      foot=up?P(lx,.10,z-.04+2*dy):P(lx,.16,z-.24);
    beam(out,hip,knee,.085,trousers);beam(out,knee,foot,.078,trousers);
    box(out,lx,.075,foot[2]-.055,.19,.105,.26,'#414c45');
  }
  taper(out,x,.65+y,z,.27,.32,.52,top,8,.70);
  taper(out,x,1.17+y,z,.32,.19,.18,top,8,.70);
  taper(out,x,1.29+y,z,.14,.13,.19,skin,8,.86);
  const tilt=working?-.067+(animate?Math.sin(actionTime*.006+index)*.036:0):0;
  const headStart=out.length;
  taper(out,x,1.40+y,z+tilt,.17,.26,.14,skin,8,.94);
  taper(out,x,1.53+y,z+tilt,.26,.26,.24,skin,8,.94);
  taper(out,x,1.76+y,z+tilt,.26,.19,.11,skin,8,.94);
  taper(out,x,1.74+y,z+tilt,.277,.236,.15,hair,8,.97);
  taper(out,x,1.88+y,z+tilt,.235,.14,.055,hair,8,.97);
  box(out,x-.10,1.59+y,z+.115+tilt,.25,.2,.14,hair);
  box(out,x+.21,1.62+y,z-.085+tilt,.065,.042,.048,'#645448');
  box(out,x+.195,1.56+y,z-.145+tilt,.115,.067,.068,skin);
  if(index%4===0)box(out,x+.236,1.655+y,z-.03+tilt,.041,.038,.26,'#4c5650');
  if(index%4===1){taper(out,x,1.82+y,z+.22+tilt,.105,.11,.13,hair,7,.87);}
  if(index%4===2){box(out,x+.18,1.70+y,z+.12+tilt,.14,.205,.11,hair);box(out,x-.18,1.70+y,z+.12+tilt,.14,.205,.11,hair);}
  if(index%4===3){box(out,x,1.78+y,z+.16+tilt,.36,.075,.17,'#505b5c');}
  if(cosmetic&&(cosmetic.headYaw||cosmetic.headTilt)){
    const yaw=cosmetic.headYaw,tiltZ=cosmetic.headTilt,c=Math.cos(yaw),d=Math.sin(yaw),a=Math.cos(tiltZ),b=Math.sin(tiltZ);
    const pivot=[x,1.41+y,z+tilt],move=(v,n)=>{
      const dx=v[0]-(n?0:pivot[0]),dy=v[1]-(n?0:pivot[1]),dz=v[2]-(n?0:pivot[2]),rx=dx*c+dz*d;
      return [rx*a-dy*b+(n?0:pivot[0]),rx*b+dy*a+(n?0:pivot[1]),-dx*d+dz*c+(n?0:pivot[2])];
    };
    for(let j=headStart;j<out.length;j++){const f=out[j];f.vertices=f.vertices.map(v=>move(v,false));f.center=move(f.center,false);f.normal=move(f.normal,true);}
  }
  box(out,x,1.22+y,z+.10,.36,.074,.13,stripe);
  box(out,x,1.061+y,z+.162,.045,.25,.039,stripe);
  if(index%3===0){
    box(out,x,1.18+y,z-.18,.11,.20,.04,'#b8b399');
    box(out,x,1.12+y,z-.204,.085,.065,.015,'#dce3d7');
  }
  const typing=working&&animate?Math.sin(actionTime*.014+index)*.042:0;
  for(const sign of [-1,1]){
    const start=P(x+sign*.255,1.19+y,z);
    let elbow,end;
    if(working){
      elbow=P(x+sign*.33,.96+y,z-.17);end=P(x+sign*.21,1.07+sign*typing,z-.48);
    }else if(talking&&sign===1){
      const g=animate?Math.sin(actionTime*.004)*.036:0;
      elbow=P(x+.39,1.14+y,z-.09);end=P(x+.45,1.41+y+g,z-.18);
    }else{
      const stretch=cosmetic?.stretch??0;elbow=P(x+sign*(.31+stretch),.99+y+stretch,z-.04+sign*gait);end=P(x+sign*(.29+stretch*1.4),.80+y+stretch*2.4,z-.13+sign*gait*1.7);
    }
    beam(out,start,elbow,.095,top);beam(out,elbow,end,.067,skin);
  }
  if(working)workingMonitor(out,s,actionTime,animate);
  return {x,y:y+1.95,z};
}
// 클로드 직원: 주황색 상자 몸통, 검은 눈 두 개, 양옆 돌기, 짧은 다리 네 개.
// 상태는 자리에서의 자세와 움직임으로만 보여 주며, 성과 지표를 흉내 내지 않는다.
const clawdBody='#f27236',clawdLeg='#d45e27',clawdEye='#17191c';
function turnFaces(out,from,cx,cz,yaw){
  if(!yaw)return;
  const c=Math.cos(yaw),d=Math.sin(yaw);
  const spin=(v,n)=>{const dx=v[0]-(n?0:cx),dz=v[2]-(n?0:cz);return [dx*c-dz*d+(n?0:cx),v[1],dx*d+dz*c+(n?0:cz)];};
  for(let j=from;j<out.length;j++){const f=out[j];f.vertices=f.vertices.map(v=>spin(v,false));f.center=spin(f.center,false);f.normal=spin(f.normal,true);}
}
function clawdFigure(out,x,z,{seated=false,yaw=0,gait=0,bob=0,lean=0,blink=false,lift=null}={}){
  const S=1.3,start=out.length,legH=.2*S,base=lift??(seated?.67:0),yb=base+legH+bob;
  const W=.62*S,H=.42*S,D=.40*S;
  for(const [i,lx] of [-.22,-.075,.075,.22].entries()){
    const lift=gait?Math.max(0,(i%2?1:-1)*gait)*.06:0,step=gait?(i%2?1:-1)*gait*.05:0;
    box(out,x+lx*S,base+lift,z+step,.075*S,legH+bob-lift+.01,.075*S,clawdLeg);
  }
  box(out,x,yb,z+lean,W,H,D,clawdBody);
  for(const sx of [-1,1])box(out,x+sx*(W/2+.05*S),yb+.1*S,z+lean,.10*S,.10*S,.16*S,clawdBody);
  const eyeH=(blink?.018:.11)*S;
  for(const sx of [-1,1])box(out,x+sx*.13*S,yb+(.2+(blink?.045:0))*S,z+lean-D/2-.006,.05*S,eyeH,.012,clawdEye);
  turnFaces(out,start,x,z,yaw);
  return {x,y:yb+H+.18,z};
}
function clawd(out,s,index,status,elapsed,animate,handwalk=0,cosmetic=null){
  const working=status==='working',talking=status==='talking',walking=status==='walking';
  const t=animate?Math.max(0,elapsed):0;
  const travel=walking?(animate?1-clamp(elapsed/1250,0,1):0):handwalk;
  const x=s.x+travel*.84,z=s.z+.85+travel*1.16,moving=animate&&travel>.02;
  const gait=moving?Math.sin(t*.02):0;
  const bob=working&&animate?Math.abs(Math.sin(t*.012+index))*.02:talking&&animate?Math.abs(Math.sin(t*.008))*.06:moving?Math.abs(gait)*.03:(cosmetic?.liftY??0)*.5;
  const lean=working?-.05:0,blink=animate&&((t+index*900)%4200)<140;
  const pos=clawdFigure(out,x,z,{seated:!moving&&!talking,yaw:(cosmetic?.headYaw??0)*.6,gait,bob,lean,blink});
  if(working)workingMonitor(out,s,t,animate);
  return pos;
}
// 층마다 뒤쪽 벽의 관제 스크린: 보라색 네트워크 구체와 Claude Code 터미널 줄. 정지 화면이다.
function wallScreen(out){
  const x=5.18,y=1.0,z=-4.47,w=3.5,h=1.2,f=z+.012;
  box(out,x,y-.05,z-.02,w+.12,h+.1,.05,'#1b1830');
  box(out,x,y,z,w,h,.012,'#120f24');
  // 왼쪽: 터미널 줄
  const tx=x-w/2+.12;
  box(out,tx+.42,y+h-.16,f,.84,.07,.006,'#d97757');
  for(let i=0;i<7;i++){
    const len=[.78,.62,.7,.5,.74,.44,.66][i],tone=i===3?'#6ee7c8':i===5?'#ff5f6d':'#b9a8f0';
    box(out,tx+len/2,y+h-.32-i*.115,f,len,.03,.006,tone);
  }
  // 가운데: 구체 고리와 노드
  const gx=x+.18,gy=y+h/2,R=.46;
  for(let i=0;i<36;i++){const t=i/36*TAU;box(out,gx+Math.cos(t)*R,gy-.012+Math.sin(t)*R,f,.026,.026,.006,'#7d66d9');}
  for(let i=0;i<28;i++){const t=i/28*TAU;box(out,gx+Math.cos(t)*R*.98,gy-.01+Math.sin(t)*R*.32,f,.02,.02,.006,'#5f4cb3');}
  for(let i=0;i<18;i++){const a=(i*2.399963)%TAU,r=R*Math.sqrt((i+.5)/18);box(out,gx+Math.cos(a)*r,gy-.01+Math.sin(a)*r,f,.018,.018,.006,'#cdbfff');}
  for(let i=0;i<7;i++){const t=i/7*TAU+.4;box(out,gx+Math.cos(t)*R*.72,gy-.04+Math.sin(t)*R*.72,f+.002,.08,.08,.006,i===2?'#6ee7c8':'#a48bff');}
  // 오른쪽: 지표 막대
  const rx=x+w/2-.5;
  for(let i=0;i<5;i++){box(out,rx+.17,y+h-.22-i*.2,f,.62,.12,.006,'#221c3d');box(out,rx-.1+(.18+i*.05)/2,y+h-.22-i*.2+.035,f+.002,.18+i*.05,.05,.006,i%2?'#6ee7c8':'#a48bff');}
}
// 층마다 통로를 오가는 클로드 두 명. 장식용이며 에이전트 상태와 무관하다.
const roamers=[{z:-.25,from:-6.1,to:3.5,speed:.00042,phase:0},{z:-.55,from:-5.6,to:3.2,speed:.00031,phase:.55}];
function roamingClawds(out,floor,at,animate){
  for(const [i,r] of roamers.entries()){
    const u=animate?((at*r.speed+r.phase+floor*.29)%2+2)%2:.4+i*.7,back=u>1,k=back?2-u:u;
    const ease=k*k*(3-2*k),x=r.from+(r.to-r.from)*ease,gait=animate?Math.sin(at*.02+i*1.7):0;
    clawdFigure(out,x,r.z,{yaw:back?-Math.PI/2:Math.PI/2,gait,bob:Math.abs(gait)*.03});
  }
}
// Three cutaway storeys. The overview uses an exploded section; first person is
// perspective clipped on the near plane, not an enlarged orthographic image.
const levelStep=5.0;
const physicalRise=3.12,stairLayout={left:8.18,right:9.62,foot:2.70,turn:-1.56,steps:10},liftX=11.13;
const mix=(a,b,t)=>a+(b-a)*t;
const atFloor=n=>Number.isInteger(n)&&n>=1&&n<=3;
export function officeTrip(from,to,method){
  if(!atFloor(from)||!atFloor(to)||from===to||!['lift','stairs'].includes(method))return null;
  if(method==='stairs'&&Math.abs(to-from)!==1)return null;
  return {from,to,method,duration:method==='stairs'?2800:1120+Math.abs(to-from)*210};
}
// Path position is measured from the lower floor, whether climbing or descending.
// The same dimensions place the landings, treads, railings, and observer.
export function officeTripPose(trip,elapsed){
  if(!trip||!Number.isFinite(elapsed))return null;
  const progress=clamp(elapsed/trip.duration,0,1),up=trip.to>trip.from,t=up?progress:1-progress;
  const {left,right,turn,foot}=stairLayout;
  if(trip.method==='lift'){
    const phase=clamp((progress-.16)/.68,0,1),smooth=phase*phase*(3-2*phase);
    return {x:liftX+.12,z:1.64,elevation:physicalRise*Math.abs(trip.to-trip.from)*(up?smooth:1-smooth),
      yaw:Math.PI+.13,pitch:-.08,jump:0,vy:0,progress};
  }
  const points=[[left,0,foot],[left,physicalRise*.5,turn],[right,physicalRise*.5,turn],[right,physicalRise,foot]];
  const segment=t<.42?0:t<.58?1:2;
  const fraction=segment===0?t/.42:segment===1?(t-.42)/.16:(t-.58)/.42;
  const a=points[segment],b=points[segment+1];
  // Ease the heading through each landing instead of snapping at a switchback.
  const ease=q=>{q=clamp(q,0,1);return q*q*(3-2*q);};
  let yaw=(ease((t-.35)/.14)+ease((t-.51)/.14))*Math.PI/2;
  if(!up)yaw+=Math.PI;
  return {x:mix(a[0],b[0],fraction),z:mix(a[2],b[2],fraction),elevation:mix(a[1],b[1],fraction),
    yaw,pitch:up?.12:-.21,jump:0,vy:0,progress};
}
function stairFlight(out,rise){
  const {left,right,turn,foot,steps}=stairLayout,end=rise/2,dz=(foot-turn)/steps;
  for(const [x,near,far,base] of [[left,foot,turn,0],[right,turn,foot,end]]){
    const sign=Math.sign(far-near),yStep=end/steps;
    for(let i=0;i<steps;i++){
      const z=near+sign*dz*(i+.5),y=base+i*yStep;
      box(out,x,y-.03,z,1.22,yStep+.035,dz+.008,'#b7ad92');
      box(out,x,y+yStep+.008,near+sign*dz*(i+.09),1.22,.014,.045,'#e8d8aa');
    }
    for(const side of [-.59,.59]){
      const px=x+side;
      for(const i of [0,3,6,9,10]){
        const z=near+(far-near)*i/steps,y=base+end*i/steps;
        box(out,px,y,z,.038,.72,.04,'#677b75');
      }
      beam(out,P(px,base+.73,near),P(px,base+end+.73,far),.035,'#b9a079');
    }
  }
  box(out,(left+right)/2,end-.12,turn-.29,right-left+1.23,.12,.63,'#938d7a');
  beam(out,P(left-.57,end+.73,turn-.55),P(right+.57,end+.73,turn-.55),.035,'#baaa8b');
}
const stairMeshes={actual:[],overview:[]};stairFlight(stairMeshes.actual,physicalRise);stairFlight(stairMeshes.overview,levelStep);
function landing(out,doors,index,theme){
  // The slab stops at the stairwell: adjacent storeys share an open vertical void.
  box(out,9.76,-.27,3.65,4.72,.28,2.08,'#7d8c81');
  box(out,9.76,.007,3.65,4.70,.035,2.05,'#cfccb9');
  for(const x of [7.65,8.35,9.05,9.75,10.45,11.15,11.85])box(out,x,.043,3.65,.019,.008,2.04,'#b6b6a4');
  for(const x of [7.62,12.01])box(out,x,.04,4.60,.085,.88,.085,'#62766e');
  beam(out,P(7.62,.88,4.60),P(12.01,.88,4.60),.035,'#a48b68');
  for(const x of [8.5,9.5,10.5,11.5])box(out,x,.06,4.60,.035,.81,.042,'#87978d');
  // Recessed glazed stair screen and steel bracing visible through the cutaway.
  for(const [x,z] of [[7.59,-2.00],[10.30,-2.00],[12.04,1.36]])box(out,x,-.24,z,.12,3.15,.12,'#75877f');
  beam(out,P(7.59,.25,-2.00),P(10.30,2.80,-2.00),.045,'#a4b3a7');
  // Passenger lift: brushed doors, illuminated lintel, call button and cabin sill.
  box(out,liftX,-.22,2.01,1.84,.26,1.74,'#809286');
  box(out,liftX,.04,1.30,1.84,2.51,.15,'#788b83');
  for(const x of [liftX-.88,liftX+.88])box(out,x,.04,1.92,.12,2.42,1.34,'#a9b8aa');
  box(out,liftX,2.34,2.59,1.85,.22,.21,'#62766d');
  for(const sign of [-1,1]){
    box(doors,liftX+sign*.38,.05,2.44,.745,2.21,.08,sign>0?'#acbbb0':'#b8c7bc');
    box(doors,liftX+sign*.745,.06,2.50,.036,2.20,.036,'#71867c');
  }
  box(out,liftX,.025,2.59,1.64,.046,.16,'#ded1a8');
  box(out,liftX+.92,.96,2.49,.16,.34,.046,'#536963');
  box(out,liftX+.92,1.08,2.53,.062,.066,.018,'#ffd68a');
  box(out,liftX,2.38,2.70,.44,.11,.018,'#263e37');
  for(let i=0;i<index;i++)box(out,liftX-.105+i*.086,2.40,2.716,.045,.068,.008,'#f9cf7e');
  // Tactile warning strip precedes the stair nosing, without interfering with the shared landing.
  for(let j=0;j<5;j++)inlay(out,8.12+j*.22,.059,2.80,.12,.13,'#c6aa71');
  box(out,8.04,.06,3.20,.67,.023,.11,theme.accent);
  box(out,9.51,.06,3.20,.67,.023,.11,theme.accent);
}
function floorFeature(props,index){
  if(index===1){
    // Reception counter, brass kickplate, timber flutes, and visitor seating.
    box(props,-.27,.045,1.63,2.52,1.00,.73,'#aa8b68');
    box(props,-.27,1.02,1.63,2.71,.105,.88,'#e7deca');
    box(props,-.27,.11,2.012,2.48,.08,.03,'#c1aa7a');
    for(let j=0;j<12;j++)box(props,-1.43+j*.205,.24,2.015,.038,.68,.025,'#8d765e');
    box(props,.74,1.13,1.54,.29,.16,.15,'#54685d');
    // Linear brass pendant belongs to the reception counter's footprint.
    for(const x of [-1.12,.6])beam(props,P(x,2.53,1.63),P(x,2.85,1.63),.012,'#847966');
    box(props,-.26,2.50,1.63,2.36,.06,.15,'#b49569');
    box(props,-.26,2.487,1.63,2.27,.018,.11,'#f4e4b7');
  }else if(index===2){
    // Waist-high proofing island, not an eye-level partition: visitors arriving
    // from the lift can see the east directory over the mounted sample rail.
    for(const z of [1.43,2.69]){
      box(props,.46,.03,z,.48,.08,.18,'#697d75');
      box(props,.46,.10,z,.072,.79,.09,'#61786d');
    }
    box(props,.46,.88,2.07,.44,.075,1.61,'#b99772');
    box(props,.56,.955,2.07,.036,.25,1.55,'#88876e');
    for(let i=0;i<3;i++)inlay(props,.42,.958,1.58+i*.48,.19,.34,['#e7d8bd','#99aaa5','#b99f87'][i]);
  }else{
    box(props,1.07,.82,1.73,2.57,.105,1.14,'#a18269');
    // Brass portal pendant defines the council table in the cutaway. Its
    // open middle keeps the first-person line of sight to the directory.
    for(const x of [.37,1.77])beam(props,P(x,2.51,1.73),P(x,2.85,1.73),.012,'#857969');
    for(const z of [1.50,1.96])box(props,1.07,2.48,z,1.99,.055,.045,'#a38d70');
    for(const x of [.10,2.04])box(props,x,2.48,1.73,.045,.055,.46,'#a38d70');
    for(const x of [.17,1.97])box(props,x,.045,1.73,.20,.77,.48,'#748475');
    for(const x of [.41,1.72])for(const z of [.81,2.60]){
      box(props,x,.33,z,.61,.12,.52,'#687c73');
      box(props,x,.09,z,.34,.24,.28,'#879286');
      box(props,x,.44,z+(z>2?.19:-.19),.60,.48,.08,'#77897e');
    }
    inlay(props,1.07,.928,1.73,.27,1.08,'#84766e');
    box(props,.78,.93,1.71,.54,.025,.38,'#ddd8bf');box(props,1.58,.93,1.76,.37,.025,.48,'#8fa5a0');
  }
}

const levelSigns=['OPERATIONS / 01','RESEARCH / 02','BOARDROOM / 03'];
const kinds={start:'시작',work:'작업',handoff:'인계',idle:'대기',end:'종료',error:'오류'};
const modes={demo:'예시 회차',live:'로컬 관측',replay:'시점 재생',file:'기록 파일',waiting:'공개 화면 · 대기'};
const clock=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});
const shortTime=value=>{const n=Date.parse(value);return Number.isFinite(n)?clock.format(n):'—';};
function shelf(out,x,z){
  for(const y of [.06,.54,1.02,1.52])box(out,x,y,z,1.75,.075,.47,'#9b8065');
  for(const dx of [-.84,.84])box(out,x+dx,.05,z,.065,1.55,.49,'#5e6760');
  for(let y=0;y<3;y++)for(let i=0;i<7;i++){
    const h=.24+(i*7+y*3)%4*.04;
    box(out,x-.65+i*.19,.13+y*.487,z,.145,h,.28,['#a29079','#72857e','#89979d','#b29a73'][(i+y)%4]);
  }
}
// Small material inlays use one fixed face, not five sides of a tiny box.
// No image requests, screen ticks, additional canvases or per-frame mesh creation.
function inlay(out,x,y,z,w,d,color){
  face(out,[P(x-w/2,y,z-d/2),P(x-w/2,y,z+d/2),P(x+w/2,y,z+d/2),P(x+w/2,y,z-d/2)],P(0,1,0),color);
}
function backPanel(out,x,y,z,w,h,color){
  face(out,[P(x-w/2,y,z),P(x+w/2,y,z),P(x+w/2,y+h,z),P(x-w/2,y+h,z)],P(0,0,1),color);
}
// Three interior finishes at architectural scale. The central bays become
// an embossed lobby street atlas, a pin-up wall, or an acoustic timber gallery.
// These are fitted wall decorations, never fabricated quotes or activity.
function featureWall(walls,index){
  const x=-1.71,z=-4.48;
  if(index===1){
    box(walls,x,.67,z,6.17,1.80,.085,'#465e53');
    backPanel(walls,x,.78,z+.048,5.94,1.56,'#819b87');
    for(const [j,w] of [1.07,.73,1.18,.58,.98].entries()){
      const left=x-2.58+j*1.17;
      backPanel(walls,left,.89,z+.05,w,.50+j%2*.12,'#a8bba5');
      backPanel(walls,left-.08,1.68,z+.05,w*.8,.48-j%2*.1,'#6c8c78');
    }
    for(const [a,b,c,d] of [[-2.96,1.21,-.80,1.21],[-.80,1.21,-.13,1.80],[-.13,1.80,2.93,1.80]]){
      beam(walls,P(x+a,b,z+.066),P(x+c,d,z+.066),.027,'#e0c38d');
    }
    return;
  }
  if(index===2){
    box(walls,x,.70,z,6.17,1.70,.08,'#796851');
    for(let i=0;i<3;i++){
      const mid=x-2.04+i*2.04;
      backPanel(walls,mid,.76,z+.047,1.94,1.56,i===1?'#ba9b75':'#c4ab87');
      for(const [j,ink] of ['#eae0c6','#889da0','#ede7d5'].entries()){
        const px=mid-.63+j*.58,y=.99+(i+j)%2*.23;
        backPanel(walls,px,y,z+.051,.45,.69,ink);
        backPanel(walls,px,y+.48,z+.054,.30,.032,'#74817d');
        backPanel(walls,px,y+.36,z+.054,.22,.022,'#98a498');
      }
    }
    return;
  }
  box(walls,x,.17,z,6.17,2.37,.09,'#997b65');
  for(let i=0;i<13;i++)backPanel(walls,x-2.86+i*.47,.19,z+.05,.026,2.32,'#6e594a');
  // Three framed abstract prints, kept abstract at every zoom.
  for(let i=0;i<3;i++){
    const mid=x-1.28+i*1.28;
    box(walls,mid,.96,z+.065,1.06,1.30,.05,'#584d45');
    backPanel(walls,mid,1.01,z+.095,.97,1.20,'#dbc9ac');
    backPanel(walls,mid,1.19,z+.098,.71,.83,['#829b90','#b39679','#899697'][i]);
    face(walls,[P(mid-.355,1.19,z+.10),P(mid+.355,1.19,z+.10),P(mid+.355,1.63+i*.07,z+.10),P(mid-.355,1.41+i*.04,z+.10)],P(0,0,1),'#586b63');
  }
}
function floorFinish(tile,index,theme){
  if(index===3){
    for(let k=0;k<12;k++){
      const z=-4.35+k*.785;
      inlay(tile,0,.013,z,14.85,.77,['#ba9c82','#c2a48a','#b8987b'][k%3]);
      for(let j=0;j<3;j++)inlay(tile,-5.84+j*4.5+(k%3)*.54,.015,z,.022,.77,'#a78a72');
    }
    // Upholstered council setting: a single woven field and narrow bound edge.
    inlay(tile,1.07,.021,1.73,3.72,2.91,'#685e62');inlay(tile,1.07,.023,1.73,3.59,2.77,'#9d8e90');
  }else{
    for(let i=1;i<12;i++)inlay(tile,-7.42+i*1.24,.012,0,.017,9.50,'#a8aea0');
    for(let i=1;i<8;i++)inlay(tile,0,.013,-4.75+i*1.19,14.85,.017,'#abb0a3');
    if(index===2){
      inlay(tile,-3.32,.021,1.98,3.78,2.28,'#748b87');inlay(tile,-3.32,.023,1.98,3.66,2.16,'#91a49a');
    }else{
      inlay(tile,-.27,.021,1.63,3.13,1.39,'#bba78a');inlay(tile,-.27,.023,1.63,3.01,1.27,'#d4c6aa');
    }
  }
  inlay(tile,-1.49,.028,-2.04,11.91,2.78,theme.carpet);
  // Paired threshold bands only at the east portal; no raised obstacle.
  for(const x of [6.91,7.10])inlay(tile,x,.030,3.66,.065,1.48,theme.accent);
}
function level(index){
  const theme=floors[index-1],slab=[],tile=[],walls=[],props=[];
  box(slab,0,-.32,0,15,.33,9.64,'#586862');
  box(slab,0,-.18,4.81,15,.034,.026,theme.accent);
  box(slab,0,-.04,0,14.91,.05,9.52,theme.floor);
  floorFinish(tile,index,theme);
  // Continuous trim, asymmetric cutaway walls, industrial glazing and mullions.
  box(walls,0,0,-4.70,14.92,2.73,.13,theme.wall);
  box(walls,-7.41,0,0,.13,2.39,9.48,theme.wall);
  box(walls,0,2.71,-4.69,14.96,.115,.23,'#78877b');box(walls,-7.41,2.35,0,.22,.09,9.5,'#8f998b');
  box(walls,0,.08,-4.58,14.8,.13,.10,'#929d92');
  for(let i=0;i<5;i++){
    if(i>0&&i<4)continue; // The three central bays carry the floor-specific fit-out.
    const px=-5.95+i*2.12;
    box(walls,px,.67,-4.59,2.03,1.74,.07,i%2?'#b0c4bf':'#b8ccc3');
    for(let j=0;j<5;j++){
      const h=.22+((i*7+j*3+index*5)%8)*.09;
      box(walls,px-.78+j*.35,.7,-4.54,.33,h,.015,'#9ab0a9');
    }
    box(walls,px-1.01,.63,-4.53,.052,1.82,.064,'#586f67');box(walls,px,1.53,-4.52,2.03,.038,.06,'#7e9286');
  }
  featureWall(walls,index);
  box(walls,-1.7,.61,-4.49,10.72,.105,.27,theme.wood);
  box(walls,5.18,1.02,-4.55,3.66,1.29,.10,theme.accent);
  for(const px of [-7.06,7.04])box(walls,px,.04,-4.43,.23,2.66,.24,'#9caaa0');
  // West wall: a shallow noticeboard, deliberately distinct from the east lift.
  box(walls,-7.28,.99,3.10,.12,1.00,2.03,theme.wood);
  box(walls,-7.20,1.04,3.10,.035,.88,1.90,'#ac9979');
  for(const [j,z] of [2.53,3.02,3.54].entries()){
    box(walls,-7.17,1.19+j%2*.09,z,.018,.52,.35,j===1?'#c2cfbc':'#dfd2af');
    box(walls,-7.15,1.65+j%2*.09,z,.01,.03,.036,'#855f48');
  }
  shelf(props,5.64,-4.08);
  plant(props,6.55,-3.18,.82);
  plant(props,-6.48,.04,.72);
  // Slim architectural panels frame the noticeboard and indicate the floor's identity.
  for(let j=0;j<9;j++){box(walls,-7.21,.15,.55+j*.09,.12,1.94,.038,j%2?theme.wood:'#ac987d');}
  box(walls,-7.14,1.40,1.41,.06,.26,.15,theme.accent);
  const entries=seats.filter(s=>s.floor===index);
  for(const [i,s] of entries.entries()){
    disk(tile,s.x,s.z+.22,1.55,.85,'#9da698',.038);
    workstation(props,s,i);
    // Desk-edge badge, task lamp, cable race and keyboard detail.
    box(props,s.x+.84,1.069,s.z+.34,.49,.026,.15,s.ink);
    for(let k=0;k<3;k++)box(props,s.x-.22,1.109,s.z+.21+.052*k,.63,.006,.012,'#98a297');
    if(i%2===0){
      box(props,s.x-.96,1.065,s.z-.26,.22,.03,.24,'#727e73');
      beam(props,P(s.x-.96,1.08,s.z-.26),P(s.x-.97,1.54,s.z-.23),.026,'#728278');
      beam(props,P(s.x-.97,1.54,s.z-.23),P(s.x-.84,1.65,s.z-.10),.022,'#728278');
      box(props,s.x-.80,1.60,s.z-.075,.27,.055,.19,'#dfcda4');
    }
  }
  if(index===1){
    for(const x of [-4.13,-3.32]){
      box(props,x,.025,2.14,.73,1.29,.82,'#63766c');
      for(let k=0;k<6;k++){box(props,x,.1+k*.18,2.565,.62,.1,.023,'#384e47');box(props,x+.2,.14+k*.18,2.58,.06,.026,.014,'#98c8ab');}
    }
  }else if(index===2){
    box(props,-3.3,.21,2.48,2.9,.46,.71,'#899d92');box(props,-3.30,.60,2.78,2.97,.59,.19,'#72887e');
    for(const x of [-4.22,-3.30,-2.38])box(props,x,.65,2.45,.82,.07,.53,'#b3bdab');
    taper(props,-3.34,.05,1.24,.30,.21,.40,'#839185',8);box(props,-3.34,.46,1.24,1.62,.08,.75,'#ba9a76');
  }else{
    box(props,-4.96,.07,2.02,.98,.08,.61,'#738276');box(props,-4.96,.13,2.02,.45,.75,.35,'#78897f');
    box(props,-4.96,.88,2.02,1.75,.11,.97,'#c0a481');plant(props,-6.37,3.61,.82);
  }
  // Match the editable Blender console footprint, front face and palette.
  const f=officeFacilityAt(index), k=facilityBase;
  box(props,k.x,.012,k.z,k.w,.076,k.d,'#3d4943');
  box(props,k.x,.089,k.z-.025,.69,1.17,.24,'#35453e');
  box(props,k.x,1.18,k.z+.061,1.10,.76,.237,'#283d36');
  box(props,k.x,1.24,3.306,1.006,.59,.008,'#121e1b');
  for(let i=0;i<3;i++)box(props,k.x-.34,1.35+i*.12,3.314,.31+i*.17,.022,.004,f.color);
  const core=[],doors=[];landing(core,doors,index,theme);floorFeature(props,index);
  const interior=[];
  const ivory='#c5cac2';
  // A closed shell for walking only. The overview removes these two external
  // walls and the ceiling to expose the storeys without an X-ray effect.
  box(interior,0,0,4.72,14.92,2.82,.12,theme.wall);box(interior,7.42,0,-1.04,.11,2.82,7.40,theme.wall);
  box(interior,7.42,2.47,3.68,.13,.35,2.04,theme.wall);
  for(let i=0;i<5;i++){
    const x=-5.88+i*2.20;box(interior,x,.72,4.62,2.13,1.52,.07,i%2?'#abc2c0':'#c2d3ca');
    box(interior,x-1.02,.7,4.57,.042,1.58,.04,'#738881');
  }
  for(let j=0;j<3;j++){
    const z=-3.0+j*2.7;box(interior,7.33,.78,z,.06,1.46,2.28,j%2?'#b2c5c1':'#bdcfc7');
    box(interior,7.28,.73,z+1.08,.05,1.55,.047,'#748b7d');
  }
  const ceiling=(x,y,z,w,d,col)=>face(interior,[P(x-w/2,y,z-d/2),P(x+w/2,y,z-d/2),P(x+w/2,y,z+d/2),P(x-w/2,y,z+d/2)],P(0,-1,0),col);
  ceiling(0,2.86,0,15,9.55,'#e0e4da');
  for(const x of [-5,-2.5,0,2.5,5])ceiling(x,2.85,0,.027,9.43,ivory);
  for(const z of [-2.4,0,2.4])ceiling(0,2.85,z,14.89,.027,ivory);
  for(const x of [-4.9,-.6,3.8])for(const z of [-1.9,2.3]){
    ceiling(x,2.83,z,2.11,.36,'#b3bdb1');ceiling(x,2.80,z,2.00,.26,'#fffbe5');
  }
  // Two-sided suspended directory at the corridor junction. The east wing is
  // on the right from reception and the left when approaching from the desks.
  const directory=[],cx=-.55,cz=-.91;
  for(const x of [cx-.98,cx+.98])box(directory,x,2.56,cz,.025,.29,.025,'#626e64');
  const first=directory.length;
  box(directory,cx,2.13,cz,2.59,.45,.065,'#35493f');
  directory[first+3].sign={floor:index,east:'→'};
  directory[first+4].sign={floor:index,east:'←'};
  return {slab,tile,walls,props,interior,core,doors,directory};
}
const lowerFlight=stairMeshes.actual.map(f=>({...f,
  vertices:f.vertices.map(([x,y,z])=>[x,y-physicalRise,z]),center:[f.center[0],f.center[1]-physicalRise,f.center[2]]}));
const geometry=[1,2,3].map(id=>{
  const g=level(id),current=[...g.props,...g.core],upper=id<3?stairMeshes.actual:[],below=id>1?lowerFlight:[];
  // Mesh topology is immutable. Only project when the camera changes.
  g.fixed={
    all:[...current,...g.doors,...(id<3?stairMeshes.overview:[])],
    floor:[...current,...g.doors,...upper],
    walk:[...current,...g.doors,...upper,...below,...g.directory],
    corridor:[...current,...g.doors,...upper],
    lift:[...current,...upper],
  };return g;
});
const angleViews=[.49,.70,.90];
function ortho(w,h,rotation,all,floor,focus,exterior=false){
  const angle=exterior?[.55,.87,.20][rotation]:angleViews[rotation],a=Math.sin(angle),b=Math.cos(angle),pitch=exterior?.31:all?.34:.575,c=Math.cos(pitch),d=Math.sin(pitch);
  const normal=[a*c,d,b*c],local=([x,y,z])=>[x*b-z*a,(x*a+z*b)*d-y*c];
  const points=[];
  for(const x of (exterior?[-8.3,12.8]:[-7.62,12.28]))for(const z of (exterior?[-5.4,6.3]:[-4.96,4.96]))for(const y of [-.36,exterior?10.6:(all?2*levelStep:0)+2.91])points.push(local([x,y,z]));
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const top=w<480?38:41,bot=18,scale=Math.min((w-24)/(maxX-minX),(h-top-bot)/(maxY-minY))*(focus?1.85:1);
  const center=focus?local([focus.x,.98,focus.z+.45]):[(minX+maxX)/2,(minY+maxY)/2];
  const ox=w/2-center[0]*scale,oy=(h+top-bot)/2-center[1]*scale;
  const project=p=>{const q=local(p);return [ox+q[0]*scale,oy+q[1]*scale];};
  const rows=[[2*b*scale/w,0,-2*a*scale/w,2*ox/w-1],[-2*a*d*scale/h,2*c*scale/h,-2*b*d*scale/h,1-2*oy/h],[...normal.map(q=>-q/42),0],[0,0,0,1]];
  return {normal,scale,rows,project,depth:p=>p[0]*normal[0]+p[1]*normal[1]+p[2]*normal[2],ortho:true};
}
const nearPlane=.16;
// Walk camera's view coordinates: positive Z is in front; positive Y is up.
function walkCamera(w,h,eye){
  const sy=Math.sin(eye.yaw),cy=Math.cos(eye.yaw),pitch=eye.pitch,cp=Math.cos(pitch),sp=Math.sin(pitch);
  const focal=Math.min(w*.86,h*.8),cyScreen=h*.5,point=[eye.x,1.56+eye.jump+(eye.elevation??0),eye.z];
  const view=p=>{const dx=p[0]-point[0],dy=p[1]-point[1],dz=p[2]-point[2],f=dx*sy-dz*cy;
    return [dx*cy+dz*sy,dy*cp-f*sp,f*cp+dy*sp];};
  const projectView=p=>[w/2+p[0]*focal/p[2],cyScreen-p[1]*focal/p[2]];
  const project=p=>{const v=view(p);return v[2]>=nearPlane?projectView(v):null;};
  const forward=[sy*cp,sp,-cy*cp],up=[-sy*sp,cp,cy*sp],right=[cy,0,sy];
  const row=(v,k=0)=>[...v,k-v.reduce((t,n,i)=>t+n*point[i],0)];
  const far=60,n=nearPlane,m=(far+n)/(far-n);
  const rows=[row(right.map(x=>x*2*focal/w)),row(up.map((x,i)=>x*2*focal/h+forward[i]*(1-2*cyScreen/h))),row(forward.map(x=>x*m),-2*n*far/(far-n)),row(forward)];
  return {view,project,projectView,rows,eye:point,ortho:false,depth:p=>-view(p)[2],scale:30,w,h};
}
function clipFront(points){
  const out=[];
  for(let j=0;j<points.length;j++){
    const a=points[(j+points.length-1)%points.length],b=points[j],insideA=a[2]>=nearPlane,insideB=b[2]>=nearPlane;
    if(insideA!==insideB){const t=(nearPlane-a[2])/(b[2]-a[2]);out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),nearPlane]);}
    if(insideB)out.push(b);
  }
  return out;
}
function surfaces(mesh,camera,yOffset=0,depthSort=true){
  const faces=[];
  for(const f of mesh){
    const c=f.center,center=[c[0],c[1]+yOffset,c[2]];
    const normal=camera.ortho?camera.normal:camera.eye.map((q,i)=>q-center[i]);
    if(f.normal[0]*normal[0]+f.normal[1]*normal[1]+f.normal[2]*normal[2]<.00001)continue;
    const vertices=yOffset?f.vertices.map(p=>[p[0],p[1]+yOffset,p[2]]):f.vertices;
    const pts=camera.ortho?vertices.map(camera.project):clipFront(vertices.map(camera.view)).map(camera.projectView);
    if(pts.length<3)continue;
    if(!camera.ortho&&(pts.every(p=>p[0]<0)||pts.every(p=>p[0]>camera.w)||pts.every(p=>p[1]<0)||pts.every(p=>p[1]>camera.h)))continue;
    const anchor=f.orderAnchor?[f.orderAnchor[0],f.orderAnchor[1]+yOffset,f.orderAnchor[2]]:center;
    const projected={pts,color:f.color,depth:camera.depth(anchor)+(f.orderBias||0)};
    // Clipping may create a new quadrilateral. Don't texture that as a complete sign.
    if(f.sign&&vertices.every(v=>camera.view(v)[2]>=nearPlane))projected.sign=f.sign;
    faces.push(projected);
  }
  return depthSort?faces.sort((a,b)=>a.depth-b.depth):faces;
}
function paint(ctx,f){
  const p=f.pts;ctx.beginPath();ctx.moveTo(p[0][0],p[0][1]);for(let i=1;i<p.length;i++)ctx.lineTo(p[i][0],p[i][1]);ctx.closePath();ctx.fillStyle=f.color;ctx.fill();
  if(f.sign&&p.length===4){
    const [bl,,tr,tl]=p;
    if(Math.hypot(tr[0]-tl[0],tr[1]-tl[1])<55)return;
    ctx.save();ctx.clip();
    ctx.transform((tr[0]-tl[0])/220,(tr[1]-tl[1])/220,(bl[0]-tl[0])/39,(bl[1]-tl[1])/39,tl[0],tl[1]);
    ctx.fillStyle='#e8bb73';ctx.fillRect(0,0,3,39);ctx.font='700 18px system-ui,sans-serif';ctx.fillText('0'+f.sign.floor,9,25);
    ctx.fillStyle='#eef0dd';ctx.font='650 12px system-ui,sans-serif';ctx.fillText(floors[f.sign.floor-1].name,40,16);
    ctx.fillStyle='#c7d5c7';ctx.font='600 9px system-ui,sans-serif';ctx.fillText(floors[f.sign.floor-1].en,40,29);
    ctx.fillStyle='#f4dfac';ctx.font='600 12px system-ui,sans-serif';ctx.fillText('계단·승강기 '+f.sign.east,135,24);ctx.restore();
  }
}
// Cab moves with its passenger; glazed door seams and handrails stay at eye level.
function paintCab(ctx,camera,pose,trip){
  const mesh=[],u=pose.progress,open=1-clamp(Math.min(u,1-u)/.16,0,1);
  for(const sign of [-1,1]){
    box(mesh,liftX+sign*.85,.05,2,.08,2.37,1.32,'#a9b8af');
    box(mesh,liftX+sign*.795,.94,2,.048,.048,1.12,'#dfcfad');
    const x=liftX+sign*(.37+.72*open);
    box(mesh,x,.04,2.72,.73,.92,.055,'#a5b7ad');box(mesh,x,2.03,2.72,.73,.28,.055,'#bcc9b8');
    for(const side of [-.34,.34])box(mesh,x+side,.96,2.72,.045,1.07,.055,'#c1c8b7');
    box(mesh,x,1.50,2.72,.73,.035,.055,'#b8c3b6');
  }
  box(mesh,liftX,-.04,2.07,1.72,.08,1.44,'#887e6b');box(mesh,liftX,2.39,2.07,1.72,.09,1.44,'#e4deca');
  const x=liftX-.59,z=2.675;
  box(mesh,x,1.54,z,.23,.25,.05,'#334b42');
  const n=Math.round(mix(trip.from,trip.to,u));
  for(let i=0;i<n;i++)box(mesh,x-.07+i*.066,1.61,z-.04,.035,.09,.018,'#ffdc90');
  for(const face of surfaces(mesh,camera,pose.elevation))paint(ctx,face);
}
function mergePaint(ctx,a,b){let i=0,j=0;while(i<a.length||j<b.length){if(j===b.length||(i<a.length&&a[i].depth<=b[j].depth))paint(ctx,a[i++]);else paint(ctx,b[j++]);}}
function wallLabel(ctx,camera,index,offset){
  const p=camera.project([3.59,1.82+offset,-4.48]),r=camera.project([4.59,1.82+offset,-4.48]),u=camera.project([3.59,.82+offset,-4.48]);
  if(!p||!r||!u)return;
  ctx.save();ctx.transform((r[0]-p[0])/64,(r[1]-p[1])/64,(u[0]-p[0])/64,(u[1]-p[1])/64,p[0],p[1]);
  ctx.fillStyle='#fcf5dc';ctx.font='700 17px system-ui,sans-serif';ctx.fillText(levelSigns[index-1],0,0);
  ctx.fillStyle='#e0e6d8';ctx.font='600 9px system-ui,sans-serif';ctx.fillText('M A R K E T   D E S K',0,15);ctx.restore();
}
// Enter council from the chair-free east aisle rather than looking over a
// chair back. Both poses are inside their existing walkable circulation.
const freshEye=(floor=1)=>({x:floor===3?3.03:.28,z:3.92,yaw:floor===3?-.55:-.16,pitch:-.02,jump:0,vy:0});
// Ground footprints, in metres. Keep the union of both renderer designs:
// a desktop does not extend over the empty space either side of the chair.
const visitorRadius=.20;
const workstationFootprints=floors.map((_,i)=>seats.filter(s=>s.floor===i+1).flatMap((s,j)=>[
  {x:s.x,z:s.z,w:Math.max(2.57,desktopWidth(j)),d:1.16},
  {x:s.x,z:s.z+.851,w:.74,d:.66},
]));
function touchesFootprint(x,z,rect){
  const dx=Math.max(0,Math.abs(x-rect.x)-rect.w/2),dz=Math.max(0,Math.abs(z-rect.z)-rect.d/2);
  return dx*dx+dz*dz<visitorRadius*visitorRadius;
}
function collides(x,z,floor){
  if(x>7.10)return !(x<11.86&&z>=2.86&&z<4.41);
  if(x< -7.10||Math.abs(z)>4.4)return true;
  const inRect=(cx,cz,w,d)=>Math.abs(x-cx)<w&&Math.abs(z-cz)<d;
  if(touchesFootprint(x,z,facilityBase))return true;
  if(workstationFootprints[floor-1].some(rect=>touchesFootprint(x,z,rect)))return true;
  if(inRect(5.64,-4.08,1.09,.54)||inRect(6.55,-3.18,.59,.59)||inRect(-6.48,.04,.52,.52))return true;
  if(floor===1&&inRect(-.27,1.63,1.52,.66)||floor===2&&inRect(.46,2.07,.30,1.04)||
    floor===3&&inRect(1.07,1.73,1.58,1.25))return true;
  return floor===1?inRect(-3.72,2.14,.96,.69):floor===2?(inRect(-3.30,2.48,1.69,.63)||inRect(-3.34,1.24,1.04,.59)):(inRect(-4.96,2.02,1.10,.72)||inRect(-6.37,3.61,.59,.59));
}
// A floor visitor may enter the east landing only via the front aisle. The
// open stairwell and shaft cannot be entered without an explicit trip.
export function officeWalkable(x,z,floor){
  return atFloor(floor)&&Number.isFinite(x)&&Number.isFinite(z)&&!collides(x,z,floor);
}
function advance(eye,input,dt,floor){
  const {x:beforeX,z:beforeZ,yaw:beforeYaw,jump:beforeJump,vy:beforeVy}=eye;
  const forward=Number(input.has('forward'))-Number(input.has('back')),strafe=Number(input.has('right'))-Number(input.has('left'));
  eye.yaw+=(Number(input.has('turnR'))-Number(input.has('turnL')))*dt*1.65;
  if(forward||strafe){
    const sy=Math.sin(eye.yaw),cy=Math.cos(eye.yaw),speed=dt*2.9/Math.hypot(strafe,forward);
    const x=eye.x+(forward*sy+strafe*cy)*speed,z=eye.z+(-forward*cy+strafe*sy)*speed;
    if(officeWalkable(x,eye.z,floor))eye.x=x;if(officeWalkable(eye.x,z,floor))eye.z=z;
  }
  if(eye.jump>0||eye.vy>0){eye.vy-=dt*10.5;eye.jump=Math.max(0,eye.jump+eye.vy*dt);if(!eye.jump)eye.vy=0;}
  return eye.x!==beforeX||eye.z!==beforeZ||eye.yaw!==beforeYaw||eye.jump!==beforeJump||eye.vy!==beforeVy;
}
const dom=(doc,tag,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;};
const noMotion=new Set(['offline','unavailable','disconnected','empty','idle','stale','stopped','error','waiting','none']);
function safeState(input={}){
  const agents=new Map();for(const a of Array.isArray(input.agents)?input.agents:[]){
    if(seatFor.has(a?.role))agents.set(a.role,{status:actions.has(a.status)?a.status:'idle',at:typeof a.at==='string'?a.at:null,error:a.error===true});
  }
  const h=input.lastHandoff;const hand=h&&h.from!==h.to&&seatFor.has(h.from)&&seatFor.has(h.to)?{from:h.from,to:h.to,id:[h.from,h.to,h.id??h.seq??h.at??''].join(':')}:null;
  const signals=(Array.isArray(input.events)?input.events:[]).slice(-120).flatMap(e=>e&&Object.hasOwn(kinds,e.kind)&&seatFor.has(e.role)&&typeof e.at==='string'?[{role:e.role,kind:e.kind,at:e.at}]:[]);
  return {agents,hand,signals,selected:seatFor.has(input.selected)?input.selected:'',mode:Object.hasOwn(modes,input.mode)?input.mode:'waiting',paused:input.paused===true||['file','replay'].includes(input.mode)};
}

// Intersect the *same* forward ray as the perspective camera/reticle with
// front-facing workstation LCDs and landing entrances. The small tolerance
// (world units, not pixels) also works on small touch displays.
export function officeSightTarget(eye,floor){
  const cp=Math.cos(eye.pitch),dx=Math.sin(eye.yaw)*cp,dy=Math.sin(eye.pitch),dz=-Math.cos(eye.yaw)*cp;
  if(dz>=-.001)return null;
  let nearest=3.8,best=null;
  const hit=(z,x0,x1,y0,y1,item,reach=nearest)=>{
    const t=(z-eye.z)/dz;
    if(t<.16||t>Math.min(nearest,reach))return;
    const x=eye.x+t*dx,y=1.56+eye.jump+t*dy;
    if(x<x0||x>x1||y<y0||y>y1)return;
    nearest=t;best=item;
  };
  if(eye.z>2.70&&eye.x>7.25){
    hit(2.59,liftX-.86,liftX+.86,.12,2.39,'lift');
    hit(stairLayout.foot,stairLayout.left-.62,stairLayout.right+.62,.1,2.35,'stairs');
  }else{
    const f=officeFacilityAt(floor),k=facilityBase,face=facilityFace;
    if(f&&eye.z>face.z){
      hit(face.z,k.x-face.half,k.x+face.half,face.bottom,face.top,'facility:'+f.view,face.reach);
      if(floor===2)hit(face.z,k.x-.42,k.x+.42,1.96,2.71,'facility:'+f.view,face.reach);
    }
    for(const s of seats)if(s.floor===floor)hit(s.z-.18,s.x-.22-.59,s.x-.22+.59,1.26,1.98,s.key);
  }
  return best;
}
// A stationary plan (not a spinning radar): drafted in the same world X/Z
// coordinates as the desks and circulation geometry. No inferred agent activity.
function makeWalkPlan(doc){
  const el=(tag,cls,text)=>dom(doc,tag,cls,text);
  const svg=(tag,attrs={})=>{
    const n=doc.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n;
  };
  const panel=el('details','md-at-plan'),summary=el('summary','','층 안내도'),box=el('div','md-at-plan-card');
  const title=el('strong'),diagram=svg('svg',{viewBox:'-8.05 -5.35 20.8 10.66','aria-hidden':'true',focusable:'false'});
  const path=(d,cls)=>svg('path',{d,class:cls});
  // The wing connects only at the southern aisle; neither the shaft nor the stair opening is a walkable room.
  diagram.append(path('M-7.5 -4.82H7.5V2.61H12.12V4.82H-7.5Z','plan-room'));
  diagram.append(path('M7.5 2.61V-2H10.3V2.61ZM7.6 -1.48H10.2M8.9 -1.48V2.61','plan-core'));
  for(let i=0;i<5;i++){const z=(stairLayout.turn+.53+i*.69).toFixed(2);diagram.append(path('M7.68 '+z+'h2.42','plan-tread'));}
  diagram.append(svg('rect',{x:liftX-.89,y:1.28,width:1.78,height:1.4,class:'plan-core'}));
  diagram.append(path('M10.72 2.18l.40-.55 .40.55','plan-tread'));
  const features=svg('g'),desks=svg('g');
  const me=svg('g',{class:'plan-you'});
  me.append(path('M0 -.91L.55 .50 0 .30 -.55 .50Z','plan-needle'));
  diagram.append(features,desks,me);
  const legend=el('span','md-at-plan-legend','▲ 내 위치　▰ 선택 좌석');
  const zone=el('span','md-at-plan-zone'),seatLabel=el('span','md-at-plan-seat');
  box.append(title,diagram,legend,zone,seatLabel);panel.append(summary,box);
  panel.open=doc.defaultView.matchMedia?.('(min-width: 651px)').matches??false;
  let signature='',previous='',place='';
  function set(view,trip,floor,chosen,eye){
    panel.hidden=view!=='walk'||!!trip;
    if(panel.hidden||!panel.open)return;
    const key=floor+':'+chosen;
    if(key!==signature){
      signature=key;title.textContent=floor+'F / '+floors[floor-1].name;
      seatLabel.textContent='선택 좌석 · '+(labels.get(chosen)??chosen);
      const furniture=[[-.27,1.63,2.71,.88],[.46,2.07,.22,1.61],[1.07,1.73,2.57,1.14]][floor-1];
      const [x,z,w,d]=furniture;
      const k=facilityBase;
      const consoleMark=svg('rect',{x:k.x-k.w/2,y:k.z-k.d/2,width:k.w,height:k.d,class:'plan-console'});
      const hoverText=svg('title');hoverText.textContent=officeFacilityAt(floor).label;consoleMark.append(hoverText);
      features.replaceChildren(svg('rect',{x:x-w/2,y:z-d/2,width:w,height:d,class:'plan-furniture'}),consoleMark);
      desks.replaceChildren(...seats.filter(s=>s.floor===floor).map(s=>svg('rect',{
        x:s.x-1.24,y:s.z-.52,width:2.48,height:1.04,rx:.13,class:s.key===chosen?'plan-seat plan-target':'plan-seat'
      })));
    }
    const transform='translate('+eye.x.toFixed(2)+' '+eye.z.toFixed(2)+') rotate('+(eye.yaw*180/Math.PI).toFixed(1)+')';
    if(previous!==transform){previous=transform;me.setAttribute('transform',transform);}
    const name=(eye.x>10.24?'엘리베이터 홀':eye.x>7.25?'계단실 앞':eye.z>2.82?'앞쪽 통로':'업무 구역');
    const copy='현위치 · '+name;
    if(place!==copy){place=copy;zone.textContent=copy;}
  }
  return {panel,set};
}

/** Local renderer. Input is sanitized role/status metadata only; no remote
 * account, screen capture, camera, mic, or model capability is requested.
 * Existing update/dispose and onSelect signature preserved. */
export function mountOfficeScene(host,{onSelect,onInspect,onFacility}={}){
  if(!host||typeof host.append!=='function')throw new TypeError('office scene host required');
  const doc=host.ownerDocument,win=doc.defaultView;
  const node=(tag,cls,text)=>dom(doc,tag,cls,text);
  const button=(label,cls='')=>{const n=node('button',cls,label);n.type='button';return n;};
  const root=node('section','md-atelier'),stage=node('div','md-atelier-stage'),canvas=node('canvas'),
    ident=node('div','md-atelier-ident','MARKET DESK / HQ'),compass=node('div','md-atelier-compass'),
    badge=node('span','md-atelier-tag'),reticle=node('span','md-atelier-reticle'),aimLabel=node('span','md-at-aim'),
    fallback=node('p','md-atelier-fallback','이 기기는 3D 그래픽을 표시하지 못합니다. 역할 선택과 모니터는 계속 쓸 수 있습니다.'),
    bar=node('div','md-atelier-bar'),viewTools=node('div','md-atelier-tools md-at-view'),
    floorTools=node('div','md-atelier-tools md-at-floors'),seatTools=node('div','md-atelier-tools md-at-seats'),
    selector=node('select'),allBtn=button('회사 전체'),walkBtn=button('사장 1인칭'),orbitBtn=button('시점 전환'),focusBtn=button('자리 확대'),monBtn=button('모니터 열기'),
    info=node('p','md-atelier-note'),hint=node('p','md-atelier-hint'),walkTools=node('div','md-atelier-walk-tools'),
    monitorPane=node('section','md-atelier-monitor'),monTitle=node('h3'),monMode=node('p','md-at-source'),monRole=node('p'),
    monList=node('ol'),monFoot=node('p','md-at-source','실제 컴퓨터 화면이나 대화 내용은 표시하지 않습니다.'),
    closeMon=button('모니터 닫기'),floorButtons=[],floorStatus=[];
  root.setAttribute('aria-label','마켓 데스크 3층 사무실');
  canvas.setAttribute('aria-label','3층 회사 전경. 사장 1인칭 모드에서는 이 영역에 초점을 두고 이동할 수 있습니다.');
  canvas.tabIndex=0;canvas.setAttribute('role','group');canvas.setAttribute('aria-describedby','office-walk-hint');reticle.setAttribute('aria-hidden','true');
  selector.setAttribute('aria-label','사무실 역할 선택');monitorPane.setAttribute('aria-label','선택한 자리 모니터');monitorPane.hidden=true;reticle.hidden=badge.hidden=true;
  viewTools.setAttribute('aria-label','보기 방식');floorTools.setAttribute('aria-label','층 선택');
  const plan=makeWalkPlan(doc);stage.append(plan.panel);
  const outsideBtn=button('사옥 외관'),doorBtn=button('정문 가까이','md-at-entry-action');
  stage.append(doorBtn);
  outsideBtn.hidden=doorBtn.hidden=true;
  const immersion=node('div','md-at-immersion'),lockBtn=button('마우스 고정'),fullBtn=button('전체 화면'),
    immersionStatus=node('span','md-at-immersion-status');
  immersion.setAttribute('role','group');immersion.setAttribute('aria-label','화면 조작');
  immersionStatus.setAttribute('role','status');immersionStatus.setAttribute('aria-live','polite');
  immersion.append(immersionStatus,lockBtn,fullBtn);stage.append(immersion);
  const options=new Map();for(const s of seats){const op=node('option',null,labels.get(s.key));op.value=s.key;selector.append(op);options.set(s.key,op);}
  viewTools.append(outsideBtn,allBtn,walkBtn,orbitBtn);
  for(const row of officeFloorDirectory()){
    const b=button('', 'md-at-floor'),index=node('span','md-at-floor-index',row.level+'F');
    const name=node('strong','md-at-floor-name',row.name),purpose=node('span','md-at-floor-purpose',row.purpose);
    const status=node('small','md-at-floor-status');
    b.setAttribute('aria-label',row.level+'층 '+row.name);
    b.setAttribute('aria-describedby','md-at-floor-'+row.level+'-status');
    status.id='md-at-floor-'+row.level+'-status';
    b.append(index,name,purpose,status);floorButtons.push(b);floorStatus.push(status);floorTools.append(b);
  }
  seatTools.append(selector,focusBtn,monBtn);aimLabel.setAttribute('aria-hidden','true');aimLabel.hidden=true;stage.append(canvas,ident,compass,badge,reticle,aimLabel,fallback);
  const touchActions=[['turnL','왼쪽 회전','↶'],['forward','앞으로','↑'],['turnR','오른쪽 회전','↷'],['left','왼쪽 이동','←'],['back','뒤로','↓'],['right','오른쪽 이동','→']];
  const moveButtons=new Map();for(const [a,label,icon] of touchActions){const b=button(icon);b.title=label;b.setAttribute('aria-label',label);walkTools.append(b);moveButtons.set(b,a);}
  const jumpBtn=button('점프','md-at-jump');walkTools.append(jumpBtn);walkTools.hidden=true;
  const transport=node('nav','md-at-transit'),use=button('바라보는 대상 열기','md-at-use'),up=button('계단 올라가기'),dn=button('계단 내려가기'),
    lift=button('엘리베이터 호출'),stairs=button('계단실로'),skip=button('도착층 바로 보기'),leave=button('사무실로'),
    transitState=node('span','md-at-transit-status');
  transport.setAttribute('aria-label','건물 내 이동');transitState.setAttribute('role','status');
  transport.append(use,lift,stairs,dn,up,skip,leave,transitState);
  hint.id='office-walk-hint';
  hint.textContent='각 층의 황동 안내 단말에서 배치도·관제·터미널을 열 수 있습니다. WASD 이동 · ← → 회전 · Space 점프 · E 또는 ‘바라보는 대상 열기’로 가까운 모니터 정면이나 승강장을 선택합니다. ‘모니터 열기’는 목록에서 고른 좌석입니다. 마우스 고정 시 버튼을 누르지 않고 둘러봅니다. Esc로 고정을 풀고, 일반 보기에서는 Esc로 나갑니다. 모바일은 드래그로 둘러보고 이동 버튼을 길게 누르세요.';
  hint.hidden=true;
  const monHead=node('header');monHead.append(monTitle,closeMon);monitorPane.append(monHead,monMode,monRole,monList,monFoot);
  bar.append(viewTools,seatTools,info);root.append(stage,floorTools,bar,transport,hint,walkTools,monitorPane);host.append(root);
  let ctx=null;try{ctx=canvas.getContext('2d');}catch{/* Role selection still works. */}
  fallback.hidden=!!ctx;for(const b of [allBtn,walkBtn,orbitBtn,focusBtn,...floorButtons])b.disabled=!ctx;
  const media=win.matchMedia?.('(prefers-reduced-motion: reduce)'),now=()=>win.performance?.now?.()??Date.now();
  let trip=null,tripTimer=null,tripAt=0,dock='',notice='';
  let state=safeState(),view='all',floor=1,rotation=0,chosen='session',focus=false,monOpen=false,eye=freshEye(),
    disposed=false,visible=true,frameId=null,lastDraw=-Infinity,cameraStepping=false,dirty=true,width=0,height=0,ratio=1,
    stateKey='',prior=new Map(),starts=new Map(),lastHand=null,handAt=-Infinity,picks=[],hover='',drag=null,cancelClick=false,lastCache='',staticCache=[];
  let blender=null,blenderAbort=null,officeMesh=null,people=null,peopleAttempt=null,autoExterior=true,ambientEnabled=false,ambientWake=null,ambientDeadline=null,ambientNext=null;
  const rest=button('휴식 연출'),restLabel=node('small','md-at-rest-label');rest.hidden=restLabel.hidden=true;
  rest.setAttribute('aria-pressed','false');
  function setAmbientWake(next){
    if(next===ambientDeadline)return;
    if(ambientWake!==null)win.clearTimeout(ambientWake);ambientWake=null;ambientDeadline=next;
    if(next!==null)ambientWake=win.setTimeout(()=>{ambientWake=null;ambientDeadline=null;schedule();},Math.max(12,next-Date.now()));
  }
  let orbitTick=-1,orbitMesh=[],combinedOrbit=null;
  function orbitFaces(tick){
    if(orbitTick!==tick){orbitTick=tick;orbitMesh=researchOrbitFaces(tick*TAU/48);combinedOrbit=null;}
    return orbitMesh;
  }
  function includeOrbit(faces,tick){
    const mesh=orbitFaces(tick);
    if(combinedOrbit?.base!==faces)combinedOrbit={base:faces,faces:[...faces,...mesh]};
    return combinedOrbit.faces;
  }
  const figureCache=new Map(),renderControls=node('div','md-atelier-tools md-at-render-controls'),renderSwitch=button('Blender 3D 보기'),renderStatus=node('small','md-at-render-status');
  renderStatus.setAttribute('role','status');renderStatus.setAttribute('aria-live','polite');
  renderControls.append(renderSwitch,renderStatus,rest,restLabel);bar.append(renderControls);
  const renderCopy={canvas:'그래픽 · 기본 보기',loading:'그래픽 · 3D 사무실 불러오는 중',blender:'그래픽 · Blender 3D',fallback:'그래픽 · 기본 보기 (3D 불러오기 실패)'};
  function rendererStatus(mode){
    if(stage.dataset.renderer===mode)return;
    stage.dataset.renderer=mode;renderStatus.textContent=renderCopy[mode];
    renderSwitch.textContent=mode==='blender'||mode==='loading'?'기본 보기로 전환':'Blender 3D 보기';
  }
  // Geometry for people is optional. Art failure never changes the building,
  // the current camera, focused control, evidence, or model-call budget.
  function loadPeople(signal){
    if(people){if(stage.dataset.people!=='makehuman')stage.dataset.people='makehuman';return;}
    if(peopleAttempt===signal)return;peopleAttempt=signal;stage.dataset.people='loading';
    import('./office-makehuman.js').then(m=>signal.aborted?null:m.loadOfficePeople(signal)).then(a=>{
      if(signal.aborted||disposed||!blender)return;
      if(!a){stage.dataset.people='basic';return;}
      people=a;stage.dataset.people='makehuman';figureCache.clear();schedule();
    }).catch(()=>{if(!signal.aborted&&!disposed)stage.dataset.people='basic';});
  }
  function stopBlender(mode='fallback'){
    const returnToBuilding=[outsideBtn,doorBtn,rest].includes(doc.activeElement);
    ambientEnabled=false;setAmbientWake(null);stage.dataset.people='basic';
    blenderAbort?.abort();blender?.dispose();blender=null;figureCache.clear();if(view==='exterior'||view==='entry')view='all';outsideBtn.hidden=doorBtn.hidden=true;rendererStatus(mode);ui();if(returnToBuilding&&root.getClientRects().length)allBtn.focus({preventScroll:true});lastCache='';schedule();
  }
  // Never use device-name heuristics or probe another account. Reduced-motion
  // and data-saving clients keep the lighter view unless explicitly selected.
  function requestBlender(){
    if(!ctx){rendererStatus('fallback');return;}
    blenderAbort?.abort();rendererStatus('loading');blenderAbort=new AbortController();
    const signal=blenderAbort.signal,onLost=()=>{if(!disposed&&!signal.aborted)stopBlender();};
    // Request only this immutable, local asset and only after the visitor is
    // eligible. Its fetch overlaps module loading. A successfully validated
    // CPU mesh lives for this mount; every graphics context still starts new.
    const pending=officeMesh?null:fetch(new URL('./office-blender-model.json',import.meta.url),{signal,credentials:'omit',redirect:'error'});
    Promise.all([import('./office-blender.js'),pending]).then(async ([m,response])=>{
      if(signal.aborted)return null;
      const model=officeMesh??await m.boundedModel(response);
      if(signal.aborted)return null;
      const layer=m.openBlenderLayer(stage,canvas,signal,onLost,model);
      if(layer&&!signal.aborted)officeMesh=model;
      return layer;
    }).then(layer=>{
      if(signal.aborted){layer?.dispose();return;}
      if(!layer){onLost();return;}blender=layer;outsideBtn.hidden=false;
      if(autoExterior&&view==='all'&&!focus&&!monOpen)view='exterior';ui();schedule();
    }).catch(onLost);
  }
  function startBlender(){
    const mode=new URLSearchParams(win.location?.search??'').get('renderer');
    if(!ctx){rendererStatus('fallback');renderSwitch.disabled=true;return;}
    if(mode==='canvas'||(mode!=='blender'&&(media?.matches||win.navigator?.connection?.saveData===true)))rendererStatus('canvas');
    else requestBlender();
    listen(rest,'click',()=>{if(!blender||media?.matches)return;ambientEnabled=!ambientEnabled;figureCache.clear();setAmbientWake(null);ui();schedule();});
    listen(renderSwitch,'click',()=>{if(['blender','loading'].includes(stage.dataset.renderer))stopBlender('canvas');else requestBlender();});
  }
  // Group immutable employee geometry by floor. Moving the camera never
  // regenerates figures; animated poses update at 12Hz while the lens is free.
  function figures(id,walk,at,motion,hand,transient,handAge){
    const workers=[];let anim=false,amb=false;const epoch=Date.now();
    for(const [i,s] of seats.entries())if(s.floor===id){
      const status=state.agents.get(s.key)?.status??'idle',age=at-(starts.get(s.key)??at);
      const event=transient&&hand.from===s.key&&!['stopped','stale','working'].includes(status);
      const active=motion&&(status==='working'||status==='talking'||(status==='walking'&&age<1300)||event);
      const observed=state.agents.get(s.key),result=ambientEnabled?blender?.idleFrame({key:s.key,floor:id,at:epoch,mode:state.mode,status,atSignal:observed?.at?Date.parse(observed.at):null,
        enabled:ambientEnabled,visible:visible&&doc.visibilityState!=='hidden',renderable:!!blender,paused:state.paused,reduced:!!media?.matches,error:!!observed?.error,
        blocked:!!trip||monOpen||view==='entry'||view==='exterior'}):null;
      const pose=result?.pose??null;amb=amb||!!pose;
      if(result?.nextAt!=null)ambientNext=ambientNext===null?result.nextAt:Math.min(ambientNext,result.nextAt);
      workers.push({i,s,status,age,event,active,pose});anim=anim||active;
    }
    const key=[walk,motion,!!people,workers.map(w=>w.status).join('|'),anim?Math.floor(at/84):0,amb?Math.floor(epoch/100):0].join(':');
    let data=figureCache.get(id);if(data?.key===key)return data;
    const faces=walk?[...geometry[id-1].directory]:[],points=[];
    for(const {i,s,status,age,event,pose} of workers){
      const travel=event?Math.sin(Math.PI*handAge/1800)*.9:0;
      let pos=null;
      // 사람 모형 대신 클로드 직원을 그린다. 사람 모형 자산은 로딩 상태 표시에만 남는다.
      pos=clawd(faces,s,i,status,Math.max(0,age),motion||!!pose,travel,pose);
      points.push({s,status,pos});
    }
    // 통로를 오가는 장식용 클로드는 사장 1인칭에서만 움직인다. 다른 보기는 정지 화면을 유지한다.
    wallScreen(faces);
    // 1층 안내 데스크의 접수 담당 클로드: 방문객 쪽(+Z)을 본다.
    if(id===1)clawdFigure(faces,-.27,.98,{yaw:Math.PI,lift:.74,blink:motion&&walk&&(at%3800)<140});
    roamingClawds(faces,id,at,motion&&walk);if(motion&&walk)anim=true;
    data={key,faces,points,anim};figureCache.set(id,data);return data;
  }
  const remembered=new Map([[1,'session']]);
  const down=new Map(),listeners=[],listen=(n,e,fn,op)=>{n.addEventListener(e,fn,op);listeners.push(()=>n.removeEventListener(e,fn,op));};
  // Move the actual controls, not a visual copy: touch, keyboard and screen readers
  // encounter one set of controls in the same order. Only change layout at the breakpoint.
  const phoneControls=win.matchMedia?.('(max-width: 650px) and (pointer: coarse), (max-height: 540px) and (orientation: landscape) and (pointer: coarse)');
  const finePointer=win.matchMedia?.('(any-pointer: fine)');
  const nativeFull=typeof root.requestFullscreen==='function'&&typeof doc.exitFullscreen==='function';
  const canLock=typeof canvas.requestPointerLock==='function'&&typeof doc.exitPointerLock==='function';
  const locked=()=>doc.pointerLockElement===canvas,fs=()=>doc.fullscreenElement===root;
  let wantsLock=false,large=false,changingFullscreen=false;
  function releaseLook(){
    wantsLock=false;
    if(locked())doc.exitPointerLock();
  }
  function immersionUI(){
    lockBtn.hidden=!ctx||!!trip||monOpen||(!locked()&&finePointer?.matches===false);
    lockBtn.setAttribute('aria-pressed',String(locked()));
    lockBtn.textContent=locked()?'고정 해제 · Esc':view==='walk'?'마우스 고정':'1인칭 · 마우스 고정';
    fullBtn.setAttribute('aria-pressed',String(fs()||large));
    fullBtn.textContent=fs()?'전체 화면 종료':large?'화면 축소':nativeFull?'전체 화면':'화면 확대';
  }
  function lockError(){
    if(disposed||!wantsLock)return;
    wantsLock=false;immersionStatus.textContent='고정할 수 없습니다. 화면을 드래그해서 둘러보세요.';immersionUI();
  }
  listen(lockBtn,'click',()=>{
    if(locked()){releaseLook();return;}
    if(!ctx||trip||monOpen||wantsLock)return;
    if(view!=='walk')walkBtn.click();
    if(!canLock){immersionStatus.textContent='이 환경에서는 화면을 드래그해서 둘러보세요.';return;}
    wantsLock=true;immersionStatus.textContent='';canvas.focus({preventScroll:true});
    try{canvas.requestPointerLock()?.catch(lockError);}catch{lockError();}
  });
  listen(doc,'pointerlockchange',()=>{
    if(locked()&&(!wantsLock||view!=='walk'||trip||monOpen)){releaseLook();return;}
    wantsLock=locked();drag=null;hover='';down.clear();immersionUI();schedule();
  });
  listen(doc,'pointerlockerror',lockError);
  if(finePointer?.addEventListener)listen(finePointer,'change',immersionUI);
  function setLarge(next,message=''){
    large=next;root.classList.toggle('md-at-large',next);
    immersionStatus.textContent=message;immersionUI();measure();
    if(next&&view==='walk')revealPhoneDock();
  }
  listen(fullBtn,'click',async()=>{
    if(changingFullscreen)return;
    immersionStatus.textContent='';
    if(large){setLarge(false);return;}
    if(!nativeFull){setLarge(true,'전체 화면 미지원 · 페이지 안에서 확대했습니다.');return;}
    changingFullscreen=true;
    const exiting=fs();
    try{if(exiting)await doc.exitFullscreen();else await root.requestFullscreen();}
    catch{
      if(!disposed){
        if(exiting)immersionStatus.textContent='브라우저가 전체 화면 종료를 허용하지 않았습니다. Esc를 눌러 보세요.';
        else setLarge(true,'브라우저가 전체 화면 전환을 허용하지 않았습니다. 페이지 안에서 확대했습니다.');
      }
    }finally{changingFullscreen=false;}
  });
  listen(doc,'fullscreenchange',()=>{if(!fs())releaseLook();immersionUI();measure();});
  listen(root,'keydown',e=>{
    if(e.key==='Escape'&&large&&!locked()){
      e.preventDefault();e.stopPropagation();setLarge(false);fullBtn.focus({preventScroll:true});
    }
  },true);
  function placeWalkTools(){
    const touch=!!phoneControls?.matches,next=touch?floorTools:monitorPane;
    root.classList.toggle('md-at-touch-dock',touch);
    const active=doc.activeElement,restore=walkTools.contains(active)||active===use;
    if(walkTools.nextElementSibling!==next)root.insertBefore(walkTools,next);
    // Reuse the same action in the mobile dock, close to the reticle and pad.
    // In desktop mode it stays with the matching transport controls.
    if(touch&&use.parentElement!==walkTools)walkTools.append(use);
    else if(!touch&&use.parentElement!==transport)transport.prepend(use);
    use.textContent=touch?'열기':use.getAttribute('aria-label')??'바라보는 대상 열기';
    if(restore&&doc.activeElement!==active)active.focus({preventScroll:true});
  }
  placeWalkTools();
  if(phoneControls?.addEventListener)listen(phoneControls,'change',placeWalkTools);
  function revealPhoneDock(){
    if(!phoneControls?.matches)return;
    const top=stage.getBoundingClientRect().top,bottom=walkTools.getBoundingClientRect().bottom;
    const height=win.innerHeight;
    // On deliberate entry only, frame the view and pad together. Don't pin the
    // page or intercept normal scrolling in the gutter, during travel or on return.
    if(bottom-top<=height-8&&(top<0||bottom>height)){
      win.scrollBy({top:top-Math.max(4,Math.floor((height-(bottom-top))/2)),behavior:'instant'});
    }
  }
  const label=k=>labels.get(k)??k;
  const status=k=>{const a=state.agents.get(k);return a?.error?'오류 신호':a?.status==='idle'&&a.at?'대기 신호':actionCopy[a?.status]??actionCopy.idle;};
  let renderedAim;
  function syncAim(){
    const enabled=view==='walk'&&!trip,target=enabled?officeSightTarget(eye,floor):null;
    use.hidden=!enabled;
    if(renderedAim===target)return;renderedAim=target;
    use.disabled=!target;aimLabel.hidden=!target;
    reticle.classList.toggle('md-at-acquired',!!target);
    const facility=facilities.find(f=>target==='facility:'+f.view);
    const name=facility?.label??(target==='lift'?'엘리베이터':target==='stairs'?'계단실':target?label(target)+' 모니터':'');
    aimLabel.textContent=name;
    const description=name?'바라보는 대상 열기 · '+name:'바라보는 대상 열기';
    use.setAttribute('aria-label',description);
    use.textContent=phoneControls?.matches?'열기':description;
  }
  function ui(){
    if((wantsLock||locked())&&(view!=='walk'||monOpen||trip))releaseLook();
    immersionUI();syncAim();
    plan.set(view,trip,floor,chosen,eye);
    const walk=view==='walk',all=view==='all',ext=view==='exterior'||view==='entry';
    outsideBtn.setAttribute('aria-pressed',String(view==='exterior'));doorBtn.hidden=!ext||!blender;doorBtn.textContent=view==='entry'?'로비 입장':'정문 가까이';
    if(view==='entry'&&blender)doorBtn.dataset.officeLobbyEnter='';else delete doorBtn.dataset.officeLobbyEnter;
    rest.hidden=!blender;rest.disabled=!!media?.matches;rest.setAttribute('aria-pressed',String(ambientEnabled));restLabel.hidden=!ambientEnabled||!blender;
    if(blender&&ambientEnabled)restLabel.textContent=blender.officeAmbienceLabel;
    stage.classList.toggle('md-at-exterior',ext);stage.dataset.officeView=view;stage.dataset.officeFloor=String(floor);
    allBtn.setAttribute('aria-pressed',String(all));walkBtn.setAttribute('aria-pressed',String(walk));focusBtn.setAttribute('aria-pressed',String(focus));
    for(const [i,row] of floorDirectory(state).entries()){
      const button=floorButtons[i],statusNode=floorStatus[i];
      button.setAttribute('aria-pressed',String(!all&&!ext&&row.level===floor));
      const copy=row.seats+'석 · '+(row.active?row.source+' 신호 '+row.active+'건':'작업 신호 없음');
      if(statusNode.textContent!==copy)statusNode.textContent=copy;
    }
    ident.textContent=ext?'MARKET DESK / HEADQUARTERS':all?'MARKET DESK / HQ':('FLOOR 0'+floor+' / '+floors[floor-1].en);
    compass.textContent=view==='exterior'?'사옥 외관':view==='entry'?'1층 정문':all?'건물 전체':walk?'사장 1인칭':'층별 조감도';
    info.textContent=view==='exterior'?'3층 사옥입니다. 정문에서 로비로 들어가거나 회사 전체를 눌러 층별 단면을 보세요.':view==='entry'?'정문을 바라보고 있습니다. 로비 입장을 누르면 1층에서 걸을 수 있습니다.':all?'전 층을 펼쳐 본 단면도입니다. 층이나 좌석을 고르면 가까이 볼 수 있습니다.':walk?floor+'층 '+floors[floor-1].name+' · 층 카드는 엘리베이터 목적지입니다.':floor+'층 '+floors[floor-1].name+' · 컴퓨터나 역할을 선택한 뒤 모니터를 열어 보세요.';
    if(floor===2&&(view==='floor'||walk)){
      info.textContent+=' 황동 단말 위의 금색 구체는 클로드 코드 3D 관제입니다.';
      if(blender)info.textContent+=' 초록 러그와 벤치가 있는 곳은 휴게실입니다.';
    }
    transport.hidden=!walk;walkTools.hidden=hint.hidden=reticle.hidden=!walk||!!trip;
    stairs.hidden=lift.hidden=!!trip||!!dock;up.hidden=dn.hidden=dock!=='stairs'||!!trip;
    up.disabled=floor===3;dn.disabled=floor===1;leave.hidden=!dock||!!trip;skip.hidden=!trip;
    transitState.textContent=notice;monBtn.disabled=!!trip;selector.disabled=!!trip;
    for(const [i,b] of floorButtons.entries())b.disabled=!ctx||!!trip||(walk&&i+1===floor);
    if(trip)compass.textContent=(trip.method==='stairs'?'계단':'엘리베이터')+' · '+trip.from+'F → '+trip.to+'F';
    else if(walk&&dock)compass.textContent=dock==='lift'?'엘리베이터 홀':'계단실';
    stage.classList.toggle('md-at-first',walk);
    orbitBtn.hidden=walk||view==='entry';focusBtn.hidden=walk||ext;selector.value=chosen;focusBtn.textContent=focus?'층 전체 보기':'자리 확대';
    monBtn.setAttribute('aria-expanded',String(monOpen));monitorPane.hidden=!monOpen;
    if(monOpen){
      const s=seatFor.get(chosen),a=state.agents.get(chosen);
      monTitle.textContent=(s?.floor??floor)+'F / '+label(chosen)+' 모니터';
      monMode.textContent=(modes[state.mode]??modes.waiting)+' · '+status(chosen);
      monRole.textContent=a?.at?'마지막 신호 '+shortTime(a.at)+' KST':'이 역할의 관측 신호가 없습니다.';
      const recent=state.signals.filter(e=>e.role===chosen).slice(-3).reverse();
      const sig=JSON.stringify(recent);if(monList.dataset.signature!==sig){monList.dataset.signature=sig;monList.replaceChildren();for(const e of recent)monList.append(node('li',null,shortTime(e.at)+' · '+kinds[e.kind]));}
    }
  }
  function schedule(force=true){
    if(force)dirty=true;if(disposed||!ctx||!visible||doc.visibilityState==='hidden'||frameId!==null)return;
    frameId=win.requestAnimationFrame(draw);
  }
  function measure(){
    const rect=stage.getBoundingClientRect(),w=Math.round(rect.width),h=Math.round(rect.height),r=clamp(win.devicePixelRatio||1,1,w<600?1.6:1.8);
    if(!w||!h)return;
    if(w!==width||h!==height||r!==ratio){width=w;height=h;ratio=r;canvas.width=Math.round(w*r);canvas.height=Math.round(h*r);lastCache='';schedule();}
  }
  function cancelTrip(){
    if(tripTimer!==null)win.clearTimeout(tripTimer);
    tripTimer=null;trip=null;
  }
  function setFloor(n,asWalk=view==='walk',preferred){
    if(n<1||n>3)return;
    const pick=[preferred,chosen,remembered.get(n)].find(k=>seatFor.get(k)?.floor===n)??seats.find(s=>s.floor===n).key;
    const changed=pick!==chosen;chosen=pick;remembered.set(n,pick);
    cancelTrip();dock='';notice='';floor=n;view=asWalk?'walk':'floor';focus=false;eye=freshEye(n);down.clear();hover='';lastCache='';ui();schedule();
    if(changed)onSelect?.(chosen);
  }
  function approach(method,keyboard=false){
    if(trip||view!=='walk')return;
    releaseLook();dock=method;notice=method==='lift'?'엘리베이터 홀입니다. 위에서 목적층 카드를 선택하세요.':'같은 층에서 계단실로 이동했습니다. 올라가거나 내려갈 수 있습니다.';
    eye={...freshEye(),x:method==='lift'?liftX:stairLayout.left,z:3.72,yaw:0,pitch:-.11};
    monOpen=false;down.clear();drag=null;hover='';lastCache='';ui();schedule();
    if(keyboard){
      // A deliberate keyboard activation hides the shortcut. Continue at the
      // nearest valid destination, never at the document body or a disabled control.
      const destinations=method==='lift'?[floorButtons[floor],floorButtons[floor-2]]:[up,dn];
      const next=destinations.find(b=>b&&!b.disabled&&!b.hidden)??canvas;
      next.focus();
    }
  }
  function arrive(){
    if(!trip)return;const ended=trip,up=ended.to>ended.from,refocus=doc.activeElement===skip;
    setFloor(ended.to,true);dock=ended.method;
    eye={...freshEye(),x:dock==='lift'?liftX:up?stairLayout.right:stairLayout.left,z:3.55,yaw:-Math.PI/2,pitch:-.06};
    notice=floor+'층 '+floors[floor-1].name+' 도착.';ui();schedule();
    // Arriving while a visitor is reading the terminal/chat must never steal focus.
    if(refocus&&root.getClientRects().length)canvas.focus({preventScroll:true});
  }
  function go(to,method){
    if(trip||view!=='walk')return;
    const plan=officeTrip(floor,to,method);if(!plan)return;
    trip=plan;tripAt=now();dock=method;monOpen=false;down.clear();drag=null;hover='';notice=floor+'층에서 '+to+'층으로 이동합니다.';
    picks=[];lastCache='';ui();canvas.focus({preventScroll:true});
    if(media?.matches){arrive();return;}
    // Rendering can pause offscreen or behind the terminal. The trip cannot.
    tripTimer=win.setTimeout(()=>{if(!disposed&&trip===plan)arrive();},plan.duration);
    schedule();
  }
  function setSelected(k,emit=true){
    if(!seatFor.has(k))return;chosen=k;remembered.set(seatFor.get(k).floor,k);
    if(view==='floor'&&seatFor.get(k).floor!==floor){floor=seatFor.get(k).floor;lastCache='';}
    ui();schedule();if(emit)onSelect?.(k);
  }
  function useSightline(){
    if(view!=='walk'||trip)return;
    const target=officeSightTarget(eye,floor);
    if(target==='lift'||target==='stairs')approach(target);
    else if(target?.startsWith('facility:')){
      const f=officeFacilityAt(floor);
      if(!f||target!=='facility:'+f.view||!onFacility||changingFullscreen)return;
      releaseLook();down.clear();drag=null;hover='';
      if(large)setLarge(false);
      if(fs()){
        changingFullscreen=true;
        const from=floor;
        // Repeated activation must not schedule two transitions while exiting.
        void (async()=>{
          try{await doc.exitFullscreen();}
          catch{if(!disposed)immersionStatus.textContent='전체 화면을 종료한 뒤 단말을 다시 열어 주세요.';return;}
          finally{changingFullscreen=false;}
          if(!disposed&&view==='walk'&&floor===from&&!trip)onFacility(f);
        })();
      } else onFacility(f);
    } else if(target)inspect(target);
  }
  let monitorReturn=null;
  function inspect(k=chosen){
    if(trip||!seatFor.has(k))return;
    monitorReturn=view==='walk'&&[canvas,use].includes(doc.activeElement)?doc.activeElement:monBtn;
    setSelected(k);monOpen=true;ui();onInspect?.(k);
    if(win.CustomEvent)host.dispatchEvent(new win.CustomEvent('office-monitor-open',{bubbles:true,detail:{role:k,floor:seatFor.get(k).floor}}));
    closeMon.focus();
  }
  function returnFocus(){
    monOpen=false;ui();
    const restore=monitorReturn&&!monitorReturn.disabled&&!monitorReturn.hidden?monitorReturn:monBtn;
    restore.focus();monitorReturn=null;
  }
  function jump(){if(!trip&&view==='walk'&&eye.jump<=0&&eye.vy===0){eye.vy=3.75;schedule();}}
  const stopAutomatic=()=>{autoExterior=false;};
  listen(root,'pointerdown',stopAutomatic,{capture:true,passive:true});listen(root,'keydown',stopAutomatic,true);
  listen(outsideBtn,'click',()=>{if(!blender)return;cancelTrip();dock='';notice='';view='exterior';focus=false;down.clear();hover='';lastCache='';ui();schedule();});
  listen(doorBtn,'click',()=>{if(!blender)return;if(view==='entry'){setFloor(1,true);canvas.focus({preventScroll:true});revealPhoneDock();return;}view='entry';ui();schedule();});
  listen(allBtn,'click',()=>{autoExterior=false;cancelTrip();dock='';notice='';view='all';focus=false;down.clear();hover='';lastCache='';ui();schedule();});
  listen(walkBtn,'click',()=>{if(trip)return;floor=view==='all'?seatFor.get(chosen)?.floor??1:floor;setFloor(floor,true);canvas.focus({preventScroll:true});revealPhoneDock();});
  for(const [i,b] of floorButtons.entries())listen(b,'click',()=>{if(view==='walk')go(i+1,'lift');else setFloor(i+1);});
  const keyboardShortcut=(event,button)=>event?.detail===0&&doc.activeElement===button;
  listen(stairs,'click',event=>approach('stairs',keyboardShortcut(event,stairs)));
  listen(lift,'click',event=>approach('lift',keyboardShortcut(event,lift)));
  listen(up,'click',()=>go(floor+1,'stairs'));listen(dn,'click',()=>go(floor-1,'stairs'));
  listen(skip,'click',arrive);listen(leave,'click',()=>{setFloor(floor,true);canvas.focus({preventScroll:true});});
  listen(plan.panel,'toggle',()=>{plan.set(view,trip,floor,chosen,eye);});
  listen(selector,'change',()=>{const k=selector.value;if(view==='walk'&&seatFor.get(k)?.floor!==floor)setFloor(seatFor.get(k).floor,true,k);else setSelected(k);});
  listen(orbitBtn,'click',()=>{rotation=(rotation+1)%angleViews.length;lastCache='';schedule();});
  listen(focusBtn,'click',()=>{view='floor';floor=seatFor.get(chosen)?.floor??floor;focus=!focus;lastCache='';ui();schedule();});
  listen(use,'click',useSightline);
  listen(monBtn,'click',()=>monOpen?returnFocus():inspect());listen(closeMon,'click',returnFocus);
  // Opposing directions or a solid wall can put the renderer to sleep.
  // Wake only when the direction set changes, including releasing one of a pair.
  // Multiple physical keys or pointers can hold one action. Repeats and
  // duplicate pointerup/lostcapture must not change another holder's state.
  function pressMove(action,source){
    const holders=down.get(action);
    if(holders){holders.add(source);return;}
    down.set(action,new Set([source]));schedule();
  }
  function releaseMove(action,source){
    const holders=down.get(action);
    if(!holders?.delete(source)||holders.size)return;
    down.delete(action);if(down.size)schedule();
  }
  for(const [b,name] of moveButtons){
    listen(b,'pointerdown',e=>{if(view!=='walk')return;e.preventDefault();b.setPointerCapture?.(e.pointerId);pressMove(name,e.pointerId);});
    for(const ev of ['pointerup','pointercancel','lostpointercapture'])listen(b,ev,e=>releaseMove(name,e.pointerId));
    // Keyboard activation (or assistive tech's click without a pointer) takes a single step.
    listen(b,'click',e=>{if(view==='walk'&&e.detail===0){advance(eye,new Set([name]),.12,floor);schedule();}});
  }
  listen(jumpBtn,'click',jump);
  const mapKeys={KeyW:'forward',ArrowUp:'forward',KeyS:'back',ArrowDown:'back',KeyA:'left',KeyD:'right',ArrowLeft:'turnL',ArrowRight:'turnR'};
  listen(monitorPane,'keydown',e=>{if(e.code==='Escape'){e.preventDefault();returnFocus();}});
  listen(canvas,'keydown',e=>{
    if(trip){if(e.code==='Escape'){e.preventDefault();arrive();}return;}
    if(view!=='walk'||e.ctrlKey||e.altKey||e.metaKey)return;
    if(mapKeys[e.code]){e.preventDefault();pressMove(mapKeys[e.code],e.code);}
    else if(e.code==='Space'){e.preventDefault();if(!e.repeat)jump();}
    else if(e.code==='KeyE'&&!e.repeat){e.preventDefault();useSightline();}
    else if(e.code==='Escape'){if(locked()||wantsLock){releaseLook();return;}if(fs())return;e.preventDefault();if(monOpen)returnFocus();else{allBtn.click();allBtn.focus();}}
  });
  listen(canvas,'keyup',e=>{const a=mapKeys[e.code];if(a){if(view==='walk')e.preventDefault();releaseMove(a,e.code);}});
  listen(canvas,'blur',()=>{down.clear();if(wantsLock||locked())releaseLook();});
  listen(win,'blur',()=>{down.clear();drag=null;releaseLook();});
  const pickAt=e=>{
    const rect=canvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
    const ranked=picks.map(p=>({k:p.key,d:Math.min(Math.hypot(x-p.x,(y-p.y)*.78),Math.hypot(x-p.mx,y-p.my))})).sort((a,b)=>a.d-b.d);
    return ranked[0]&&ranked[0].d<(view==='all'?13:view==='walk'?42:25)?ranked[0].k:'';
  };
  // The first canvas contact owns look until release; a movement-pad finger can be primary.
  function look(dx,dy){eye.yaw+=dx*.006;eye.pitch=clamp(eye.pitch-dy*.004,-.63,.53);schedule();}
  listen(doc,'mousemove',e=>{if(locked()&&view==='walk'&&!trip&&!monOpen)look(e.movementX,e.movementY);});
  listen(canvas,'pointerdown',e=>{if(locked()||trip||view!=='walk'||drag||e.button!==0)return;
    cancelClick=false;canvas.focus({preventScroll:true});canvas.setPointerCapture?.(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,total:0};});
  const endLook=e=>{if(drag?.id===e.pointerId){cancelClick=drag.total>5;drag=null;}};
  listen(canvas,'pointermove',e=>{
    if(locked())return;
    if(drag&&view==='walk'&&drag.id===e.pointerId){
      // Mouse pointerup waits for the last button, not the end of a primary drag.
      if(e.pointerType==='mouse'&&!(e.buttons&1)){endLook(e);return;}
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;drag.total+=Math.abs(dx)+Math.abs(dy);
      look(dx,dy);return;
    }
    if(e.pointerType!=='touch'){const k=pickAt(e);if(k!==hover){hover=k;schedule();}}
  });
  listen(canvas,'pointerup',endLook);listen(canvas,'lostpointercapture',endLook);
  listen(canvas,'pointercancel',e=>{if(drag?.id===e.pointerId){drag=null;cancelClick=false;}});
  listen(canvas,'pointerleave',()=>{if(hover){hover='';schedule();}});
  listen(canvas,'click',e=>{if(locked()){useSightline();return;}if(cancelClick){cancelClick=false;return;}const k=pickAt(e);if(k)inspect(k);});
  listen(doc,'visibilitychange',()=>{if(doc.visibilityState==='hidden'){down.clear();drag=null;releaseLook();setAmbientWake(null);}else{measure();schedule();}});
  const pref=()=>{if(media?.matches){ambientEnabled=false;setAmbientWake(null);figureCache.clear();}ui();if(trip&&media?.matches)arrive();else schedule();};media?.addEventListener?.('change',pref);
  const ro=win.ResizeObserver?new win.ResizeObserver(measure):null;ro?.observe(stage);if(!ro)listen(win,'resize',measure);
  const io=win.IntersectionObserver?new win.IntersectionObserver(entries=>{visible=entries.some(e=>e.isIntersecting);if(visible){measure();schedule();}else{down.clear();setAmbientWake(null);}}):null;io?.observe(stage);

  function draw(){
    frameId=null;if(disposed||!visible||!ctx||doc.visibilityState==='hidden')return;
    if(!width||!height){measure();if(!width||!height)return;}
    const at=now(),walk=view==='walk',all=view==='all',ext=view==='exterior',entry=view==='entry',overall=ext||entry,moving=walk&&(down.size||eye.jump>0||eye.vy!==0);
    if(!dirty&&at-lastDraw<(blender&&(moving&&cameraStepping||trip)?1000/65:1000/24)){schedule(false);return;}
    if(trip&&at-tripAt>=trip.duration){arrive();return;}
    const pose=trip?officeTripPose(trip,at-tripAt):null;
    if(!trip&&moving&&dock&&down.size){dock='';notice='';ui();}
    const dt=clamp((at-lastDraw)/1000,0,1/20);
    cameraStepping=!trip&&!!moving&&(dt===0||advance(eye,down,dt,floor));
    if(walk&&!trip){syncAim();plan.set(view,trip,floor,chosen,eye);}
    lastDraw=at;dirty=false;
    const camera=entry?walkCamera(width,height,{x:1.34,z:8.50,jump:.04,yaw:-.20,pitch:.07}):walk?walkCamera(width,height,pose??eye):ortho(width,height,rotation,all,floor,focus?seatFor.get(chosen):null,ext);
    const base=trip?Math.min(trip.from,trip.to):floor;
    const ids=(all||overall)?[1,2,3]:trip?Array.from({length:1+Math.abs(trip.to-trip.from)},(_,i)=>base+i):[floor],camKey=walk?['w',floor,pose?.progress,trip?.method,eye.x,eye.z,eye.yaw,eye.pitch,eye.jump,width,height].join('|'):[view,width,height,rotation,floor,focus?chosen:''].join('|');
    ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
    const motion=!state.paused&&!media?.matches&&!noMotion.has(state.mode),hand=(noMotion.has(state.mode)?null:state.hand);
    const handAge=at-handAt,transient=motion&&hand&&handAge>=0&&handAge<1800;let anim=false;
    picks=[];
    const offset=id=>ext||entry?(id-1)*physicalRise:all?(id-1)*levelStep:trip?(id-base)*physicalRise:0;
    function addPick(s,pos,status,y){
      const h=camera.project([pos.x,pos.y+y,pos.z]),m=camera.project([s.x-.22,1.61+y,s.z-.18]);
      if(!h&&!m)return;const a=h||m,b=m||h;
      if(a[0]>-40&&a[0]<width+40&&a[1]>-40&&a[1]<height+40)picks.push({key:s.key,x:a[0],y:a[1],mx:b[0],my:b[1],status});
    }
    const orbitVisible=!overall&&!trip&&ids.includes(2);
    const orbitPoint=orbitVisible&&walk?camera.project([researchOrbitAnchor.x,researchOrbitAnchor.y,researchOrbitAnchor.z]):null;
    const orbitMoves=orbitVisible&&view!=='all'&&!monOpen&&!state.paused&&!media?.matches&&(!walk||
      orbitPoint&&orbitPoint[0]>-width*.1&&orbitPoint[0]<width*1.1&&orbitPoint[1]>-height*.15&&orbitPoint[1]<height*1.15&&
      Math.hypot(eye.x-researchOrbitAnchor.x,eye.z-researchOrbitAnchor.z)<5);
    // 12 distinct poses/sec, 48 poses per revolution. Reuse the geometry on
    // camera-only redraws and keep other floors/loss of visibility idle.
    const roomOrbitTick=orbitMoves?Math.floor(at*12/1000)%48:0;
    let drawn=false;ambientNext=null;
    if(blender){
      const frames=ids.map(id=>({id,y:offset(id),data:figures(id,walk,at,motion,hand,transient,handAge)}));
      drawn=blender.draw(camera,frames.map(({id,y,data})=>({level:id,offset:y,dynamicFaces:orbitVisible&&id===2?includeOrbit(data.faces,roomOrbitTick):data.faces})),walk||overall,ext);
      if(drawn){
        rendererStatus('blender');loadPeople(blenderAbort.signal);
        for(const {y,data} of frames){
          anim=anim||data.anim;for(const {s,pos,status} of data.points)addPick(s,pos,status,y);
        }
      }else stopBlender();
    }
    if(!drawn){
      if(lastCache!==camKey){
        lastCache=camKey;staticCache=ids.map(id=>{
          const y=all?(id-1)*levelStep:trip?(id-base)*physicalRise:0,g=geometry[id-1];
          const fixed=g.fixed[all?'all':!walk?'floor':!trip?'walk':trip.method==='lift'&&(id===trip.from||id===trip.to)?'lift':'corridor'];
          return {id,y,shell:(walk?[g.interior,g.slab,g.tile,g.walls]:[g.slab,g.tile,g.walls]).map(m=>surfaces(m,camera,y,false)),props:surfaces(fixed,camera,y)};
        });
      }
      for(const level of staticCache){
        for(const lane of level.shell)for(const face of lane)paint(ctx,face);
        wallLabel(ctx,camera,level.id,level.y);
        const people=[];
        for(const [i,s] of seats.entries()){
          if(s.floor!==level.id)continue;
          const status=state.agents.get(s.key)?.status??'idle',elapsed=Math.max(0,at-(starts.get(s.key)??at));
          if(motion&&(status==='working'||status==='talking'||(status==='walking'&&elapsed<1300)))anim=true;
          const travel=transient&&hand.from===s.key&&!['stopped','stale','working'].includes(status)?Math.sin(Math.PI*handAge/1800)*.90:0;
          if(transient&&hand.from===s.key&&!['stopped','stale','working'].includes(status))anim=true;
          const pos=clawd(people,s,i,status,elapsed,motion,travel);
          addPick(s,pos,status,level.y);
        }
        wallScreen(people);
        if(level.id===1)clawdFigure(people,-.27,.98,{yaw:Math.PI,lift:.74});
        roamingClawds(people,level.id,at,motion&&walk);if(motion&&walk)anim=true;
        mergePaint(ctx,level.props,surfaces(orbitVisible&&level.id===2?includeOrbit(people,roomOrbitTick):people,camera,level.y));
      }
    }
    if(trip?.method==='lift'&&pose)paintCab(ctx,camera,pose,trip);
    if(trip||overall)picks=[];
    const sel=hover||chosen;
    if(hand){
      const a=picks.find(s=>s.key===hand.from),b=picks.find(s=>s.key===hand.to);
      if(a&&b){if(transient)anim=true;const cx=(a.x+b.x)/2,cy=Math.min(a.y,b.y)-18;
        ctx.save();ctx.strokeStyle='#f4cf87';ctx.lineWidth=1.6;ctx.setLineDash([3,5]);ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.quadraticCurveTo(cx,cy,b.x,b.y);ctx.stroke();ctx.restore();
        const t=transient?clamp(handAge/1800,0,1):1,p=1-t;
        ctx.fillStyle='#ffe8ac';ctx.beginPath();ctx.arc(p*p*a.x+2*t*p*cx+t*t*b.x,p*p*a.y+2*t*p*cy+t*t*b.y,2.9,0,TAU);ctx.fill();
      }
    }
    for(const p of picks){
      if(!['working','walking','talking'].includes(p.status)&&p.key!==sel)continue;
      const selected=p.key===sel;ctx.beginPath();ctx.arc(p.x,p.y-2,selected?3.5:2.1,0,TAU);ctx.fillStyle=selected?'#ffe4a2':p.status==='talking'?'#edbe7e':'#9ee5c2';ctx.fill();
    }
    const pick=picks.find(p=>p.key===sel);
    if(pick&&(!walk||hover)&&(!all||width>=560||hover)){
      badge.textContent=label(sel)+(width>550?' · '+status(sel):'');
      badge.hidden=false;const half=Math.min(width/2,Math.max(38,badge.offsetWidth/2+2));
      badge.style.left=clamp(pick.x,half,width-half)+'px';badge.style.top=clamp(pick.y-10,45,height-2)+'px';
    }else badge.hidden=true;
    setAmbientWake(ambientEnabled?ambientNext:null);if(anim||cameraStepping||trip||orbitMoves)schedule(false);
  }
  function update(input={}){
    if(disposed)return;const next=safeState(input),key=JSON.stringify([next.mode,next.paused,next.selected,next.hand?.id,[...next.agents],next.signals]);
    if(key===stateKey){measure();return;}stateKey=key;
    const at=now();for(const [k,v] of next.agents){if(prior.get(k)!==v.status)starts.set(k,at);}
    prior=new Map([...next.agents].map(([k,v])=>[k,v.status]));
    if(next.hand?.id!==lastHand){handAt=at;lastHand=next.hand?.id;}
    const changed=next.selected&&next.selected!==chosen;
    state=next;if(next.selected){chosen=next.selected;remembered.set(seatFor.get(chosen).floor,chosen);}
    if(changed&&view==='floor'){floor=seatFor.get(chosen).floor;lastCache='';}
    if(changed&&view==='walk'&&seatFor.get(chosen).floor!==floor)setFloor(seatFor.get(chosen).floor,true,chosen);
    for(const [k,op] of options)op.textContent=label(k)+' · '+status(k);
    ui();measure();schedule();
  }
  function dispose(){
    if(disposed)return;disposed=true;releaseLook();if(fs())doc.exitFullscreen().catch(()=>{});officeMesh=null;people=null;setAmbientWake(null);blenderAbort?.abort();blender?.dispose();figureCache.clear();cancelTrip();if(frameId!==null)win.cancelAnimationFrame(frameId);
    for(const off of listeners.splice(0))off();media?.removeEventListener?.('change',pref);io?.disconnect();ro?.disconnect();picks=[];staticCache=[];root.remove();
  }
  function focusRole(key){
    if(disposed||!seatFor.has(key))return;
    chosen=key;
    if(ctx){setFloor(seatFor.get(key).floor,false);focus=true;lastCache='';}
    ui();measure();schedule();selector.focus();
  }
  function returnToBuilding(){
    if(disposed||!ctx||trip)return false;
    canvas.focus({preventScroll:true});measure();schedule();return doc.activeElement===canvas;
  }
  function revealDemo(){
    // The facade hides the actors. Present the occupied cutaway on a demo
    // request, even when a pending asset load would otherwise open outdoors.
    // Leave an already selected floor or first-person route alone.
    if(disposed||!ctx||!['all','exterior','entry'].includes(view))return;
    allBtn.click();
  }
  update({});startBlender();return {update,dispose,focusRole,returnToBuilding,revealDemo};
}
