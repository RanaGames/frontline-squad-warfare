/* Frontline service worker — repeat-visit caching only.
   Models/music/icons/manifest: cache-first (they are versioned by
   content in practice and large). Page/index: network-first with
   cache fallback so updates land immediately when online and the
   game still opens offline. Account/relay/API traffic is never
   intercepted. Bump CACHE_VERSION on every publish that changes
   model/music files so stale assets are dropped on activate. */
'use strict';

var CACHE_VERSION = 'frontline-v105-20261210';
var STATIC_CACHE = CACHE_VERSION + '-static';
var PAGE_CACHE = CACHE_VERSION + '-page';

self.addEventListener('install', function(event){
  /* Do not skipWaiting automatically: the page shows an update
     notice and only activates the new worker on Refresh, so an
     online match is never interrupted. First install activates
     on its own because there is no previous worker. */
  event.waitUntil(caches.open(PAGE_CACHE).then(function(cache){
    return cache.add(new Request('./', { cache: 'reload' })).catch(function(){});
  }));
});

self.addEventListener('message', function(event){
  if (event.data && event.data.type === 'FL105_SKIP_WAITING'){
    self.skipWaiting();
  }
});

self.addEventListener('activate', function(event){
  event.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.map(function(key){
        return key.indexOf(CACHE_VERSION) === 0 ? null : caches.delete(key);
      }));
    }).then(function(){ return self.clients.claim(); })
  );
});

function isCacheableStatic(url){
  return /\/(models|music)\//.test(url.pathname) ||
    /\.(glb|mp3|ogg|wav|png|jpe?g|webp|svg|ico|webmanifest)$/i.test(url.pathname) ||
    /manifest\.json$/i.test(url.pathname);
}
function isPageRequest(request, url){
  return request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    /index\.html$/i.test(url.pathname);
}
function isNeverCache(url){
  /* Relay/account/API paths and anything that looks dynamic. */
  return /\/(frontline|api|account|auth|login|relay|socket|ws)(\/|$)/i.test(url.pathname) ||
    url.search.indexOf('room=') !== -1 && !isPageRequest({ mode: '' }, url);
}

self.addEventListener('fetch', function(event){
  var request = event.request;
  if (request.method !== 'GET') return;
  var url;
  try { url = new URL(request.url); } catch(e){ return; }
  if (url.origin !== self.location.origin) return; /* relay/CDN untouched */
  if (request.headers.has('range')) return;         /* media range: let network handle */
  if (isNeverCache(url)) return;

  if (isPageRequest(request, url)){
    /* Network-first: fresh build when online, cached shell offline. */
    event.respondWith(
      fetch(request).then(function(response){
        if (response && response.status === 200){
          var copy = response.clone();
          caches.open(PAGE_CACHE).then(function(cache){
            cache.put('./', copy);
          }).catch(function(){});
        }
        return response;
      }).catch(function(){
        return caches.match('./').then(function(cached){
          return cached || caches.match(request);
        });
      })
    );
    return;
  }

  if (isCacheableStatic(url)){
    /* Cache-first: 16 MB of models should download once. */
    event.respondWith(
      caches.match(request).then(function(cached){
        if (cached) return cached;
        return fetch(request).then(function(response){
          if (response && response.status === 200){
            var copy = response.clone();
            caches.open(STATIC_CACHE).then(function(cache){
              cache.put(request, copy);
            }).catch(function(){});
          }
          return response;
        });
      })
    );
    return;
  }
  /* Everything else same-origin: network, no caching. */
});
