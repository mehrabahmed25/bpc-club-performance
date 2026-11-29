// BPC service worker: keeps the app shell available offline. Pages and scripts are fetched
// from the network first, so a new deploy always shows up; the cache is only the fallback.
// Supabase Storage images (posters, avatars, logo) are kept in a device cache so repeat
// visits do not download them again; other cross-origin requests are never cached.
const CACHE="bpc-shell-v37";
const MEDIA="bpc-media-v1",MEDIA_MAX=80;
const SHELL=["./","index.html","style.css","app.js","config.js","manifest.webmanifest","icons/icon-192.png"];
self.addEventListener("install",e=>{
  e.waitUntil(caches.open(CACHE).then(c=>Promise.all(SHELL.map(u=>c.add(u).catch(()=>null)))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE&&k!==MEDIA).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",e=>{
  const r=e.request,u=new URL(r.url);
  // Storage images: cache first. File names are unique per upload (avatars carry a ?v= stamp),
  // so a cached copy is never out of date. Videos and range requests go straight to the network.
  if(r.method==="GET"&&/\.supabase\.co$/.test(u.hostname)&&u.pathname.indexOf("/storage/v1/object/public/")===0
     &&!/\/bpc-clips\//.test(u.pathname)&&!r.headers.has("range")&&r.destination!=="video"){
    e.respondWith(caches.open(MEDIA).then(c=>c.match(r).then(hit=>hit||fetch(r).then(res=>{
      if(res&&(res.ok||res.type==="opaque")){c.put(r,res.clone()).then(()=>c.keys()).then(ks=>{if(ks.length>MEDIA_MAX)return Promise.all(ks.slice(0,ks.length-MEDIA_MAX).map(k=>c.delete(k)));}).catch(()=>{});}
      return res;
    }))));
    return;
  }
  if(r.method!=="GET"||u.origin!==location.origin)return;
  // Revalidate with the server every time (a cheap 304 when nothing changed), so a new deploy
  // is never hidden behind the browser's HTTP cache.
  const net=r.mode==="navigate"?fetch(r.url,{cache:"no-cache",credentials:"same-origin"}):fetch(r,{cache:"no-cache"});
  e.respondWith(net.then(res=>{
    if(res&&res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(r,copy)).catch(()=>{});}
    return res;
  }).catch(()=>caches.match(r).then(m=>m||(r.mode==="navigate"?caches.match("index.html"):Response.error()))));
});
