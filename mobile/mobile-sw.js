const CACHE_NAME='kuro-sns-mobile-shell-v1';
const APP_PATH='/mobile/';
const CONFIG_PATH='/kuro-sns-config.js';

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE_NAME);
    for(const path of [APP_PATH,APP_PATH+'index.html',CONFIG_PATH]){
      try{
        const response=await fetch(path,{cache:'reload'});
        if(response&&response.ok)await cache.put(path,response.clone());
      }catch(_){}
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>key.startsWith('kuro-sns-mobile-shell-')&&key!==CACHE_NAME).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url);
  const sameOrigin=url.origin===self.location.origin;
  const mobilePage=sameOrigin&&url.pathname.startsWith(APP_PATH);
  const mobileConfig=sameOrigin&&url.pathname===CONFIG_PATH;
  const staticDependency=['script','style','font'].includes(request.destination);

  if(mobilePage||mobileConfig){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      if(request.mode==='navigate'){
        try{
          const response=await fetch(request);
          if(response&&response.ok){
            await cache.put(request,response.clone());
            await cache.put(APP_PATH,response.clone());
          }
          return response;
        }catch(_){
          return (await cache.match(request))||(await cache.match(APP_PATH))||(await cache.match(APP_PATH+'index.html'))||Response.error();
        }
      }
      const cached=await cache.match(request);
      const network=fetch(request).then(async response=>{
        if(response&&(response.ok||response.type==='opaque'))await cache.put(request,response.clone());
        return response;
      }).catch(()=>null);
      return cached||await network||Response.error();
    })());
    return;
  }

  // Keep CDN scripts, styles, and fonts available after they have loaded once.
  if(staticDependency){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      try{
        const response=await fetch(request);
        if(response&&(response.ok||response.type==='opaque'))await cache.put(request,response.clone());
        return response;
      }catch(_){
        return (await cache.match(request))||Response.error();
      }
    })());
  }
});
