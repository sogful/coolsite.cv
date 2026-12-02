const store = "cards"

function requestresult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function opencollection() {
  const request = indexedDB.open("gd-gacha", 1)
  request.onupgradeneeded = () => request.result.createObjectStore(store, {keyPath: "key"})
  return requestresult(request)
}

export async function readcollection(db) {
  const records = await requestresult(db.transaction(store).objectStore(store).getAll())
  return new Map(records.map(record => [record.key, record]))
}

function modify(db, keys, change) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, "readwrite")
    const records = transaction.objectStore(store)
    const results = new Map()
    for (const key of keys) {
      const request = records.get(key)
      request.onsuccess = () => {
        const value = request.result ?? {key, count: 0, foil: 0, last: 0, favorite: false}
        change(value)
        records.put(value)
        results.set(key, value)
      }
    }
    transaction.oncomplete = () => resolve(results)
    transaction.onabort = () => reject(transaction.error ?? new Error("could not save the collection"))
  })
}

export function recordpull(db, pulls) {
  const time = Date.now()
  const bykey = new Map()
  for (const pull of pulls) {
    if (!bykey.has(pull.card.key)) bykey.set(pull.card.key, [])
    bykey.get(pull.card.key).push(pull)
  }
  const added = new Set()
  return modify(db, bykey.keys(), value => {
    if (!value.count) added.add(value.key)
    const draws = bykey.get(value.key)
    value.count += draws.length
    value.foil += draws.filter(draw => draw.foil).length
    value.last = time
    value.card = draws[0].card
  }).then(records => ({records, added}))
}

export function togglefavorite(db, card) {
  return modify(db, [card.key], value => {
    value.favorite = !value.favorite
    value.card = card
  })
}
