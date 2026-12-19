// GOZSter Service Worker: push + shell de /athlete y /studio servido desde caché (GOZS-1441, T-10;
// GOZS-1560, T10b).
//
// - Navegación a /athlete* y a /studio: si hay documento guardado se responde con él y se revalida en
//   segundo plano; si no, primero red. Los dos son armazones estáticos sin datos de ninguna cuenta
//   (ADR-007): los datos llegan después, de cachés aisladas por userId. `cerrarSesion()` borra todos
//   los cachés antes de ir a /login (R-01).
// - Reemplazo atómico: el documento nuevo se guarda solo cuando todos sus /_next/static están en el
//   caché de su build. Si uno falla, sigue el anterior (Vercel solo sirve los archivos del deploy
//   vigente: un shell sin sus archivos se rompería sin señal).
// - Un caché de estáticos por build (`gozs-static-<build>`, build = <meta name="gozs-build">); los
//   de builds que ningún documento guardado usa se borran al servir una navegación.
// - /_next/static/ lleva hash: de caché sin revalidar.
// - Revalidación redirigida a /login: no se guarda y se avisa a la página (`gozs:sin-sesion`).
// Sin cambios: no intercepta /api, /auth, /rest, Supabase ni otros orígenes; solo GET; de Studio
// solo el documento de /studio (Inicio); sus secciones siguen yendo a la red.

const DOCS = 'gozs-shell-docs-v2';
const ESTATICOS = 'gozs-static-';
const PRECACHE = 'gozs-shell-fijos-v2';
const PRECACHE_URLS = ['/manifest.json', '/icon-192.png', '/apple-touch-icon.png'];
const SIN_BUILD = 'sin-build';
const CABECERA_BUILD = 'x-gozs-build';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(PRECACHE)
      .then((cache) => Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url))))
      .finally(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // Cachés del SW anterior (`gozs-shell-v1` y otros `gozs-shell-*` que no son los actuales).
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('gozs-shell-') && key !== DOCS && key !== PRECACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isExcludedPath(pathname) {
  return (
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname.startsWith('/auth/') ||
    pathname === '/auth' ||
    pathname.startsWith('/rest/') ||
    pathname === '/rest' ||
    pathname.includes('supabase')
  );
}

const esEstaticoConHash = (pathname) => pathname.startsWith('/_next/static/');
const esEstaticoSinHash = (pathname) =>
  pathname.endsWith('.woff2') || pathname.endsWith('.png') || pathname === '/manifest.json';
const esShellAthlete = (pathname) => pathname === '/athlete' || pathname.startsWith('/athlete/');
const esShellStudio = (pathname) => pathname === '/studio';

function buildDelHtml(html) {
  const m =
    /<meta[^>]+name=["']gozs-build["'][^>]*content=["']([^"']+)["']/i.exec(html) ||
    /<meta[^>]+content=["']([^"']+)["'][^>]*name=["']gozs-build["']/i.exec(html);
  return m && m[1] ? m[1] : SIN_BUILD;
}

function estaticosDelHtml(html) {
  const urls = new Set();
  const re = /\/_next\/static\/[^"'\\\s)<>]+/g;
  let m;
  while ((m = re.exec(html))) urls.add(m[0].replace(/&amp;/g, '&'));
  return [...urls];
}

/** Build del último documento servido: define en qué caché caen los estáticos pedidos después. */
let buildEnUso = null;
/** Primera visita: el build sale del HTML que todavía está bajando. */
let buildEnUsoPendiente = null;

async function buildActual() {
  if (buildEnUso) return buildEnUso;
  if (buildEnUsoPendiente) return buildEnUsoPendiente;
  // El SW puede haberse reiniciado: el build en uso es el del shell guardado.
  const docs = await caches.open(DOCS);
  const guardado = (await docs.match('/athlete')) || (await docs.match('/studio'));
  return (guardado && guardado.headers.get(CABECERA_BUILD)) || SIN_BUILD;
}

async function guardarDocumento(pathname, response) {
  const html = await response.clone().text();
  const build = buildDelHtml(html);
  const estaticos = await caches.open(ESTATICOS + build);
  // Todos los archivos del documento quedan en el caché de SU build: uno con el mismo hash que ya
  // está en el caché de otro build se copia, porque ese caché se borra cuando el build sale de uso.
  // Si uno solo falla, no se reemplaza el documento: sigue el anterior, que está completo.
  await Promise.all(
    estaticosDelHtml(html).map(async (url) => {
      if (await estaticos.match(url)) return;
      const enOtroBuild = await caches.match(url);
      const res = enOtroBuild || (await fetch(url));
      if (!res || !res.ok) throw new Error('estatico ' + url);
      await estaticos.put(url, res);
    })
  );
  const headers = new Headers(response.headers);
  headers.set(CABECERA_BUILD, build);
  // El cuerpo ya está decodificado: estas cabeceras describirían otro cuerpo.
  headers.delete('content-length');
  headers.delete('content-encoding');
  const docs = await caches.open(DOCS);
  await docs.put(pathname, new Response(html, { status: 200, statusText: 'OK', headers }));
  await adoptarSinBuild(estaticos, build);
  return build;
}

/**
 * Lo que se guardó sin build conocido (la página que el SW tomó con clients.claim, antes de tener
 * documento) pasa al caché del build recién guardado; si no, la próxima limpieza lo borraría.
 */
async function adoptarSinBuild(estaticos, build) {
  if (build === SIN_BUILD || !(await caches.has(ESTATICOS + SIN_BUILD))) return;
  const sinBuild = await caches.open(ESTATICOS + SIN_BUILD);
  for (const req of await sinBuild.keys()) {
    if (await estaticos.match(req)) continue;
    const res = await sinBuild.match(req);
    if (res) await estaticos.put(req, res);
  }
  await caches.delete(ESTATICOS + SIN_BUILD);
}

async function limpiarBuildsViejos() {
  const docs = await caches.open(DOCS);
  const enUso = new Set([ESTATICOS + (await buildActual())]);
  for (const req of await docs.keys()) {
    const res = await docs.match(req);
    enUso.add(ESTATICOS + ((res && res.headers.get(CABECERA_BUILD)) || SIN_BUILD));
  }
  const keys = await caches.keys();
  await Promise.all(
    keys.filter((k) => k.startsWith(ESTATICOS) && !enUso.has(k)).map((k) => caches.delete(k))
  );
}

/**
 * La última revalidación terminó en /login. El aviso puede llegar antes de que la página escuche
 * (el documento sale del caché al instante): la página pide `gozs:listo` al montar y se le repite.
 */
let sinSesion = false;

async function avisarSinSesion() {
  sinSesion = true;
  const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const v of ventanas) v.postMessage({ type: 'gozs:sin-sesion' });
}

/**
 * GOZS-1593: build del shell de /athlete que quedó guardado. La página lo compara con el suyo
 * (<meta name="gozs-build">) y, si difiere, ofrece "Actualizar"; nunca recarga sola.
 */
async function avisarVersionGuardada(build) {
  if (!build || build === SIN_BUILD) return;
  const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const v of ventanas) v.postMessage({ type: 'gozs:version-guardada', build });
}

async function buildShellAthleteGuardado(pathname) {
  if (!esShellAthlete(pathname)) return SIN_BUILD;
  const guardado = await documentoGuardado(pathname);
  return (guardado && guardado.headers.get(CABECERA_BUILD)) || SIN_BUILD;
}

async function revalidarShell(url) {
  let response;
  try {
    // Pedido nuevo (no el Request de navegación, que tiene redirect: manual y devolvería un
    // opaqueredirect sin la URL final): así se sabe si el proxy mandó a /login.
    response = await fetch(url.pathname + url.search, { cache: 'no-store', credentials: 'same-origin' });
  } catch {
    return; // sin red: queda el documento guardado
  }
  if (!response) return;
  if (response.redirected || response.type === 'opaqueredirect') {
    // El proxy mandó a /login: no hay sesión. No se guarda nada y la página decide.
    if (response.url && new URL(response.url, self.location.origin).pathname === '/login') {
      await avisarSinSesion();
    }
    return;
  }
  if (!response.ok || response.type !== 'basic') return;
  sinSesion = false;
  try {
    const build = await guardarDocumento(url.pathname, response);
    // GOZS-1593: el shell nuevo quedó completo; la página decide si su build es otro y lo ofrece.
    if (esShellAthlete(url.pathname)) await avisarVersionGuardada(build);
  } catch {
    // reemplazo incompleto: se conserva el documento anterior
  }
}

async function documentoGuardado(pathname) {
  const docs = await caches.open(DOCS);
  const exacto = await docs.match(pathname);
  if (exacto || !esShellAthlete(pathname)) return exacto;
  // Las pestañas de /athlete comparten armazón; /studio solo responde con su propio documento.
  return docs.match('/athlete');
}

async function responderNavegacionShell(event, url) {
  const guardado = await documentoGuardado(url.pathname);
  if (guardado) {
    buildEnUso = guardado.headers.get(CABECERA_BUILD) || SIN_BUILD;
    buildEnUsoPendiente = null;
    event.waitUntil(revalidarShell(url).then(limpiarBuildsViejos).catch(() => {}));
    return guardado;
  }
  // Primera vez (o después de cerrar sesión, que borra los cachés): primero red.
  const response = await fetch(event.request);
  if (response && response.ok && response.type === 'basic' && !response.redirected) {
    sinSesion = false;
    const copia = response.clone();
    // Los chunks que la página pide mientras el documento se guarda van al caché de su build, no a
    // `sin-build` (que la próxima limpieza borraría).
    buildEnUso = null;
    buildEnUsoPendiente = copia
      .clone()
      .text()
      .then(buildDelHtml)
      .catch(() => SIN_BUILD)
      .then((build) => (buildEnUso = build));
    event.waitUntil(guardarDocumento(url.pathname, copia).catch(() => {}));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request || request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isExcludedPath(url.pathname)) return;

  if (esEstaticoConHash(url.pathname)) {
    // Inmutable: de caché sin revalidar; si no está, se pide y queda en el caché del build en uso.
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copia = response.clone();
            event.waitUntil(
              buildActual()
                .then((build) => caches.open(ESTATICOS + build))
                .then((c) => c.put(request, copia))
                .catch(() => {})
            );
          }
          return response;
        });
      })
    );
    return;
  }

  if (esEstaticoSinHash(url.pathname)) {
    event.respondWith(
      caches.open(PRECACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const networkFetch = fetch(request).then((response) => {
            if (response && response.ok && response.type === 'basic') {
              cache.put(request, response.clone());
            }
            return response;
          });
          if (cached) {
            networkFetch.catch(() => {});
            return cached;
          }
          return networkFetch;
        })
      )
    );
    return;
  }

  if (request.mode === 'navigate' && (esShellAthlete(url.pathname) || esShellStudio(url.pathname))) {
    event.respondWith(
      responderNavegacionShell(event, url).catch(
        async () => (await documentoGuardado(url.pathname)) || Response.error()
      )
    );
  }
  // Secciones de Studio, /login y el resto de las navegaciones: sin interceptar.
});

// La página pide descartar el shell (tras un ChunkLoadError) antes de recargar; confirma por el
// puerto cuando terminó, para que la recarga ya vaya a la red.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'gozs:listo') {
    if (sinSesion && event.source) event.source.postMessage({ type: 'gozs:sin-sesion' });
    // La revalidación pudo terminar antes de que la página escuchara: se repite el build guardado.
    const fuente = event.source;
    if (fuente) {
      event.waitUntil(
        buildShellAthleteGuardado(new URL(fuente.url || '/', self.location.origin).pathname)
          .then((build) => {
            if (build !== SIN_BUILD) fuente.postMessage({ type: 'gozs:version-guardada', build });
          })
          .catch(() => {})
      );
    }
    return;
  }
  if (!event.data || event.data.type !== 'gozs:descartar-shell') return;
  const puerto = event.ports && event.ports[0];
  event.waitUntil(
    caches
      .delete(DOCS)
      .catch(() => false)
      .then(() => {
        if (puerto) puerto.postMessage({ type: 'gozs:shell-descartado' });
      })
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { body: event.data.text() };
    }
  }

  const title = data.title || 'GOZSter Coach';
  const options = {
    body: data.body || 'Nuevo mensaje de tu entrenador.',
    icon: data.icon || '/icon-192.png',
    badge: data.badge || '/badge.png',
    data: {
      url: data.url || '/athlete',
    },
    tag: data.tag || 'gozs-chat-notification',
    renotify: true,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/athlete';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes('/athlete') && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
