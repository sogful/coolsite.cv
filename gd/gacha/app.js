import {catalog, thumbnail} from "./offline.js"
import {opencollection, readcollection, recordpull, togglefavorite} from "./collection.js"

const select = name => document.querySelector("." + name)
const format = new Intl.NumberFormat()
const perpage = 40
const titles = new Map([
  ["demon-easy", "easy demon"], ["demon-medium", "medium demon"],
  ["demon-hard", "hard demon"], ["demon-insane", "insane demon"],
  ["demon-extreme", "extreme demon"], ["demon-unknown", "demon"],
  ["demon-impossible", "impossible demon"], ["auto", "auto"],
  ["easy", "easy"], ["normal", "normal"], ["hard", "hard"],
  ["harder", "harder"], ["insane", "insane"], ["unrated", "unrated"]
])
const pooltitles = [
  ["all", "all levels"], ["demons", "all demons"],
  ...[...titles].map(([id, name]) => ["difficulty-" + id, name]),
  ["platformer", "platformer demons"], ["featured", "featured levels"],
  ["epic", "epic levels"], ["legendary", "legendary levels"], ["mythic", "mythic levels"]
]
const custompacks = new Map(pooltitles)
const pools = new Map()
const metadata = new Map()
const currentkeys = new Set()
let database
let collection = new Map()
let data
let page = 0
let selected
let refreshing = false
let updated = false
let opening = false
let favoriting = false

/*//////////////////////////////////////////////////////////////////////*/

function message(text, value, total) {
  const progress = select("loadprogress")
  select("progresslabel").hidden = !total
  select("loadstatus").textContent = text + (total ? " · " + size(value) + " / " + size(total) : "…")
  if (total) {
    progress.max = total
    progress.value = value
  }
}

function size(bytes) {
  return (bytes / 1e6).toFixed(1) + "mb"
}

function connection() {
  select("offlinestate").textContent = updated ? "update ready · reload to use it" :
    navigator.onLine ? "ready for offline play" : "offline · using saved levels"
}

async function refresh() {
  if (!data || refreshing || updated || !navigator.onLine) return
  refreshing = true
  try {
    updated = await data.refresh((label, value, total) => {
      select("offlinestate").textContent = total ? label + " · " + Math.floor(value / total * 100) + "%" : label
    })
  } catch {
    connection()
    if (navigator.onLine) select("offlinestate").textContent = "using saved levels · update unavailable"
    return
  } finally {
    refreshing = false
  }
  connection()
}

function node(tag, classname, value) {
  const element = document.createElement(tag)
  if (classname) element.className = classname
  if (value != null) element.textContent = value
  return element
}

function installpacks() {
  for (const [id, name] of pooltitles) {
    pools.set(id, [])
    metadata.set(id, name)
  }
  for (const pack of data.manifest.packs) {
    if (custompacks.has(pack.id)) continue
    pools.set(pack.id, [])
    metadata.set(pack.id, pack.name)
  }
  for (const card of data.cards) {
    currentkeys.add(card.key)
    pools.get("all").push(card)
    if (card.difficulty?.startsWith("demon-")) pools.get("demons").push(card)
    pools.get("difficulty-" + card.difficulty)?.push(card)
    if (card.mode === "platformer" && card.difficulty?.startsWith("demon-")) pools.get("platformer").push(card)
    if (card.featured || (card.feature && card.feature !== "rated")) pools.get("featured").push(card)
    if (["epic", "legendary", "mythic"].includes(card.feature)) pools.get(card.feature).push(card)
    for (const {id} of card.packs) {
      if (!custompacks.has(id)) pools.get(id)?.push(card)
    }
  }
  for (const control of [select("packselect"), select("collectionpack")]) {
    const groups = new Map()
    control.replaceChildren()
    for (const [id, deck] of pools) {
      if (!deck.length) continue
      const pack = data.manifest.packs.find(entry => entry.id === id)
      const label = custompacks.has(id) ? "difficulty and rating" : pack?.group ?? "list packs"
      if (!groups.has(label)) {
        const group = node("optgroup")
        group.label = label
        groups.set(label, group)
        control.append(group)
      }
      const option = node("option", "", metadata.get(id) + " · " + format.format(deck.length))
      option.value = id
      groups.get(label).append(option)
    }
  }
  poolnote()
}

function poolnote() {
  const deck = pools.get(select("packselect").value)
  select("poolnote").textContent = format.format(deck.length) + " cards in this pack pool · 1 in 20 foil chance per card"
}

/*//////////////////////////////////////////////////////////////////////*/

function observe(element, key) {
  observer.observe(element)
  element.dataset.key = key
}

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    observer.unobserve(entry.target)
    void showart(entry.target)
  }
}, {rootMargin: "160px"})

async function showart(art) {
  try {
    const image = await thumbnail(data, art.dataset.key)
    if (!image || !art.isConnected) return
    const url = URL.createObjectURL(image)
    const img = node("img")
    img.alt = ""
    img.decoding = "async"
    img.onload = img.onerror = () => URL.revokeObjectURL(url)
    img.src = url
    art.append(img)
  } catch {
    art.textContent = "thumbnail unavailable"
  }
}

function cardelement(card, draw, order, passive = false) {
  const saved = collection.get(card.key)
  const element = node(passive ? "div" : "button", "card")
  element.dataset.difficulty = card.difficulty
  if (!passive) {
    element.type = "button"
    element.addEventListener("click", () => details(card))
  }
  if (draw ? draw.foil : saved?.foil) element.dataset.foil = ""
  if (!draw && !saved?.count && !passive) element.dataset.missing = ""
  if (draw) element.style.setProperty("--order", order)

  const art = node("span", "cardart", "no thumbnail")
  const body = node("span", "cardbody")
  body.append(node("span", "cardname", card.name))
  if (card.creator) body.append(node("span", "cardcreator", "by " + card.creator))
  const type = titles.get(card.difficulty) ?? "list level"
  body.append(node("span", "cardtype", card.mode === "platformer" ? type + " · platformer" : type))
  element.append(art, body)

  const tag = draw ? [draw.foil && "foil", draw.first && "new"].filter(Boolean).join(" · ") :
    saved?.count ? "×" + format.format(saved.count) + (saved.foil ? " · foil" : "") : ""
  if (tag) element.append(node("span", "cardtag", tag))
  observe(art, card.key)
  return element
}

function releaseimages(container) {
  for (const art of container.querySelectorAll(".cardart")) observer.unobserve(art)
}

/*//////////////////////////////////////////////////////////////////////*/

function randomint(max) {
  const range = 2 ** 32
  const bound = range - range % max
  const sample = new Uint32Array(1)
  do { crypto.getRandomValues(sample) } while (sample[0] >= bound)
  return sample[0] % max
}

function drawpack(deck) {
  const keys = new Set()
  return Array.from({length: 5}, () => {
    if (keys.size === deck.length) keys.clear()
    let index
    do { index = randomint(deck.length) } while (keys.has(index))
    keys.add(index)
    return {card: deck[index], foil: randomint(20) === 0}
  })
}

function merge(records) {
  for (const [key, value] of records) collection.set(key, value)
}

async function openpack() {
  if (opening) return
  const button = select("openpack")
  const status = select("pullstatus")
  opening = true
  button.disabled = true
  try {
    const draws = drawpack(pools.get(select("packselect").value))
    const {records, added} = await recordpull(database, draws)
    merge(records)
    const grid = select("pullgrid")
    releaseimages(grid)
    grid.replaceChildren(...draws.map((draw, order) => {
      draw.first = added.delete(draw.card.key)
      return cardelement(draw.card, draw, order)
    }))
    select("emptyreveal").hidden = true
    const newly = draws.filter(draw => draw.first).length
    const foil = draws.filter(draw => draw.foil).length
    status.replaceChildren(newly + " new · " + foil + " foil" + (foil === 1 ? "" : "s"),
      node("span", "accessible", " · " + draws.map(draw => draw.card.name).join(", ")))
  } catch {
    status.textContent = "could not save this pack. try again."
  } finally {
    opening = false
    button.disabled = false
  }
}

function rank(card, id) {
  return card.packs.find(pack => pack.id === id)?.rank ?? Infinity
}

function showcollection() {
  const id = select("collectionpack").value
  const deck = id === "all" ? pools.get(id).concat(
    [...collection.values()].filter(record => record.card && !currentkeys.has(record.key) &&
      (record.count || record.favorite)).map(record => record.card)
  ) : pools.get(id)
  const filter = select("cardfilter").value
  const sort = select("cardsort").value
  const query = select("cardsearch").value.trim().toLocaleLowerCase()
  const cards = deck.filter(card => {
    const count = collection.get(card.key)
    if ((filter === "owned" && !count?.count) || (filter === "missing" && count?.count) ||
      (filter === "foil" && !count?.foil) || (filter === "favorites" && !count?.favorite)) return false
    return !query || [card.name, card.creator, card.levelid].some(value =>
      String(value ?? "").toLocaleLowerCase().includes(query))
  })
  cards.sort((left, right) => {
    const a = collection.get(left.key)
    const b = collection.get(right.key)
    let priority = 0
    if (sort === "rank") priority = rank(left, id) - rank(right, id)
    if (sort === "recent") priority = (b?.last ?? 0) - (a?.last ?? 0)
    if (sort === "count") priority = (b?.count ?? 0) - (a?.count ?? 0)
    return priority || left.name.localeCompare(right.name)
  })
  const owned = deck.filter(card => collection.get(card.key)?.count).length
  const pages = Math.max(1, Math.ceil(cards.length / perpage))
  page = Math.min(page, pages - 1)
  const grid = select("collectiongrid")
  releaseimages(grid)
  grid.replaceChildren(...cards.slice(page * perpage, (page + 1) * perpage).map(card => cardelement(card)))
  select("collectionstatus").textContent = format.format(owned) + " / " + format.format(deck.length) +
    " collected · " + (cards.length ? format.format(cards.length) + " shown by filter" : "no matching cards")
  select("pages").hidden = pages < 2
  select("pagenumber").textContent = (page + 1) + " / " + pages
  select("prevpage").disabled = page === 0
  select("nextpage").disabled = page >= pages - 1
}

function details(card) {
  selected = card
  const dialog = select("carddialog")
  const body = select("dialogbody")
  const saved = collection.get(card.key)
  const ranks = node("ul")
  for (const {id, rank} of card.packs) {
    if (metadata.has(id)) ranks.append(node("li", "", metadata.get(id) + (rank != null ? " · #" + rank : "")))
  }
  releaseimages(body)
  body.replaceChildren(cardelement(card, null, 0, true))
  if (!currentkeys.has(card.key)) body.append(node("p", "", "retired card"))
  if (card.levelid != null) {
    body.append(node("p", "", (card.server === "19gdps" ? "1.9 GDPS id " : "level id ") + card.levelid))
  }
  body.append(node("p", "", format.format(saved?.count ?? 0) + " owned · " + format.format(saved?.foil ?? 0) + " foil"))
  if (ranks.childElementCount) body.append(ranks)
  select("favorite").textContent = saved?.favorite ? "remove favorite" : "add favorite"
  if (!dialog.open) dialog.showModal()
}

function view(collectionview) {
  select("viewpacks").setAttribute("aria-pressed", String(!collectionview))
  select("viewcollection").setAttribute("aria-pressed", String(collectionview))
  select("packsview").hidden = collectionview
  select("collectionview").hidden = !collectionview
  if (collectionview) showcollection()
}

async function start() {
  select("loadretry").hidden = true
  select("loadtitle").textContent = "setting up offline play"
  try {
    data = await catalog(message)
    database ??= await opencollection()
    collection = await readcollection(database)
    installpacks()
    select("loader").hidden = true
    select("game").hidden = false
    connection()
    void refresh()
  } catch (error) {
    select("loadtitle").textContent = "could not start gd gacha"
    select("loadstatus").textContent = error.message + "."
    select("progresslabel").hidden = true
    select("loadretry").hidden = false
  }
}

/*//////////////////////////////////////////////////////////////////////*/

select("packselect").addEventListener("change", poolnote)
select("openpack").addEventListener("click", openpack)
select("viewpacks").addEventListener("click", () => view(false))
select("viewcollection").addEventListener("click", () => view(true))
select("loadretry").addEventListener("click", start)
for (const name of ["cardsearch", "cardfilter", "collectionpack", "cardsort"]) {
  select(name).addEventListener("input", () => {
    page = 0
    showcollection()
  })
}
for (const [name, amount] of [["prevpage", -1], ["nextpage", 1]]) {
  select(name).addEventListener("click", () => {
    page += amount
    showcollection()
    select("collectionstatus").scrollIntoView({block: "nearest"})
  })
}
select("favorite").addEventListener("click", async () => {
  if (favoriting || !selected) return
  favoriting = true
  const card = selected
  try {
    merge(await togglefavorite(database, card))
    if (select("carddialog").open && selected === card) details(card)
    if (!select("collectionview").hidden) showcollection()
  } catch {
    select("favorite").textContent = "retry favorite"
  } finally {
    favoriting = false
  }
})
window.addEventListener("offline", () => { if (data) connection() })
window.addEventListener("online", () => { if (data) { connection(); void refresh() } })
window.addEventListener("pageshow", async event => {
  if (!event.persisted || !database) return
  collection = await readcollection(database)
  if (!select("collectionview").hidden) showcollection()
  void refresh()
})
void start()
