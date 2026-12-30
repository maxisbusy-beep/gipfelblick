// Keeps the app and downloaded terrain on the phone so it works without signal.
const APP='gipfel-app-1',TILES='gipfel-tiles-1',MAX=700;
const SHELL=['./','index.html','style.css','app.js','worker.js','peaks.json','manifest.webmanifest','icons/icon-192.png','fonts/overpass-latin-500-normal.woff2','fonts/overpass-latin-700-normal.woff2','fonts/overpass-latin-ext-500-normal.woff2','fonts/overpass-latin-ext-700-normal.woff2'];
self.addEventListener('install',e=>e.waitUntil(caches.open(APP).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('gipfel-')&&n!==APP&&n!==TILES).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;const u=new URL(e.request.url);
  if(u.hostname.startsWith('elevation-tiles-prod')){
    e.respondWith(caches.open(TILES).then(async c=>{const h=await c.match(e.request);if(h)return h;
      const r=await fetch(e.request);if(r.ok){const copy=r.clone();e.waitUntil(c.put(e.request,copy).then(()=>trim(c)).catch(()=>{}))}return r}));
  }else if(u.origin===location.origin){
    // Newest version when online, saved copy when not.
    e.respondWith(fetch(e.request).then(r=>{if(r.ok){const copy=r.clone();e.waitUntil(caches.open(APP).then(c=>c.put(e.request,copy)))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
  }
});
async function trim(c){const k=await c.keys();if(k.length>MAX)await Promise.all(k.slice(0,k.length-MAX).map(x=>c.delete(x)))}
