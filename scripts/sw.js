/// <reference lib="webworker" />
const prefix = 'mneme-shell-'
const version = prefix + 'BUILD_ID'
self.addEventListener('install', /** @param {ExtendableEvent} event */ (event) =>
  event.waitUntil(
    (async () => {
      const assets = ASSETS
      const fonts = ['dm-sans/DMSans', 'lora/Lora'].flatMap(/** @param {string} name */ (name) =>
        ['400Regular', '700Bold'].flatMap(/** @param {string} w */ (w) =>
          ['', '_Italic'].map(/** @param {string} i */ (i) => '/fonts/' + name + '_' + w + i + '.ttf'),
        ),
      )
      await (
        await caches.open(version)
      ).addAll([
        '/',
        '/mneme-mark.svg',
        '/alpine-lake.png',
        '/192.png',
        '/512.png',
        '/manifest.webmanifest',
        ...fonts,
        ...assets.map(/** @param {string} a */ (a) => '/' + a),
      ])
    })(),
  ),
)
self.addEventListener('activate', /** @param {ExtendableEvent} e */ (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== version) await caches.delete(key)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', /** @param {FetchEvent} event */ (event) => {
  const r = event.request,
    url = new URL(r.url)
  if (
    r.method !== 'GET' ||
    url.origin !== location.origin ||
    r.headers.has('authorization') ||
    /^\/(api|\.netlify)\//.test(url.pathname)
  )
    return
  event.respondWith(
    (async () =>
      (await (
        await caches.open(version)
      ).match(r.mode === 'navigate' ? '/' : r, { ignoreVary: true })) || fetch(r))(),
  )
})
