const directory = new URL("data/", import.meta.url)
const remote = new URL("manifest.json", directory)
const active = new URL(".installed.json", directory)
const previous = new URL(".previous.json", directory)
const cachename = "gd-gacha-data-1"
const images = new Map()
const decoder = new TextDecoder()

function asseturl(path) {
  const url = new URL(path, directory)
  if (!url.href.startsWith(directory.href) || !url.pathname.endsWith(".gz") || url.search || url.hash) {
    throw new Error("invalid catalog asset")
  }
  return url
}

function check(manifest) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.cards) || !manifest.cards.length ||
    !Array.isArray(manifest.thumbs) || !Array.isArray(manifest.packs) ||
    (manifest.thumbbits != null && ![4, 5, 8].includes(manifest.thumbbits))) {
    throw new Error("the catalog manifest is invalid")
  }
  const files = [...manifest.cards, ...manifest.thumbs]
  if (files.some(item => typeof item.path !== "string" || !Number.isSafeInteger(item.bytes) || item.bytes <= 0)) {
    throw new Error("the catalog manifest has invalid files")
  }
  files.forEach(item => asseturl(item.path))
  return manifest
}

async function installed(cache, url = active) {
  const existing = await cache.match(url)
  return existing ? check(await existing.json()) : null
}

function same(left, right) {
  return left && JSON.stringify(left) === JSON.stringify(right)
}

async function timedfetch(url, timeout) {
  return fetch(url, {cache: "no-store", signal: AbortSignal.timeout(timeout)})
}

async function filebody(response, item, transferred) {
  if (!response?.ok) throw new Error("an offline file could not be downloaded")
  const reader = response.body.getReader()
  const bytes = new Uint8Array(item.bytes)
  let offset = 0
  try {
    while (true) {
      const {value, done} = await reader.read()
      if (done) break
      if (offset + value.length > bytes.length) {
        await reader.cancel()
        throw new Error("an offline file exceeded its expected size")
      }
      bytes.set(value, offset)
      offset += value.length
      transferred(value.length)
    }
  } finally {
    reader.releaseLock()
  }
  if (offset !== bytes.length || bytes[0] !== 31 || bytes[1] !== 139) {
    throw new Error("an offline file is incomplete")
  }
  const expected = item.path.match(/-([a-f0-9]{20})(?:\.[a-z]+)?\.gz$/)?.[1]
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  const actual = Array.from(hash.subarray(0, 10), byte => byte.toString(16).padStart(2, "0")).join("")
  if (actual !== expected) throw new Error("an offline file failed its integrity check")
  return bytes
}

async function uncompress(response) {
  if (!response?.ok) throw new Error("a saved offline file is missing")
  return new Response(response.body.pipeThrough(new DecompressionStream("gzip")))
}

async function download(cache, items, label, progress) {
  const stored = new Set((await cache.keys()).map(key => key.url))
  items = items.filter(item => !stored.has(asseturl(item.path).href))
  if (!items.length) return
  let next = 0
  let bytes = 0
  let failure
  const total = items.reduce((sum, item) => sum + item.bytes, 0)
  progress(label, 0, total)
  async function transfer() {
    while (!failure && next < items.length) {
      const item = items[next++]
      try {
        const url = asseturl(item.path)
        const file = await filebody(await timedfetch(url, 120000), item, size => {
          bytes += size
          progress(label, bytes, total)
        })
        await cache.put(url, new Response(file))
      } catch (error) {
        failure = error
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(5, items.length)}, transfer))
  if (failure) throw failure
}

async function complete(cache, manifest) {
  if (!manifest) return false
  const stored = new Set((await cache.keys()).map(key => key.url))
  return [...manifest.cards, ...manifest.thumbs].every(item => stored.has(asseturl(item.path).href))
}

async function update(cache, progress) {
  progress("checking for updates")
  const old = await installed(cache)
  const response = await timedfetch(remote, 10000)
  if (!response.ok) throw new Error("the level catalog is unavailable")
  const manifest = check(await response.json())
  if (same(old, manifest) && await complete(cache, old)) return old

  await download(cache, manifest.cards, "downloading level data", progress)
  await download(cache, manifest.thumbs, "saving thumbnails for offline play", progress)
  progress("verifying level data")
  await readcards(cache, manifest)
  progress("saving the offline catalog")
  if (await complete(cache, old) && !same(old, manifest)) await cache.put(previous, Response.json(old))
  await cache.put(active, Response.json(manifest))

  const keep = new Set([active.href, previous.href])
  for (const snapshot of [manifest, await installed(cache, previous)].filter(Boolean)) {
    for (const item of [...snapshot.cards, ...snapshot.thumbs]) keep.add(asseturl(item.path).href)
  }
  for (const key of await cache.keys()) {
    if (!keep.has(key.url)) await cache.delete(key)
  }
  return manifest
}

async function readcards(cache, manifest) {
  const chunks = await Promise.all(manifest.cards.map(async item =>
    (await uncompress(await cache.match(asseturl(item.path)))).json()
  ))
  const cards = chunks.flat()
  if (!cards.length || (manifest.counts?.cards != null && cards.length !== manifest.counts.cards)) {
    throw new Error("the saved level catalog is incomplete")
  }
  return cards
}

export async function catalog(progress) {
  if (!("serviceWorker" in navigator) || !("caches" in window) || !("DecompressionStream" in window)) {
    throw new Error("offline play needs a current browser and a secure connection")
  }
  progress("starting the service worker")
  await navigator.serviceWorker.register(new URL("sw.js", import.meta.url), {updateViaCache: "none"})
  let timer
  try {
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("the service worker could not start")), 90000)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
  progress("checking saved level data")
  const cache = await caches.open(cachename)
  const refresh = callback => navigator.locks
    ? navigator.locks.request(cachename, () => update(cache, callback))
    : update(cache, callback)
  let manifest = await installed(cache)
  if (!await complete(cache, manifest)) {
    const backup = await installed(cache, previous)
    manifest = await complete(cache, backup) ? backup : await refresh(progress)
  }
  progress("loading saved levels")
  const cards = await readcards(cache, manifest)

  return {
    cards, manifest,
    refresh: callback => refresh(callback).then(latest => !same(latest, manifest)),
    buckets: new Map(manifest.thumbs.map(item => [item.bucket, item])),
    cache
  }
}

/*//////////////////////////////////////////////////////////////////////*/

function bucket(key, bits) {
  let hash = 2166136261
  for (const byte of new TextEncoder().encode(key)) hash = Math.imul(hash ^ byte, 16777619)
  return (hash >>> (32 - bits)).toString(16).padStart(2, "0")
}

async function imagechunk(cache, item) {
  const url = asseturl(item.path)
  const response = await uncompress(await cache.match(url))
  const blob = await response.blob()
  const size = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0, true)
  const index = JSON.parse(decoder.decode(await blob.slice(4, size + 4).arrayBuffer()))
  return {blob, index, start: size + 4}
}

export async function thumbnail(data, key) {
  const item = data.buckets.get(bucket(key, data.manifest.thumbbits ?? 8))
  if (!item) return null
  let pending = images.get(item.path)
  images.delete(item.path)
  if (!pending) pending = imagechunk(data.cache, item)
  images.set(item.path, pending)
  if (images.size > 5) images.delete(images.keys().next().value)
  const {blob, index, start} = await pending
  if (!Object.hasOwn(index, key)) return null
  const [offset, length] = index[key]
  return blob.slice(start + offset, start + offset + length, "image/webp")
}
