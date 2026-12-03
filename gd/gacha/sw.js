const shell = "gd-gacha-shell-16"
const root = new URL("./", self.location.href)
const files = [
  "index.html", "style.css", "panel.svg", "logo.svg", "cardback.svg", "app.js", "offline.js", "collection.js",
  "../src/global.css", "../src/lettering.css", "../src/lettering.js",
  "../src/theme.css", "../src/controls.css", "../src/buttonmotion.js",
  "../assets/fonts/oxygene.woff2", "../assets/fonts/oxygenelegacy.woff2",
  "../assets/fonts/aller.woff2", "../assets/fonts/allerbold.woff2",
  "../assets/fonts/alleritalic.woff2", "../assets/fonts/pusab.woff2",
  "../assets/svgs/textfilters.svg", "../assets/svgs/panel.svg",
  "../assets/svgs/button.svg", "../assets/svgs/groove.svg", "../assets/svgs/fill.svg",
  "../assets/images/favicons/gd.png", "../assets/cursors/gd.cur", "../assets/cursors/gd2.cur",
  ...[
    "arrow", "star", "star-off", "pack", "demon",
    "demon-easy", "demon-medium", "demon-hard", "demon-insane", "demon-extreme",
    "auto", "easy", "normal", "hard", "harder", "insane", "unrated",
    "featured", "epic", "legendary", "mythic", "platformer"
  ].map(name => "assets/" + name + ".webp"),
  ...[
    "aredl", "pointercrate", "gdrateplus", "global-demonlist", "nerfed-demons",
    "demon-ladder", "nine-circles", "19gdps", "pemonlist", "impossible-levels", "silent-levels", "level-thumbnails"
  ].map(name => "assets/lists/" + name + ".webp")
].map(file => new URL(file, root).href)
const shellfiles = new Set(files)
const page = files[0]

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(shell)
    await cache.addAll(files.map(file => new Request(file, {cache: "reload"})))
  })())
})

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("gd-gacha-shell-") && name !== shell) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url)
  if (event.request.method !== "GET" || url.origin !== root.origin) return
  const navigation = event.request.mode === "navigate" &&
    [root.pathname, root.pathname.slice(0, -1), new URL(page).pathname].includes(url.pathname)
  url.search = ""
  if (!navigation && !shellfiles.has(url.href)) return
  event.respondWith((async () => {
    const cache = await caches.open(shell)
    return await cache.match(navigation ? page : url.href) || fetch(event.request)
  })())
})
