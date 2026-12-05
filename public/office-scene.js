// Retained, dependency-free 3-D diorama. Geometry has world-space X/Y/Z coordinates;
// a movable orthographic camera projects and depth-orders its visible polygon faces.
import {krxReviewRoles} from './krx-review-roles.js';

const roles=Object.values(krxReviewRoles).filter(r=>r.model!=='local');
const labels=new Map(roles.map(r=>[r.name,r.label]));
labels.set('session','Claude Code 세션');
labels.set('scheduled-normal','일반 예약 관찰');labels.set('scheduled-urgent','긴급 예약 관찰');
const desk=(key,x,z,ink,section)=>({key,x,z,ink,section});
const seats=[
  desk('debate-triage',-6.7,-3.7,'#83bca6','연구'),
  desk('krx-debate-pro',-3.45,-3.7,'#7da9cb','연구'),
  desk('krx-debate-con',-.2,-3.7,'#a696c7','연구'),
  desk('krx-urgent-risk',5.75,-3.7,'#d18371','긴급'),
  desk('evidence-juror',-6.75,.03,'#d1b972','배심'),
  desk('risk-juror',-3.6,.03,'#db976b','배심'),
  desk('countercase-juror',-.45,.03,'#be92ad','배심'),
  desk('krx-review-coordinator',3.1,.07,'#86b9ac','총괄'),
  desk('final-judge',6.45,.07,'#bfacda','판정'),
  desk('session',-6.55,3.85,'#e1bc80','세션'),
  desk('closing-reporter',.05,3.85,'#a9b6cb','보고'),
  desk('scheduled-normal',4.44,3.94,'#9cc4b8','예약'),
  desk('scheduled-urgent',6.46,3.94,'#d99e7f','예약'),
];
const seatFor=new Map(seats.map(s=>[s.key,s]));
const actions=new Set(['idle','working','walking','talking','stopped','stale']);
const actionCopy={idle:'활동 신호 없음',working:'컴퓨터 작업',walking:'이동 연출',talking:'소통 연출',stopped:'종료',stale:'신호 지연'};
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
  const intensity=.68+.32*Math.max(0,normal[0]*.41+normal[1]*.87+normal[2]*.27);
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
  box(out,x,upper+.25,z,1.06,.64,.094,'#414e48');
  box(out,x,upper+.29,z+.054,.95,.53,.016,active?'#496e60':'#2f4742');
  for(let i=0;i<3;i++){
    const widths=[.63,.42,.49];box(out,x-.43+widths[i]/2,upper+.64-i*.084,z+.069,widths[i],.025,.009,active?(i===0?'#e4c17d':'#97cbbb'):(i===0?'#6e9184':'#557669'));
  }
}
function workstation(out,s,i){
  const {x,z}=s;const w=i===3?2.55:2.67;
  for(const dx of [-w/2+.19,w/2-.19]){
    box(out,x+dx,.03,z,.115,.91,.7,palette.steel);
    box(out,x+dx,.035,z,.33,.075,.94,'#76837a');
  }
  box(out,x,.92,z,w,.14,1.16,i===3?'#c99780':palette.wood);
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
function room(){
  const base=[],paper=[],wall=[],props=[];
  box(base,0,-.49,0,18.6,.34,12.6,'#526257');box(base,0,-.15,0,18.4,.15,12.4,'#d6cbb3');
  for(let i=0;i<13;i++){const z=-6.1+(i+.5)*12.2/13;box(paper,0,.001,z,18.16,.006,12.2/13-.029,i%2?'#cbc9b3':'#d0cbb8');}
  for(const x of [-7.8,-4.4,-1,2.4,5.8])box(paper,x,.012,0,.022,.002,12.05,'#b7b9a2');
  box(paper,-3.57,.018,.16,9.1,.008,2.55,'#aeb6a4');
  box(paper,4.9,.018,.2,6.02,.008,2.47,'#b2bbac');
  box(paper,4.55,.018,4.3,6.2,.009,2.75,'#a8b4a4');
  for(let i=0;i<5;i++)box(paper,6.9+i*.16,.032,4.26,.036,.001,2.42,'#c5c9b3');
  for(const s of seats){disk(paper,s.x,s.z+.12,1.52,.87,'#a7ad9b',.041);disk(paper,s.x,s.z+.86,.45,.32,'#99a18e',.046);}
  // Cutaway shell: two pale walls frame the trading floor; the camera stays inside their visible quadrant.
  box(wall,0,0,-6.04,18.13,2.74,.15,'#d7d3be');
  box(wall,-9.04,0,-.05,.16,2.13,12.15,'#cccebd');
  box(wall,0,2.71,-6.04,18.22,.13,.25,'#9ba693');box(wall,-9.04,2.1,-.05,.25,.13,12.20,'#9ba693');
  box(wall,0,.12,-5.93,18.05,.18,.12,'#a9b29f');
  // Tall frosted glazing, softly staggered skyline cutouts, thin mullions and a timber sill.
  for(let i=0;i<5;i++){
    const x=-7.29+i*2.09;box(wall,x,.74,-5.91,2.0,1.61,.052,i%2?'#9dbab5':'#afc9c0');
    for(let j=0;j<5;j++){const h=.19+.095*((j*3+i*5)%7);box(wall,x-.74+j*.35,.77,-5.875,.30,h,.018,'#8ba9a0');}
    box(wall,x,1.03,-5.85,1.99,.046,.048,'#cbd0b8');
    box(wall,x-.98,.69,-5.82,.082,1.71,.1,'#677e71');
  }
  box(wall,-3.13,.64,-5.80,10.72,.12,.31,'#c1a782');box(wall,-3.13,2.38,-5.85,10.66,.07,.13,'#76877a');
  box(wall,5.39,1.07,-5.86,5.37,1.1,.16,'#486158');
  box(wall,-8.92,.12,.0,.08,.12,11.95,'#a5af9a');
  // Archive shelving and the three briefing boards are static furnishings, not generated market data.
  for(let i=0;i<3;i++){
    const z=1.2+i*1.45;box(wall,-8.91,.90,z,.07,1.07,1.15,['#849d8d','#c1ad81','#8ba7a9'][i]);
    for(let k=0;k<3;k++)box(wall,-8.86,1.68-.19*k,z-.07,.035,.048,.76-.12*k,'#e0dcc5');
  }
  for(const [x,z,size] of [[-8.24,-5.12,1.13],[1.82,-5.0,.97],[8.42,-4.73,1.17],[8.22,5.13,.83]])plant(props,x,z,size);
  // Filing cabinet in the reserve bay beside the emergency station.
  for(let i=0;i<2;i++){
    const x=3.07+i*.53;box(props,x,.03,-4.51,.51,1.27,.72,'#859e90');
    for(let k=0;k<3;k++){box(props,x,.12+k*.36,-4.14,.44,.29,.04,'#9aa995');box(props,x,.30+k*.36,-4.11,.14,.03,.035,'#566961');}
  }
  for(const [i,s] of seats.entries())if(s.section!=='예약')workstation(props,s,i);
  // Local validation is a machine, never an invented Claude worker.
  for(let i=0;i<2;i++){
    const x=-3.92+i*.80;box(props,x,.04,3.70,.72,1.14,.85,'#677b73');
    for(let j=0;j<5;j++){box(props,x,.17+j*.17,4.13,.57,.095,.036,'#44574f');box(props,x+.18,.195+j*.17,4.155,.055,.028,.02,'#94bba6');}
  }
  // Informal communications nook: bent modular sofa, coffee table and a reading lamp.
  box(props,5.45,.28,4.83,3.07,.42,.78,'#b68b67');box(props,5.45,.68,5.2,3.15,.53,.2,'#b79471');
  for(const x of [3.91,6.99])box(props,x,.54,4.83,.20,.48,.89,'#b99774');
  for(const x of [4.44,5.45,6.46])box(props,x,.69,4.78,.91,.13,.65,'#d1b38e');
  for(const x of [4.44,6.46]){
    taper(props,x,.025,3.89,.43,.22,.90,'#738273',10);box(props,x,.925,3.93,1.69,.135,1.02,'#c7a97e');
    monitor(props,x-.22,3.70,1.06);box(props,x-.17,1.071,4.22,.70,.028,.22,'#76857a');
  }
  taper(props,7.4,.02,3.88,.28,.25,.08,'#626e61',10);
  beam(props,P(7.4,.09,3.88),P(7.4,1.93,3.88),.033,'#927c5f');taper(props,7.4,1.56,3.88,.45,.22,.49,'#dfcfa7',10);
  return {base,paper,wall,props};
}
function avatar(out,s,index,status,elapsed,animate,handwalk=0){
  // Render status, not a simulated performance metric or synthetic transcript.
  const working=status==='working',talking=status==='talking',walking=status==='walking';
  const actionTime=animate?Math.max(0,elapsed):0;
  const travel=walking?(animate?1-clamp(elapsed/1250,0,1):0):handwalk;
  const stepping=animate&&((walking&&travel>.001)||handwalk>.005);
  const gait=stepping?Math.sin(actionTime*.015)*.09:0;
  const x=s.x+travel*.54,z=s.z+.85+travel*.74;
  const up=travel>.03||talking, y=.15*(talking?1:travel)+Math.abs(gait)*.25;
  const skin=['#ce9e7b','#ae8567','#d4a789','#b88970','#d9b08e','#b98062'][index%6];
  const hair=['#51493e','#5f5444','#67523e','#554a46','#735a45','#474840'][index%6];
  const top=(working||talking||walking||handwalk>0)?s.ink:status==='stale'?'#89958d':status==='stopped'?'#849086':'#9ea99a';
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
  taper(out,x,1.40+y,z+tilt,.17,.26,.14,skin,8,.94);
  taper(out,x,1.53+y,z+tilt,.26,.26,.24,skin,8,.94);
  taper(out,x,1.76+y,z+tilt,.26,.19,.11,skin,8,.94);
  taper(out,x,1.74+y,z+tilt,.277,.236,.15,hair,8,.97);
  taper(out,x,1.88+y,z+tilt,.235,.14,.055,hair,8,.97);
  box(out,x-.10,1.59+y,z+.115+tilt,.25,.2,.14,hair);
  box(out,x+.21,1.62+y,z-.085+tilt,.065,.042,.048,'#645448');
  box(out,x+.195,1.56+y,z-.145+tilt,.115,.067,.068,skin);
  if(index%4===0)box(out,x+.236,1.655+y,z-.03+tilt,.041,.038,.26,'#4c5650');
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
      elbow=P(x+sign*.31,.99+y,z-.04+sign*gait);end=P(x+sign*.29,.80+y,z-.13+sign*gait*1.7);
    }
    beam(out,start,elbow,.095,top);beam(out,elbow,end,.067,skin);
  }
  if(working) {
    box(out,s.x-.22,1.365,s.z-.176,.91,.49,.012,'#558b78');
    for(let row=0;row<3;row++)box(out,s.x-.37,1.74-row*.082,s.z-.16,.43-row*.075,.026,.008,row===0?'#efd293':'#addac0');
    const cursorShift=animate ? .11*Math.sin(actionTime*.009) : 0;
    box(out,s.x-.19+cursorShift,1.57,s.z-.15,.05,.055,.013,'#ecdda2');
  }
  return {x,y:y+1.95,z};
}
const roomModel=room();
const views=[
  {angle:.61,pitch:.54,name:'남동쪽'},
  {angle:.33,pitch:.67,name:'남쪽 위'},
  {angle:.92,pitch:.60,name:'동쪽 위'},
];
function makeCamera(w,h,index,focus){
  const {angle,pitch}=views[index];
  const a=Math.sin(angle),b=Math.cos(angle),c=Math.cos(pitch),d=Math.sin(pitch);
  const local=([x,y,z])=>[x*b-z*a,(x*a+z*b)*d-y*c];
  const corners=[];
  for(const x of [-9.38,9.38])for(const z of [-6.40,6.40]){
    corners.push(local([x,-.52,z]));
    if(z<0||x<0)corners.push(local([x,2.91,z]));
  }
  const xs=corners.map(v=>v[0]),ys=corners.map(v=>v[1]);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const padx=Math.max(7,Math.min(22,w*.027)),pt=h<340?31:39,pb=h<340?11:17;
  const magnify=focus?(w<530?2.35:1.75):1;
  const scale=Math.min((w-2*padx)/(maxX-minX),(h-pt-pb)/(maxY-minY))*magnify;
  const center=focus?local([focus.x,1.03,focus.z+.47]):[(minX+maxX)/2,(minY+maxY)/2];
  const ox=w/2-scale*center[0],oy=(h+pt-pb)/2-scale*center[1];
  const point=p=>{const [x,y]=local(p);return [ox+x*scale,oy+y*scale];};
  const normal=[a*c,d,b*c];
  const depth=p=>p[0]*normal[0]+p[1]*normal[1]+p[2]*normal[2];
  return {point,depth,scale,normal};
}
function projected(mesh,camera){
  const faces=[];
  for(const f of mesh){
    const [x,y,z]=f.normal,n=camera.normal;
    if(x*n[0]+y*n[1]+z*n[2]<.001)continue;
    faces.push({pts:f.vertices.map(camera.point),color:f.color,depth:camera.depth(f.center)});
  }
  return faces;
}
function drawFace(ctx,f){
  const t=f.pts;ctx.beginPath();ctx.moveTo(t[0][0],t[0][1]);
  for(let i=1;i<t.length;i++)ctx.lineTo(t[i][0],t[i][1]);
  ctx.closePath();ctx.fillStyle=f.color;ctx.fill();
}
function poly(ctx,points,color){
  if(!points.length)return;ctx.beginPath();ctx.moveTo(...points[0]);for(const p of points.slice(1))ctx.lineTo(...p);
  ctx.closePath();ctx.fillStyle=color;ctx.fill();
}
function planeText(ctx,camera,text,x,y,z,size,color){
  // Lettering is attached to the back wall, including during camera rotations.
  const p=camera.point([x,y,z]),t=camera.point([x+1,y,z]),u=camera.point([x,y-1,z]);
  ctx.save();ctx.transform((t[0]-p[0])/64,(t[1]-p[1])/64,(u[0]-p[0])/64,(u[1]-p[1])/64,p[0],p[1]);
  ctx.fillStyle=color;ctx.font='700 '+(64*size)+'px system-ui,sans-serif';ctx.fillText(text,0,0);ctx.restore();
}
function sign(ctx,x,y,n,color){
  ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,3,0,TAU);ctx.fill();
  if(n){ctx.strokeStyle=color;ctx.lineWidth=1;ctx.beginPath();ctx.arc(x,y,5.4,0,TAU);ctx.stroke();}
}
function prepStatic(camera){
  return {
    layers:[roomModel.base,roomModel.paper,roomModel.wall].map(layer=>projected(layer,camera)),
    props:projected(roomModel.props,camera).sort((a,b)=>a.depth-b.depth),
  };
}
const noAnimateModes=new Set(['offline','disconnected','unavailable','empty','idle','stale','stopped','error','waiting','none']);
function normalized(input={}){
  const agents=new Map();
  if(Array.isArray(input?.agents))for(const a of input.agents){
    if(!a||!seatFor.has(a.role))continue;
    agents.set(a.role,{role:a.role,label:typeof a.label==='string'&&a.label.trim()?a.label.slice(0,60):labels.get(a.role),status:actions.has(a.status)?a.status:'idle',recorded:typeof a.at==='string'});
  }
  const hand=input?.lastHandoff;
  return {agents,mode:typeof input?.mode==='string'?input.mode:'offline',paused:input?.paused===true||input?.mode==='replay',selected:seatFor.has(input?.selected)?input.selected:null,
    hand:hand&&hand.from!==hand.to&&seatFor.has(hand.from)&&seatFor.has(hand.to)?{from:hand.from,to:hand.to,id:[hand.from,hand.to,hand.id??hand.seq??hand.at??hand.timestamp??''].join(':')}:null};
}
const dom=(doc,tag,cls,text)=>{const node=doc.createElement(tag);if(cls)node.className=cls;if(text)node.textContent=text;return node;};

/** Mount one office view. The host owns the element; this function owns only its appended child.
 * @param {HTMLElement} host @param {{onSelect?:(role:string)=>void}} options
 * update({agents:[{role,label,status}],selected,mode,lastHandoff:{from,to,id?|seq?|at?}})
 * The initial scene is a seat plan, never an inferred/live execution.
 */
export function mountOfficeScene(host,{onSelect}={}){
  if(!host||typeof host.append!=='function')throw new TypeError('office scene host required');
  const doc=host.ownerDocument,win=doc.defaultView,root=dom(doc,'section','md-atelier'),stage=dom(doc,'div','md-atelier-stage'),
    canvas=dom(doc,'canvas'),ident=dom(doc,'div','md-atelier-ident','MARKET DESK  /  FLOOR 01'),
    compass=dom(doc,'div','md-atelier-compass'),tag=dom(doc,'span','md-atelier-tag'),
    fallback=dom(doc,'p','md-atelier-fallback','이 기기에서는 아래 목록으로 역할을 확인할 수 있습니다.'),
    bar=dom(doc,'div','md-atelier-bar'),tools=dom(doc,'div','md-atelier-tools'),
    note=dom(doc,'p','md-atelier-note','좌석은 역할 배치입니다. 이동·작업·대화는 활동 신호에 맞춘 연출입니다.'),
    selector=dom(doc,'select'),view=dom(doc,'button',null,'시점 전환'),zoom=dom(doc,'button',null,'자리 확대');
  root.setAttribute('aria-label','마켓 데스크 3D 사무실');
  canvas.setAttribute('role','img');canvas.setAttribute('aria-label','연구석, 배심석, 판정석과 회의 공간. 아래 역할 목록으로도 선택할 수 있습니다.');
  tag.hidden=true;view.type='button';zoom.type='button';zoom.setAttribute('aria-pressed','false');selector.setAttribute('aria-label','사무실 역할 선택');
  const empty=dom(doc,'option',null,'역할 선택');empty.value='';selector.append(empty);
  const options=new Map();
  for(const s of seats){const op=dom(doc,'option',null,labels.get(s.key));op.value=s.key;selector.append(op);options.set(s.key,op);}
  tools.append(selector,zoom,view);bar.append(note,tools);stage.append(canvas,ident,compass,tag,fallback);root.append(stage,bar);host.append(root);
  let ctx=null;try{ctx=canvas.getContext('2d');}catch{/* Accessible list remains available. */}
  fallback.hidden=!!ctx;view.disabled=zoom.disabled=!ctx;
  const media=win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const now=()=>win.performance?.now?.()??Date.now();
  let state=normalized(),viewIndex=0,disposed=false,raf=null,camera=null,cached=null,sw=0,sh=0,dpr=1,
    near=true,hover='',chosen='',zoomed=false,previousCameraKey='',lastVisualKey='',dirtyFrame=true,lastDraw=-Infinity,handoffAt=-Infinity,lastHand='',positions=[],prior=new Map(),starts=new Map();
  function schedule(dirty=true){
    if(dirty)dirtyFrame=true;
    if(disposed||!ctx||!near||doc.visibilityState==='hidden'||raf!==null)return;
    raf=win.requestAnimationFrame(frame);
  }
  function resize(){
    const rect=stage.getBoundingClientRect();const w=Math.round(rect.width),h=Math.round(rect.height);
    if(!w||!h)return;
    const ratio=Math.max(1,Math.min(win.devicePixelRatio||1,2));
    const focusKey=zoomed?(chosen||'session'):'';
    if(w===sw&&h===sh&&ratio===dpr&&camera&&previousCameraKey===focusKey)return;
    if(w!==sw||h!==sh||dpr!==ratio){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
    sw=w;sh=h;dpr=ratio;previousCameraKey=focusKey;camera=makeCamera(w,h,viewIndex,seatFor.get(focusKey));cached=prepStatic(camera);schedule();
  }
  function labelFor(k){return state.agents.get(k)?.label??labels.get(k);}
  function statusFor(k){const s=state.agents.get(k);return s?.status==='idle'&&s?.recorded?'대기 신호':actionCopy[s?.status??'idle'];}
  function pick(k){
    chosen=seatFor.has(k)?k:'';selector.value=chosen;
    if(chosen&&typeof onSelect==='function')onSelect(chosen);resize();schedule();
  }
  function selectedAt(ev){
    const r=canvas.getBoundingClientRect(),x=ev.clientX-r.left,y=ev.clientY-r.top;
    let best='',distance=Infinity;
    for(const it of positions){const dx=(x-it.x),dy=(y-it.y)*.8,ds=Math.hypot(dx,dy);
      if(ds<=Math.max(12,Math.min(25,camera?.scale*.64||12))&&ds<distance){best=it.key;distance=ds;}}
    return best;
  }
  const click=ev=>{const key=selectedAt(ev);if(key)pick(key);};
  const move=ev=>{const key=selectedAt(ev);if(hover!==key){hover=key;canvas.style.cursor=key?'pointer':'default';schedule();}};
  const leave=()=>{if(hover){hover='';schedule();}};
  const change=()=>pick(selector.value);
  const toggleZoom=()=>{zoomed=!zoomed;zoom.setAttribute('aria-pressed',String(zoomed));zoom.textContent=zoomed?'전체 보기':'자리 확대';hover='';resize();};
  const orbit=()=>{viewIndex=(viewIndex+1)%views.length;camera=null;resize();};
  const seen=()=>{if(doc.visibilityState!=='hidden'){resize();schedule();}};
  const preference=()=>schedule();
  canvas.addEventListener('click',click);canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerleave',leave);
  selector.addEventListener('change',change);view.addEventListener('click',orbit);zoom.addEventListener('click',toggleZoom);
  doc.addEventListener('visibilitychange',seen);media?.addEventListener?.('change',preference);
  const ro=win.ResizeObserver?new win.ResizeObserver(resize):null;ro?.observe(stage);
  if(!ro)win.addEventListener('resize',resize);
  const io=win.IntersectionObserver?new win.IntersectionObserver(entries=>{near=entries.some(e=>e.isIntersecting);if(near){resize();schedule();}}):null;
  io?.observe(stage);
  function frame(){
    raf=null;if(disposed||!ctx||!camera||!near||doc.visibilityState==='hidden')return;
    const at=now();
    // Redraw visual events immediately, but cap decorative poses to 24 fps. Idle rooms stay still.
    if(!dirtyFrame&&at-lastDraw<1000/24){schedule(false);return;}
    dirtyFrame=false;lastDraw=at;
    const motion=!media?.matches&&!state.paused&&!noAnimateModes.has(state.mode),key=hover||chosen;
    const hand=(!noAnimateModes.has(state.mode))?state.hand:null,handAge=at-handoffAt;
    const transient=!!hand&&motion&&handAge>=0&&handAge<1800;
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,sw,sh);
    // Soft offset base shadow, followed by cutaway walls and the world-space painted signs.
    const foot=[[-9.1,-.49,-6.04],[9.25,-.49,-6.04],[9.25,-.49,6.28],[-9.1,-.49,6.28]].map(camera.point);
    ctx.save();ctx.shadowColor='#07100f90';ctx.shadowBlur=Math.min(24,camera.scale*.68);ctx.shadowOffsetY=7;poly(ctx,foot,'#202b25');ctx.restore();
    for(const layer of cached.layers)for(const f of layer)drawFace(ctx,f);
    planeText(ctx,camera,'MARKET DESK',3.14,1.74,-5.745,.44,'#f2e8ca');
    planeText(ctx,camera,'RESEARCH  /  01',3.18,1.37,-5.743,.17,'#becbb5');
    const dynamic=[],picks=[];let keepAnimating=transient;
    for(const [idx,s] of seats.entries()){
      const record=state.agents.get(s.key),status=record?.status??'idle';
      const elapsed=Math.max(0,at-(starts.get(s.key)??at));
      if(motion&&(status==='working'||status==='talking'||(status==='walking'&&elapsed<1260)))keepAnimating=true;
      const handwalk=transient&&hand.from===s.key&&!['working','stopped','stale'].includes(status)?Math.sin(Math.PI*handAge/1800)*.7:0;
      const p=avatar(dynamic,s,idx,status,elapsed,motion,handwalk);
      const [x,y]=camera.point([p.x,p.y-.37,p.z]),head=camera.point([p.x,p.y+.08,p.z]);picks.push({key:s.key,x,y,head,status});
    }
    const people=projected(dynamic,camera).sort((a,b)=>a.depth-b.depth);
    // Merge pre-sorted stationary meshes and moving agents to keep occlusion and picking coherent.
    let i=0,j=0;while(i<cached.props.length||j<people.length){
      if(j===people.length||(i<cached.props.length&&cached.props[i].depth<=people[j].depth))drawFace(ctx,cached.props[i++]);
      else drawFace(ctx,people[j++]);
    }
    positions=picks;
    if(hand){
      const p=picks.find(x=>x.key===hand.from),q=picks.find(x=>x.key===hand.to);
      if(p&&q){
        const a=p.head,b=q.head,cy=Math.min(a[1],b[1])-Math.min(35,camera.scale*.9),cx=(a[0]+b[0])/2;
        ctx.save();ctx.lineWidth=1.4;ctx.setLineDash([3,4]);ctx.strokeStyle='#edd398';ctx.beginPath();ctx.moveTo(...a);
        ctx.quadraticCurveTo(cx,cy,...b);ctx.stroke();ctx.setLineDash([]);
        const t=transient?clamp(handAge/1800,0,1):1,t1=1-t;
        sign(ctx,t1*t1*a[0]+2*t1*t*cx+t*t*b[0],t1*t1*a[1]+2*t1*t*cy+t*t*b[1],false,'#ffdfa0');ctx.restore();
      }
    }
    for(const p of picks){
      if(p.key===key){
        ctx.save();ctx.strokeStyle='#ffe3a4';ctx.lineWidth=1.7;ctx.beginPath();ctx.ellipse(p.x,p.y,camera.scale*.43,camera.scale*.48,0,0,TAU);ctx.stroke();ctx.restore();
      }else if(p.status==='working'||p.status==='talking'||p.status==='walking'){
        const lit=p.status==='working'?'#bcf1d7':p.status==='talking'?'#eed49c':'#b8dfee';sign(ctx,p.head[0],p.head[1]-2,false,lit);
      }
    }
    const focused=picks.find(p=>p.key===key);
    if(focused){
      const title=labelFor(key)+(sw<420&&!zoomed?'':' · '+statusFor(key));
      if(tag.textContent!==title)tag.textContent=title;
      tag.hidden=false;const half=Math.max(38,tag.offsetWidth/2+3);
      tag.style.left=clamp(focused.head[0],half,Math.max(half,sw-half))+'px';tag.style.top=Math.max(43,focused.head[1]-7)+'px';
    }else tag.hidden=true;
    const facing='AXO / '+String(viewIndex+1).padStart(2,'0')+(zoomed?' · DETAIL':'');if(compass.textContent!==facing)compass.textContent=facing;
    view.setAttribute('aria-label','시점 전환 · 현재 '+views[viewIndex].name);
    if(keepAnimating&&motion)schedule(false);
  }
  function update(input){
    if(disposed)return;
    const next=normalized(input),at=now();
    const key=JSON.stringify([next.mode,next.paused,next.selected,next.hand?.id,...Array.from(next.agents.values(),a=>[a.role,a.status,a.recorded,a.label])]);
    if(key===lastVisualKey){resize();return;}
    lastVisualKey=key;
    for(const [k,value] of next.agents){if(prior.get(k)!==value.status)starts.set(k,at);}
    prior=new Map(Array.from(next.agents,([k,v])=>[k,v.status]));
    if(next.hand?.id&&next.hand.id!==lastHand){handoffAt=at;lastHand=next.hand.id;}
    if(!next.hand){lastHand='';handoffAt=-Infinity;}
    state=next;if(Object.hasOwn(input??{},'selected'))chosen=next.selected??'';
    for(const [k,op] of options){const title=labelFor(k)+' · '+statusFor(k);if(op.textContent!==title)op.textContent=title;}
    selector.value=chosen;resize();schedule();
  }
  function dispose(){
    if(disposed)return;disposed=true;
    if(raf!==null)win.cancelAnimationFrame(raf);
    ro?.disconnect();io?.disconnect();if(!ro)win.removeEventListener('resize',resize);
    canvas.removeEventListener('click',click);canvas.removeEventListener('pointermove',move);canvas.removeEventListener('pointerleave',leave);
    doc.removeEventListener('visibilitychange',seen);media?.removeEventListener?.('change',preference);
    selector.removeEventListener('change',change);view.removeEventListener('click',orbit);zoom.removeEventListener('click',toggleZoom);
    positions=[];cached=null;root.remove();
  }
  update({});return {update,dispose};
}
