// Terrain worker: downloads elevation tiles, then works out the skyline and which peaks are in view.
'use strict';
const R=6371000, K=0.13, EFF=2*R/(1-K), D=Math.PI/180;
const TILE='https://elevation-tiles-prod.s3.amazonaws.com/terrarium/';
const FAR=230000;
// Ground detail falls off with distance, like the view does.
const BANDS=[{to:12000,z:11},{to:45000,z:10},{to:FAR,z:9}];
const tiles=new Map();
let job=0;

const lon2x=(lon,z)=>(lon+180)/360*(1<<z);
const lat2y=(lat,z)=>{const s=Math.sin(lat*D);return (0.5-Math.log((1+s)/(1-s))/(4*Math.PI))*(1<<z)};

async function loadTile(z,x,y){
  const k=z+'/'+x+'/'+y;
  if(tiles.has(k)&&tiles.get(k))return true;
  for(let t=0;t<3;t++){
    try{
      const r=await fetch(TILE+k+'.png');
      if(!r.ok)throw new Error(r.status);
      const bmp=await createImageBitmap(await r.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
      const c=new OffscreenCanvas(256,256),g=c.getContext('2d',{willReadFrequently:true});
      g.drawImage(bmp,0,0);bmp.close&&bmp.close();
      const p=g.getImageData(0,0,256,256).data,e=new Float32Array(65536);
      for(let i=0,j=0;i<65536;i++,j+=4)e[i]=p[j]*256+p[j+1]+p[j+2]/256-32768;
      tiles.set(k,e);return true;
    }catch(err){await new Promise(s=>setTimeout(s,400*(t+1)))}
  }
  tiles.set(k,null);return false;
}
function elevAt(lat,lon,z){
  for(;z>=9;z--){
    const fx=lon2x(lon,z)*256-0.5,fy=lat2y(lat,z)*256-0.5;
    const x0=Math.floor(fx),y0=Math.floor(fy),u=fx-x0,v=fy-y0;
    const a=px(x0,y0,z),b=px(x0+1,y0,z),c=px(x0,y0+1,z),d=px(x0+1,y0+1,z);
    if(a===a&&b===b&&c===c&&d===d)return (a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v;
    if(a===a)return a;
  }
  return NaN;
}
function px(x,y,z){const t=tiles.get(z+'/'+(x>>8)+'/'+(y>>8));return t?t[(y&255)*256+(x&255)]:NaN}
function dest(lat,lon,az,d){
  const a=d/R,s1=Math.sin(lat*D),c1=Math.cos(lat*D),sa=Math.sin(a),ca=Math.cos(a);
  const s2=s1*ca+c1*sa*Math.cos(az),la=Math.asin(s2);
  return [la/D,lon+Math.atan2(Math.sin(az)*sa*c1,ca-s1*s2)/D];
}
function tilesFor(lat,lon){
  const out=[];let from=0;
  for(const b of BANDS){
    const cx=lon2x(lon,b.z),cy=lat2y(lat,b.z),size=40075017*Math.cos(lat*D)/(1<<b.z),r=b.to/size;
    for(let x=Math.floor(cx-r);x<=cx+r;x++)for(let y=Math.floor(cy-r*1.06);y<=cy+r*1.06;y++){
      const nx=Math.max(x-cx,0,cx-x-1),ny=Math.max(y-cy,0,cy-y-1),near=Math.hypot(nx,ny)*size;
      const far=Math.hypot(Math.max(Math.abs(x-cx),Math.abs(x+1-cx)),Math.max(Math.abs(y-cy),Math.abs(y+1-cy)))*size;
      if(near<=b.to&&far>=from*0.93)out.push([b.z,x,y,near]);
    }
    from=b.to;
  }
  return out.sort((a,b)=>a[3]-b[3]);
}
const zoomFor=d=>d<BANDS[0].to?11:d<BANDS[1].to?10:9;
const stepFor=d=>d<3000?40:d<12000?60:d<45000?110:210;

onmessage=async ev=>{
  const {id,lat,lon,above,peaks}=ev.data;job=id;
  const list=tilesFor(lat,lon);
  const keep=new Set(list.map(t=>t[0]+'/'+t[1]+'/'+t[2]));
  for(const k of [...tiles.keys()])if(!keep.has(k)||!tiles.get(k))tiles.delete(k);
  let done=0,bad=0,i=0;
  await Promise.all(Array.from({length:8},async()=>{
    while(i<list.length&&job===id){
      const t=list[i++];
      if(!await loadTile(t[0],t[1],t[2]))bad++;
      done++;postMessage({id,type:'progress',done,total:list.length});
    }
  }));
  if(job!==id)return;
  if(bad>list.length*0.25){postMessage({id,type:'error',message:'terrain'});return}
  const ground=elevAt(lat,lon,11);
  if(!(ground===ground)){postMessage({id,type:'error',message:'terrain'});return}
  const eye=ground+above;

  // Skyline and nearer ridges, every 0.05 degrees around the compass.
  const N=7200,M=6,az=new Float32Array(N*M).fill(NaN),ds=new Float32Array(N*M);
  for(let a=0;a<N;a++){
    const th=a/N*2*Math.PI;let max=-9,crest=null,dip=true;const found=[];
    for(let d=60;d<FAR;d+=stepFor(d)){
      const p=dest(lat,lon,th,d),e=elevAt(p[0],p[1],zoomFor(d));
      if(!(e===e))continue;
      const t=(e-eye-d*d/EFF)/d;
      if(t>max){max=t;crest=[t,d];dip=false}
      else if(!dip&&t<max-0.0006){found.push(crest);dip=true}
    }
    if(!dip&&crest)found.push(crest);
    const f=found.slice(-M);
    f.forEach((c,j)=>{az[a*M+j]=Math.atan(c[0])/D;ds[a*M+j]=c[1]});
    if(a%400===0){postMessage({id,type:'scan',part:a/N});await new Promise(s=>setTimeout(s,0));if(job!==id)return}
  }

  // A peak is in view when nothing between here and its summit stands higher.
  const vis=[];
  for(const p of peaks){
    const d=p.d;if(d<150||d>FAR)continue;
    const t=(p.e-eye-d*d/EFF)/d,stop=d-Math.max(250,d*0.008),th=p.a*D;
    let ok=true;
    const g=Math.round(p.a/360*N)%N;let top=-99;for(let j=0;j<M;j++)if(az[g*M+j]>top)top=az[g*M+j];
    const deg=Math.atan(t)/D;
    if(deg<top-0.004)for(let q=60;q<stop;q+=stepFor(q)){
      const c=dest(lat,lon,th,q),e=elevAt(c[0],c[1],zoomFor(q));
      if((e-eye-q*q/EFF)/q>t+0.00004){ok=false;break}
    }
    if(ok)vis.push([p.i,deg]);
  }
  postMessage({id,type:'done',ground,crest:az,dist:ds,n:N,m:M,vis},[az.buffer,ds.buffer]);
};
