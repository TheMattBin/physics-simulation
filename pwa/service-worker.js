/**
 * PhysLab's service worker. The servicePrecache plugin in vite.config.ts builds it into
 * dist/sw.js, filling in __PHYSLAB_BUILD__ (a hash of the build) and __PHYSLAB_FILES__ (every
 * precached file of the build, relative to this script).
 *
 * The first visit stores the whole site, so every lab opens offline afterwards, including
 * labs never opened before (each lab is its own chunk). Pages come from the network first, so
 * an online visit sees a new deploy at once; scripts, styles, fonts and icons come from the
 * cache first (their names change with their contents). The previous build's cache is kept
 * too, so a tab left open across a deploy can still load its labs' chunks after GitHub Pages
 * has dropped them.
 */
const BUILD = __PHYSLAB_BUILD__;
const FILES = __PHYSLAB_FILES__;
const PREFIX = 'physlab-';
const CACHE = PREFIX + BUILD;
/** Builds kept: this one and the one before it. */
const KEEP = 2;
const NAVIGATION_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  // All or nothing: a half-filled cache would open some labs offline and not others.
  // Unhashed files (index.html, manifest, icons) bypass the HTTP cache so a redeploy within
  // GitHub Pages' 10-minute max-age window never stores stale HTML in the new cache.
  const requests = FILES.map(
    (file) => new Request(file, file.startsWith('assets/') ? undefined : { cache: 'reload' }),
  );
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(requests))
      .catch(async (err) => {
        await caches.delete(CACHE);
        throw err;
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // caches.keys() lists caches in the order they were created, so the last are the newest
      const older = (await caches.keys()).filter((key) => key.startsWith(PREFIX) && key !== CACHE);
      const drop = older.slice(0, Math.max(0, older.length - (KEEP - 1)));
      await Promise.all(drop.map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

/**
 * A stored response from a `physlab-*` cache, newest build first (so other GitHub Pages repos
 * sharing `username.github.io` are never read, and newer builds win over older ones).
 * ignoreVary is required because Vite's <script type="module" crossorigin> and <link crossorigin>
 * send an Origin header while install's precache fetch does not, and CORS-enabled static hosts
 * (Vite preview, CDNs) set `Vary: Origin`.
 */
async function stored(request) {
  const opts = { ignoreVary: true };
  const current = await caches.open(CACHE);
  const hit = await current.match(request, opts);
  if (hit) return hit;
  const older = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE).reverse();
  for (const key of older) {
    const prev = await (await caches.open(key)).match(request, opts);
    if (prev) return prev;
  }
  return undefined;
}

/** Browsers reject a cached Response with redirected=true on navigation requests (redirect='manual'). */
function cleanNavigation(res) {
  if (!res || !res.redirected) return res;
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // Every route is index.html at the scope root (the router lives in the URL's hash)
    const page = new URL('./', self.registration.scope).href;
    const cachedPage = () => stored(page).then(cleanNavigation);
    event.respondWith(
      (async () => {
        let timer;
        const net = fetch(request);
        const fresh = net.then((res) => {
          if (res.ok || res.type === 'opaqueredirect') return res;
          throw new Error(`HTTP ${res.status}`);
        });
        fresh.catch(() => {}); // handled below; a late failure after the stored page won is fine
        // A network that hangs (school Wi-Fi) shouldn't hold the page: after 3 s, the stored one
        const slow = new Promise((resolve) => {
          timer = setTimeout(resolve, NAVIGATION_TIMEOUT_MS);
        }).then(cachedPage);
        try {
          return (await Promise.race([fresh, slow])) ?? (await fresh);
        } catch {
          return (await cachedPage()) ?? (await net.catch(() => Response.error()));
        } finally {
          clearTimeout(timer);
        }
      })(),
    );
    return;
  }
  event.respondWith(stored(request).then((hit) => hit ?? fetch(request)));
});
