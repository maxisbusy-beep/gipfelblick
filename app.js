'use strict';
const $=id=>document.getElementById(id),D=Math.PI/180,W180=a=>((a+180)%360+360)%360-180,W360=a=>(a%360+360)%360;
const HOME={lat:48.4514,lon:13.1936,name:'Bad Griesbach'};
const BOX=[43.4,5,50.6,17];
const LS={get(k){try{return JSON.parse(localStorage.getItem('gipfel:'+k))}catch(e){return null}},set(k,v){try{localStorage.setItem('gipfel:'+k,JSON.stringify(v))}catch(e){}}};
const S=Object.assign({lat:HOME.lat,lon:HOME.lon,src:'home',above:2,fov:68,pitch:0,skyline:false},LS.get('settings')||{});
const save=()=>LS.set('settings',{lat:S.lat,lon:S.lon,src:S.src,above:S.above,fov:S.fov,pitch:S.pitch,skyline:S.skyline});
let zoom=1,lining=false,running=false,sel=null;

/* ---------- peaks and terrain ---------- */
let P=null,near=[],scene=null,job=0,W=null,computedAt=null;
const Q=new URLSearchParams(location.search);
async function loadPeaks(){
  if(P)return;
  const r=await fetch('peaks.json');if(!r.ok)throw new Error('peaks');
  const j=await r.json();
  P=j.p.map(a=>({name:a[0],lat:a[1],lon:a[2],e:a[3],cc:a[4],range:a[5]<0?'':j.r[a[5]],guess:a[6],s:a[7],de:a[8],en:a[9]}));
}
function bearing(p){
  const a=S.lat*D,b=p.lat*D,dl=(p.lon-S.lon)*D,h=Math.sin((b-a)/2)**2+Math.cos(a)*Math.cos(b)*Math.sin(dl/2)**2;
  return [12742000*Math.asin(Math.sqrt(h)),W360(Math.atan2(Math.sin(dl)*Math.cos(b),Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(dl))/D)];
}
async function compute(){
  const id=++job;scene=null;select(null);
  if(S.lat<BOX[0]||S.lat>BOX[2]||S.lon<BOX[1]||S.lon>BOX[3]){note('Gipfelblick covers the Alps and Bavaria. This spot is outside that area. Change it in Settings.');return}
  note('Getting terrain…');
  try{await loadPeaks()}catch(e){note('Couldn’t load the peak list. Check your connection, then reopen the app.');return}
  if(id!==job)return;
  near=[];P.forEach((p,i)=>{const [d,a]=bearing(p);if(d<230000)near.push({...p,i,d,a})});
  computedAt={lat:S.lat,lon:S.lon};
  if(!W){W=new Worker('worker.js');W.onmessage=onWork;W.onerror=()=>note('This browser can’t process the terrain. Try the latest Chrome.')}
  W.postMessage({id,lat:S.lat,lon:S.lon,above:S.above,peaks:near.map(p=>({i:p.i,d:p.d,a:p.a,e:p.e}))});
}
function onWork(ev){
  const m=ev.data;if(m.id!==job)return;
  if(m.type==='progress')note('Getting terrain… '+Math.round(m.done/m.total*100)+'%');
  else if(m.type==='scan')note('Working out what you can see… '+Math.round(m.part*100)+'%');
  else if(m.type==='error')note('Couldn’t download the terrain. Check your connection, then tap Settings and pick your location again.');
  else{
    const by=new Map(near.map(p=>[p.i,p])),vis=m.vis.map(([i,alt])=>{const p=by.get(i);p.alt=alt;const a=Math.round(p.a/360*m.n)%m.n;let t=-90;for(let j=0;j<m.m;j++)if(m.crest[a*m.m+j]>t)t=m.crest[a*m.m+j];p.v=p.s-p.d/200000-Math.min(1.3,Math.max(0,t-alt)*3);return p}).sort((a,b)=>b.v-a.v);
    scene={...m,vis,link:links(m)};
    note(vis.length?vis.length+' peaks in view from here. Compass a few degrees off? Tap Line up.':'No named peaks are in view from here.',6000);
    info();
  }
}
// Join crest points of neighbouring directions into ridge lines.
function links(m){
  const {n,m:M,crest:c,dist:d}=m,L=new Int8Array(n*M).fill(-1);
  for(let a=0;a<n;a++){const b=(a+1)%n;for(let j=0;j<M;j++){
    const x=a*M+j;if(c[x]!==c[x])continue;let best=.12;
    for(let k=0;k<M;k++){const y=b*M+k;if(c[y]!==c[y])continue;const q=Math.abs(Math.log(d[x]/d[y]));if(q<best&&Math.abs(c[x]-c[y])<.35){best=q;L[x]=k}}
  }}
  return L;
}

/* ---------- where am I ---------- */
function gps(quiet){
  return new Promise(res=>{
    if(!navigator.geolocation){res(false);return}
    navigator.geolocation.getCurrentPosition(p=>{S.lat=+p.coords.latitude.toFixed(5);S.lon=+p.coords.longitude.toFixed(5);S.src='gps';save();res(true)},
      ()=>res(false),{enableHighAccuracy:true,timeout:12000,maximumAge:60000});
  });
}
const placeName=()=>S.src==='home'?'Bad Griesbach':S.src==='gps'?'GPS position':'Chosen spot';
function info(){
  $('locNow').textContent=placeName()+' ('+S.lat.toFixed(4)+', '+S.lon.toFixed(4)+')'+(scene?', ground at '+Math.round(scene.ground)+' m':'');
  $('info').textContent=(P?P.length.toLocaleString('en')+' peaks loaded. ':'')+(track?'Camera zoom: '+(hw?'optical/sensor up to '+hw.max.toFixed(1)+'×, then digital to '+MAXZ+'×.':'digital only, up to '+MAXZ+'×.'):'Camera is off.')+' Direction: '+(locked?'lined up by hand.':psi!=null||absOnly?'compass.':'no compass.');
}

/* ---------- which way is the phone pointing ---------- */
// The gyro gives smooth motion; the compass slowly sets which way is north.
// Lining up by hand freezes north, so a wandering compass can't undo it.
let M=null,Mt=null,psi=null,absOnly=false,relSeen=0,absM=null,locked=null,adj=0,manual={az:180,alt:1.5},lastAbs=0;
const decl=()=>{const x=S.lat-47,y=S.lon-11;return 4.18694+.06628*x+.21258*y+.00981*x*y-.00015*x*x-.00251*y*y};
function mat(al,be,ga){
  const a=al*D,b=be*D,g=ga*D,cA=Math.cos(a),sA=Math.sin(a),cB=Math.cos(b),sB=Math.sin(b),cG=Math.cos(g),sG=Math.sin(g);
  return [cA*cG-sA*sB*sG,-sA*cB,cA*sG+sA*sB*cG, sA*cG+cA*sB*sG,cA*cB,sA*sG-cA*sB*cG, -cB*sG,sB,cB*cG];
}
const wrapR=a=>Math.atan2(Math.sin(a),Math.cos(a));
function onAbs(e){
  if(e.alpha==null||e.beta==null)return;
  absM=mat(e.alpha,e.beta,e.gamma);const now=performance.now();
  if(now-relSeen>600){absOnly=true;Mt=absM;lastAbs=now;return}
  absOnly=false;
  const A=absM,B=Mt;if(!B)return;
  const r=(i,j)=>A[i*3]*B[j*3]+A[i*3+1]*B[j*3+1]+A[i*3+2]*B[j*3+2];
  steer(Math.atan2(r(1,0)-r(0,1),r(0,0)+r(1,1)),now);
}
let psiAge=0;
function steer(y,now){
  const dt=Math.min(.2,(now-lastAbs)/1000);lastAbs=now;
  if(psi==null){psi=y;psiAge=0;return}
  psiAge+=dt;psi=wrapR(psi+wrapR(y-psi)*Math.min(1,dt/(psiAge<1.5?.3:3)));
}
function onRel(e){
  if(e.alpha==null||e.beta==null)return;
  if(e.absolute===true&&'ondeviceorientationabsolute' in window)return;
  relSeen=performance.now();Mt=mat(e.alpha,e.beta,e.gamma);
  if(typeof e.webkitCompassHeading==='number'&&e.webkitCompassHeading>=0)steer(((360-e.webkitCompassHeading)-e.alpha)*D,relSeen);
}
// Turn a true bearing into the phone's own frame.
const compassShift=()=>(absOnly?0:(psi||0)/D)-decl();
const shift=()=>Mt?(locked!=null?locked:compassShift()+adj):0;
async function startSensors(){
  try{if(typeof DeviceOrientationEvent!=='undefined'&&DeviceOrientationEvent.requestPermission)await DeviceOrientationEvent.requestPermission()}catch(e){}
  if(startSensors.on)return;startSensors.on=true;
  if('ondeviceorientationabsolute' in window)addEventListener('deviceorientationabsolute',onAbs);
  addEventListener('deviceorientation',onRel);
  setTimeout(()=>{if(!Mt)hint('No motion sensors found. Drag to look around, or allow motion sensors for this site in Chrome.')},4000);
}

/* ---------- camera and zoom ---------- */
const MAXZ=30;let track=null,hw=null,hwNow=1,hwBusy=false,wake=null;
async function startCamera(){
  if(track)return;
  let st=null,err=null;
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)err={name:'Insecure'};
  else for(const c of [{facingMode:{exact:'environment'},width:{ideal:1920},height:{ideal:1080}},{facingMode:{ideal:'environment'}}]){
    try{st=await navigator.mediaDevices.getUserMedia({video:c,audio:false});break}catch(e){err=e;if(e.name==='NotAllowedError')break}}
  if(!st){
    hint({NotAllowedError:'Camera is blocked. Tap the icon left of the web address, then Permissions, then Camera, and allow it.',NotReadableError:'Another app is using the camera. Close it and reopen Gipfelblick.',NotFoundError:'No back camera found, so you’ll see the drawn skyline instead.',Insecure:'The camera only works from the app’s https address.'}[err&&err.name]||'The camera didn’t start. Close other camera apps and try again.');
    return;
  }
  const v=$('cam');v.srcObject=st;v.hidden=false;try{await v.play()}catch(e){}
  track=st.getVideoTracks()[0];
  track.addEventListener('ended',()=>{track=null;v.hidden=true});
  hw=null;hwNow=1;
  try{const c=track.getCapabilities?track.getCapabilities():{};
    if(c.zoom&&c.zoom.max>c.zoom.min){const u=c.zoom.min>=50?100:1;hw={unit:u,max:c.zoom.max/u,min:c.zoom.min/u};if(hw.min>1){hw.unit*=hw.min;hw.max/=hw.min}
      await track.applyConstraints({advanced:[{zoom:hw.unit}]})}
    if(c.focusMode&&c.focusMode.includes('continuous'))await track.applyConstraints({advanced:[{focusMode:'continuous'}]});
  }catch(e){}
  setZoom(zoom);keepAwake();
}
async function keepAwake(){try{wake=await navigator.wakeLock.request('screen')}catch(e){}}
function setZoom(z){
  zoom=Math.max(1,Math.min(MAXZ,z));
  document.querySelectorAll('#zooms button').forEach((b,i,all)=>{
    const base=+b.dataset.z,next=all[i+1]?+all[i+1].dataset.z:99,on=zoom>=base-.01&&zoom<next-.01;
    b.classList.toggle('on',on);b.textContent=(on?(zoom<9.95?+zoom.toFixed(1):Math.round(zoom)):base)+'×';b.setAttribute('aria-pressed',on);
  });
  fitVideo();pushZoom();
}
function fitVideo(){const k=Math.max(1,zoom/hwNow);$('cam').style.transform=k>1.001?'scale('+k.toFixed(3)+')':''}
async function pushZoom(){
  if(!hw||!track||hwBusy)return;hwBusy=true;
  try{for(;;){const t=Math.min(hw.max,zoom);if(Math.abs(t-hwNow)<.01)break;await track.applyConstraints({advanced:[{zoom:t*hw.unit}]});hwNow=t;fitVideo()}}
  catch(e){hw=null;hwNow=1;fitVideo()}
  hwBusy=false;
}

/* ---------- drawing ---------- */
const cv=$('cv'),g=cv.getContext('2d');let VW=0,VH=0,shown=new Map(),hits=[],cam=null;
function size(){const r=Math.min(2.5,devicePixelRatio||1);VW=innerWidth;VH=innerHeight;cv.width=VW*r;cv.height=VH*r;g.setTransform(r,0,0,r,0,0)}
addEventListener('resize',size);size();
function focal(){
  const v=$('cam');let long=Math.max(VW,VH);
  if(track&&v.videoWidth){const k=Math.max(VW/v.videoWidth,VH/v.videoHeight);long=Math.max(v.videoWidth,v.videoHeight)*k}
  return long/2/Math.tan(S.fov/2*D)*zoom;
}
function pose(){
  if(Mt){
    const k=zoom>8?.16:zoom>3?.25:.4;
    if(!M)M=Mt.slice();else for(let i=0;i<9;i++)M[i]+=(Mt[i]-M[i])*k;
    const th=((screen.orientation&&screen.orientation.angle)||window.orientation||0)*D,c=Math.cos(th),s=Math.sin(th);
    return {r:[0,1,2].map(i=>M[i*3]*c-M[i*3+1]*s),u:[0,1,2].map(i=>M[i*3]*s+M[i*3+1]*c),f:[0,1,2].map(i=>-M[i*3+2])};
  }
  const a=manual.az*D,b=manual.alt*D,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
  return {r:[ca,-sa,0],u:[-sa*sb,-ca*sb,cb],f:[sa*cb,ca*cb,sb]};
}
function proj(az,alt){
  const a=(az+cam.sh)*D,b=(alt+cam.pt)*D,cb=Math.cos(b),x=Math.sin(a)*cb,y=Math.cos(a)*cb,z=Math.sin(b);
  const d=x*cam.f[0]+y*cam.f[1]+z*cam.f[2];if(d<.15)return null;
  return [VW/2+cam.F*(x*cam.r[0]+y*cam.r[1]+z*cam.r[2])/d,VH/2-cam.F*(x*cam.u[0]+y*cam.u[1]+z*cam.u[2])/d];
}
const DIRS=['N','NE','E','SE','S','SW','W','NW'];
const W16=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
function frame(){
  if(!running)return;requestAnimationFrame(frame);
  cam=pose();cam.F=focal();cam.sh=shift();cam.pt=S.pitch;
  cam.az=W360(Math.atan2(cam.f[0],cam.f[1])/D-cam.sh);
  g.clearRect(0,0,VW,VH);
  if(!track){g.fillStyle='#1c2b36';g.fillRect(0,0,VW,VH)}
  if(scene){if(!track||lining||S.skyline)ridges();labels()}
  ribbon();
}
function ridges(){
  const {n,m,crest,link,dist}=scene,half=Math.min(100,Math.atan(Math.hypot(VW,VH)/2/cam.F)/D+2),steep=Math.abs(cam.f[2])>.8;
  const from=steep?0:Math.floor((cam.az-half)/360*n),cnt=steep?n:Math.ceil(half*2/360*n);
  const top=new Path2D(),low=new Path2D();
  for(let k=0;k<cnt;k++){
    const a=((from+k)%n+n)%n,b=(a+1)%n;let hi=-1;
    for(let j=0;j<m;j++)if(crest[a*m+j]===crest[a*m+j])hi=j;
    for(let j=0;j<=hi;j++){
      const l=link[a*m+j];if(l<0||dist[a*m+j]<1500)continue;
      const p=proj(a/n*360,crest[a*m+j]),q=proj(b===0?360:b/n*360,crest[b*m+l]);if(!p||!q)continue;
      const t=j===hi?top:low;t.moveTo(p[0],p[1]);t.lineTo(q[0],q[1]);
    }
  }
  g.lineCap='round';
  if(lining){g.strokeStyle='rgba(255,255,255,.75)';g.lineWidth=4;g.stroke(top);g.strokeStyle='#d42a1e';g.lineWidth=2;g.stroke(top);g.strokeStyle='rgba(212,42,30,.55)';g.lineWidth=1;g.stroke(low)}
  else{g.strokeStyle=track?'rgba(255,255,255,.9)':'#f3f6f8';g.lineWidth=1.6;g.stroke(top);g.strokeStyle='rgba(200,216,226,.4)';g.lineWidth=1;g.stroke(low)}
}
const PH=23,TOP=46;
function labels(){
  hits=[];const on=[];
  for(const p of scene.vis){
    const q=proj(p.a,p.alt);if(!q||q[0]<-20||q[0]>VW+20||q[1]<TOP-10||q[1]>VH+10)continue;
    on.push([p,q[0],q[1]]);
  }
  // Labels already on screen get a small edge, so they don't flicker as the phone moves.
  on.sort((a,b)=>rank(b[0])-rank(a[0]));
  const next=new Map(),floor=VH-70;
  g.font='700 14px Overpass,system-ui,sans-serif';
  // Most important first. A sign that hangs over another peak's post must sit above that peak's sign,
  // so adding one can push others up; it's only refused if that can't work or runs out of sky.
  let place=[],tried=0;const GAP=PH+4;
  if(!lining)for(const [p,x,y] of on){
    if(place.length>=16||tried>70)break;
    if(x<6||x>VW-6||y>floor||place.some(o=>Math.abs(o.x-x)<8))continue;
    tried++;
    const w=p.w||(p.w=Math.ceil(g.measureText(p.name).width+g.measureText(' '+Math.round(p.e)).width)+16),old=shown.get(p.i);
    const first=old?old.side:x>VW*.6?1:0;
    for(const side of [first,1-first]){
      const lx=side?x-w+5:x-5;if(lx<2||lx+w>VW-2)continue;
      const set=stack([...place,{p,x,y,lx,w,side}],GAP);if(set){place=set;break}
    }
  }
  for(const o of place){
    const old=shown.get(o.p.i),rise=o.y-o.ty,r=old?old.rise+(rise-old.rise)*.25:rise;
    o.ty=o.y-r;next.set(o.p.i,{side:o.side,rise:r});
  }
  shown=next;
  const dots=[];
  for(const [p,x,y] of on){
    const named=next.has(p.i);if(!named&&(dots.length>60||dots.some(d=>Math.abs(d[0]-x)<11&&Math.abs(d[1]-y)<11)))continue;dots.push([x,y]);
    g.beginPath();g.arc(x,y,named?2.6:2,0,7);g.fillStyle='#fff';g.fill();g.strokeStyle='rgba(21,25,28,.7)';g.lineWidth=1;g.stroke();hits.push({p,x:x-16,y:y-16,w:32,h:32,pr:0})}
  for(const o of place){g.beginPath();g.moveTo(o.x,o.ty+PH);g.lineTo(o.x,o.y-4);g.strokeStyle='rgba(21,25,28,.55)';g.lineWidth=3;g.stroke();g.strokeStyle='#ffcf1a';g.lineWidth=1.4;g.stroke()}
  g.textBaseline='alphabetic';
  for(const o of place){
    const s=sel&&sel.i===o.p.i;
    g.fillStyle=s?'#15191c':'#ffcf1a';g.fillRect(o.lx,o.ty,o.w,PH);
    if(s){g.fillStyle='#d42a1e';g.fillRect(o.lx,o.ty,2,PH);g.fillRect(o.lx+4,o.ty,2,PH);g.fillStyle='#fff';g.fillRect(o.lx+2,o.ty,2,PH)}
    g.fillStyle=s?'#ffcf1a':'#15191c';g.font='700 14px Overpass,system-ui,sans-serif';g.fillText(o.p.name,o.lx+8,o.ty+16.5);
    const nw=g.measureText(o.p.name+' ').width;g.font='500 13px Overpass,system-ui,sans-serif';g.fillText(Math.round(o.p.e),o.lx+8+nw,o.ty+16.5);
    hits.push({p:o.p,x:o.lx-4,y:o.ty-6,w:o.w+8,h:PH+12,pr:1});
  }
}
function stack(set,gap){
  const n=set.length,over=[];
  for(let i=0;i<n;i++)for(let j=0;j<i;j++){
    const a=set[i],b=set[j];if(a.lx>=b.lx+b.w+4||b.lx>=a.lx+a.w+4)continue;
    const aOverB=b.x>a.lx-4&&b.x<a.lx+a.w+4,bOverA=a.x>b.lx-4&&a.x<b.lx+b.w+4;
    if(aOverB&&bOverA)return null;
    over.push(bOverA?[j,i]:[i,j]);
  }
  const t=set.map(o=>o.y-30-PH);
  for(let k=0;k<=n;k++){
    let moved=false;
    for(const [u,d] of over)if(t[u]>t[d]-gap){t[u]=t[d]-gap;if(t[u]<TOP)return null;moved=true}
    if(!moved)return t.some(v=>v<TOP)?null:set.map((o,i)=>({...o,ty:t[i]}));
  }
  return null;
}
const rank=p=>p.v+(sel&&sel.i===p.i?99:0)+(shown.has(p.i)?.25:0);
function ribbon(){
  const h=40,span=2*Math.atan(VW/2/cam.F)/D,k=VW/span;
  g.fillStyle='rgba(21,25,28,.62)';g.fillRect(0,0,VW,h);
  const st=[.5,1,2,5,10,15].find(v=>v*k>=46)||45;g.textAlign='center';g.textBaseline='alphabetic';
  for(let a=Math.ceil((cam.az-span/2)/st)*st;a<=cam.az+span/2;a+=st){
    const x=VW/2+(a-cam.az)*k,w=+W360(a).toFixed(1),big=w%45===0;
    g.fillStyle='#f3f6f8';g.globalAlpha=big?1:.6;g.fillRect(x-.5,h-(big?9:6),1,big?9:6);
    g.font=(big?'700 16px':'500 13px')+' Overpass,system-ui,sans-serif';
    g.fillText(big?DIRS[w/45]:w+'°',x,h-14);
  }
  g.globalAlpha=1;g.textAlign='left';
  g.fillStyle='#ffcf1a';g.beginPath();g.moveTo(VW/2-6,h);g.lineTo(VW/2+6,h);g.lineTo(VW/2,h-8);g.fill();
}

/* ---------- tapping, dragging, pinching ---------- */
const pts=new Map();let pinch=null,moved=0;
cv.addEventListener('pointerdown',e=>{try{cv.setPointerCapture(e.pointerId)}catch(x){}pts.set(e.pointerId,[e.clientX,e.clientY]);if(pts.size===1)moved=0;
  if(pts.size===2){const [a,b]=[...pts.values()];pinch={d:Math.hypot(a[0]-b[0],a[1]-b[1])||1,z:zoom};moved=99}});
cv.addEventListener('pointermove',e=>{
  const o=pts.get(e.pointerId);if(!o)return;const dx=e.clientX-o[0],dy=e.clientY-o[1];pts.set(e.pointerId,[e.clientX,e.clientY]);
  if(pinch&&pts.size===2){const [a,b]=[...pts.values()];setZoom(pinch.z*Math.hypot(a[0]-b[0],a[1]-b[1])/pinch.d);return}
  moved+=Math.abs(dx)+Math.abs(dy);if(moved<6||!cam)return;
  const ro=Math.atan2(cam.r[2],cam.u[2]),c=Math.cos(ro),s=Math.sin(ro),x=(dx*c-dy*s)/cam.F/D,y=(dx*s+dy*c)/cam.F/D;
  if(lining&&Mt){if(locked==null)locked=shift();locked+=x;S.pitch=Math.max(-12,Math.min(12,S.pitch-y))}
  else if(!Mt){manual.az=W360(manual.az-x);manual.alt=Math.max(-60,Math.min(80,manual.alt+y))}
});
const up=e=>{const o=pts.get(e.pointerId);pts.delete(e.pointerId);if(pts.size<2)pinch=null;
  if(e.type==='pointerup'&&o&&moved<8&&!lining){
    const h=hits.filter(h=>o[0]>=h.x&&o[0]<=h.x+h.w&&o[1]>=h.y&&o[1]<=h.y+h.h).sort((a,b)=>b.pr-a.pr||b.p.v-a.p.v)[0];select(h?h.p:null)}};
cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
cv.addEventListener('wheel',e=>{e.preventDefault();setZoom(zoom*(e.deltaY<0?1.15:1/1.15))},{passive:false});
document.addEventListener('gesturestart',e=>e.preventDefault());
document.querySelectorAll('#zooms button').forEach(b=>b.addEventListener('click',()=>setZoom(+b.dataset.z)));

/* ---------- panels ---------- */
const CC={DE:'Germany',AT:'Austria',CH:'Switzerland',IT:'Italy',FR:'France',SI:'Slovenia',LI:'Liechtenstein',CZ:'Czechia',HR:'Croatia',HU:'Hungary',SK:'Slovakia',PL:'Poland',BA:'Bosnia and Herzegovina',MC:'Monaco'};
function select(p){
  sel=p;$('peak').hidden=!p;if(!p)return;note(null);
  $('pName').textContent=p.name;
  const c=p.cc.split('/').filter(Boolean).map(x=>CC[x]||x).join(' and ');
  $('pWhere').textContent=[p.range&&(p.guess?'Probably '+p.range:p.range),c].filter(Boolean).join(', ');
  $('pEle').textContent=Math.round(p.e).toLocaleString('en')+' m';
  $('pDist').textContent=(p.d<10000?(p.d/1000).toFixed(1):Math.round(p.d/1000))+' km';
  $('pDir').textContent=Math.round(p.a)%360+'° '+W16[Math.round(p.a/22.5)%16];
  const w=$('pWiki');
  w.href=p.en?'https://en.wikipedia.org/wiki/'+encodeURIComponent(p.en):p.de?'https://de.wikipedia.org/wiki/'+encodeURIComponent(p.de===1?p.name:p.de):'https://www.google.com/search?q='+encodeURIComponent(p.name+' Berg '+Math.round(p.e)+' m');
  w.textContent=p.en?'Wikipedia':p.de?'Wikipedia (German)':'Search the web';
  $('pMap').href='https://www.google.com/maps/search/?api=1&query='+p.lat+','+p.lon;
}
let noteT=0;
function note(t,ms){clearTimeout(noteT);$('note').hidden=!t||lining;if(t){$('note').textContent=t;if(ms)noteT=setTimeout(()=>$('note').hidden=true,ms)}}
let hintQ='';function hint(t){hintQ=t;$('note').hidden=false;$('note').textContent=t;clearTimeout(noteT);noteT=setTimeout(()=>$('note').hidden=true,9000)}
function lineUp(on){lining=on;$('lineBar').hidden=!on;$('bar').hidden=on;$('bar').style.display=on?'none':'';if(on){select(null);$('note').hidden=true;$('fov').value=S.fov}}
$('lineBtn').onclick=()=>{if(!scene){note('Wait for the terrain to finish first.',3000);return}lineUp(true)};
$('lineDone').onclick=()=>{if(locked!=null)adj=W180(locked-compassShift());save();lineUp(false)};
$('lineReset').onclick=()=>{locked=null;adj=0;S.pitch=0;save()};
$('fov').oninput=e=>{S.fov=+e.target.value};
$('peakX').onclick=()=>select(null);
$('setBtn').onclick=()=>{select(null);info();$('above').value=S.above;$('aboveV').textContent=S.above+' m';$('skyline').checked=S.skyline;$('settings').hidden=false};
$('setX').onclick=()=>$('settings').hidden=true;
const moveTo=(la,lo,src)=>{S.lat=la;S.lon=lo;S.src=src;save();$('settings').hidden=true;compute()};
$('useHome').onclick=()=>moveTo(HOME.lat,HOME.lon,'home');
$('useGps').onclick=async()=>{$('locNow').textContent='Finding you…';if(await gps()){$('settings').hidden=true;compute()}else $('locNow').textContent='No GPS position. Turn on location for Chrome, or paste coordinates below.'};
$('locForm').onsubmit=e=>{e.preventDefault();const m=$('locIn').value.match(/(-?\d+(?:\.\d+)?)[,;\s]+(-?\d+(?:\.\d+)?)/);
  if(!m||Math.abs(+m[1])>85){$('locNow').textContent='Coordinates should look like 48.4514, 13.1936.';return}$('locIn').blur();moveTo(+m[1],+m[2],'typed')};
$('above').oninput=e=>{S.above=+e.target.value;$('aboveV').textContent=S.above+' m'};
$('above').onchange=()=>{save();compute()};
$('skyline').onchange=e=>{S.skyline=e.target.checked;save()};

$('go').onclick=async()=>{
  $('start').hidden=true;$('hud').hidden=false;running=true;size();setZoom(1);requestAnimationFrame(frame);
  document.fonts&&document.fonts.load('700 14px Overpass').then(()=>near.forEach(p=>p.w=0));
  const s=startSensors();
  await startCamera();await s;
  if(S.src!=='typed'){note('Finding your position…');if(!await gps()&&S.src!=='gps'){S.lat=HOME.lat;S.lon=HOME.lon;S.src='home';}}
  compute();
};
document.addEventListener('visibilitychange',async()=>{
  if(document.hidden||!running)return;
  // The gyro may have restarted while we were away, so go back to compass plus the last correction.
  locked=null;psi=null;M=null;keepAwake();
  if(!track||track.readyState==='ended'){track=null;startCamera()}
  if(S.src==='gps'){const o=computedAt;if(await gps()&&o&&Math.hypot((S.lat-o.lat)*111000,(S.lon-o.lon)*74000)>250)compute()}
});
if('serviceWorker' in navigator&&isSecureContext)navigator.serviceWorker.register('sw.js');
