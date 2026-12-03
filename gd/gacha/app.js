import {catalog, thumbnail} from "./offline.js"
import {opencollection, readcollection, recordpull, togglefavorite} from "./collection.js"

const select = name => document.querySelector("." + name)
const format = new Intl.NumberFormat()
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
const primary = new Map([["all", "all levels"], ["difficulty", "difficulties"], ["rating", "rating types"], ["lists", "level lists"]])
const pools = new Map()
const metadata = new Map()
const currentkeys = new Set()
const groups = new Map()
const categories = {packs: {group: "all", pack: "all"}, collection: {group: "all", pack: "all"}}
let database
let collection = new Map()
let data
let mode = "packs"
let index = 0
let selected
let checking
let loading = true
let updated = false
let opening = false
let favoriting = false
let draws = []
let matches = []
let owned = 0
let progressframe
let progressinfo

/*//////////////////////////////////////////////////////////////////////*/

function node(tag, classname, value) {
  const element = document.createElement(tag)
  if (classname) element.className = classname
  if (value != null) element.textContent = value
  return element
}

function sprite(name, classname) {
  const image = node("img", classname)
  image.alt = ""
  image.src = "assets/" + name + ".webp"
  return image
}

function listicon(id) {
  const family = {
    arepl: "aredl", "future-demons": "global-demonlist", "platformer-ladder": "demon-ladder"
  }[id] ?? (id.startsWith("nine-circles-") ? "nine-circles" : id)
  return sprite("lists/" + family, "listicon")
}

function packlabel(id, label) {
  return custompacks.has(id) ? [label] : [listicon(id), label]
}

function gold(label, value) {
  if (label.dataset.text === value) return
  if (window.setgoldtext) window.setgoldtext(label, value)
  else label.textContent = value
}

function size(bytes) {
  return (bytes / 1e6).toFixed(1) + "mb"
}

function renderprogress() {
  progressframe = undefined
  if (!progressinfo) return
  const {text, value, total} = progressinfo
  const track = select("gachaprogress")
  track.classList.toggle("working", !total)
  gold(select("loadstatus").querySelector("gold"), text)
  if (!total) {
    track.removeAttribute("aria-valuenow")
    track.setAttribute("aria-valuetext", text)
    return
  }

  const downloaded = select("loadedsize")
  const filesize = select("totalsize")
  downloaded.textContent = size(value)
  filesize.textContent = size(total)
  const fraction = Math.min(1, value / total)
  const percent = Math.round(fraction * 100)
  const width = track.clientWidth
  const left = Math.max(0, Math.min(width - downloaded.offsetWidth, width * fraction - downloaded.offsetWidth / 2))
  const fill = percent >= 98 ? 1 : fraction
  track.style.setProperty("--gdprogress", fill * 100 + "%")
  track.style.setProperty("--downloadpin", left + "px")
  track.style.setProperty("--totalopacity", String(Math.min(1, Math.max(0, (fraction - .62) / .28))))
  track.setAttribute("aria-valuenow", String(percent))
  track.setAttribute("aria-valuetext", text + " " + size(value) + " of " + size(total))
}

function message(text, value = 0, total = 0) {
  const phasechanged = progressinfo?.text !== text
  const reachedend = total && value / total >= .975 && progressinfo?.value / total < .975
  progressinfo = {text, value, total}
  if (phasechanged || reachedend) {
    if (progressframe != null) cancelAnimationFrame(progressframe)
    renderprogress()
    return
  }
  if (progressframe == null) progressframe = requestAnimationFrame(renderprogress)
}

new ResizeObserver(() => {
  if (loading && !select("gachaprogress").hidden && progressframe == null) {
    progressframe = requestAnimationFrame(renderprogress)
  }
}).observe(select("loader"))

function connection(note) {
  select("offlinestate").textContent = note ??
    (navigator.onLine ? (updated ? "update ready" : "") : "offline")
}

function checkremote() {
  checking ??= data.refresh((text, value, total) => {
    if (loading) message(text, value, total)
    else connection(total ? text + " · " + Math.floor(value / total * 100) + "%" : text)
  }).finally(() => { checking = undefined })
  return checking
}

async function refresh() {
  if (!data || checking || loading || updated || !navigator.onLine) return
  try {
    updated = await checkremote()
    connection()
  } catch {
    connection(navigator.onLine ? "using saved data" : "offline")
  }
}

function setloading(value) {
  loading = value
  select("gachacenter").classList.toggle("isloading", value)
  select("loader").hidden = !value
  select("game").hidden = value
  select("openrefresh").disabled = value || opening
  select("loaderror").hidden = true
  select("loadretry").hidden = true
}

function showdialog(dialog) {
  if (window.gdshowdialog) window.gdshowdialog(dialog)
  else dialog.showModal()
}

async function start() {
  setloading(true)
  try {
    data = await catalog(message)
    message("opening your collection")
    database ??= await opencollection()
    message("restoring your collection")
    collection = await readcollection(database)
    message("preparing packs")
    installpacks()
    setloading(false)
    connection()
    void refresh()
  } catch (error) {
    message("could not start gd gacha")
    select("loaderror").textContent = error.message + "."
    select("loaderror").hidden = false
    select("loadretry").hidden = false
  }
}

async function manualrefresh() {
  if (loading || opening) return
  select("refreshdialog").close()
  setloading(true)
  message("checking level data")
  const visible = new Promise(resolve => setTimeout(resolve, 420))
  let note
  try {
    if (navigator.onLine) {
      if (await checkremote()) {
        data = await catalog(message)
        installpacks()
      }
      updated = false
      note = "data up to date"
    }
  } catch {
    note = "using saved data"
  } finally {
    await visible
    setloading(false)
    connection(note)
    select("openrefresh").focus()
  }
}

/*//////////////////////////////////////////////////////////////////////*/

function installpacks() {
  pools.clear()
  metadata.clear()
  currentkeys.clear()
  groups.clear()
  for (const id of primary.keys()) groups.set(id, [])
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

  for (const [id, deck] of pools) {
    if (id !== "all" && deck.length < 50) continue
    const group = id === "all" ? "all" :
      id.startsWith("difficulty-") || id === "demons" || id === "platformer" ? "difficulty" :
      custompacks.has(id) ? "rating" : "lists"
    groups.get(group).push(id)
  }
  for (const state of Object.values(categories)) {
    if (!groups.get(state.group).length) state.group = "all"
    if (!groups.get(state.group).includes(state.pack)) state.pack = groups.get(state.group)[0]
  }
  select("catalogcount").textContent = format.format(data.cards.length) + " cards"
  redraw()
}

function changeview(next) {
  if (next === mode) return
  mode = next
  closepicker()
  index = 0
  select("viewpacks").setAttribute("aria-pressed", String(mode === "packs"))
  select("viewcollection").setAttribute("aria-pressed", String(mode === "collection"))
  select("collectioncontrols").hidden = mode !== "collection"
  select("openpack").hidden = mode !== "packs"
  redraw()
}

function changepack(pack) {
  categories[mode].pack = pack
  index = 0
  if (mode === "packs") draws = []
  closepicker()
  redraw()
}

function stepcategory(amount) {
  const ids = [...groups.keys()].filter(id => groups.get(id).length)
  const selection = categories[mode]
  const group = ids[(ids.indexOf(selection.group) + amount + ids.length) % ids.length]
  selection.group = group
  changepack(groups.get(group)[0])
}

function closepicker(restore = false) {
  select("categorymenu").hidden = true
  select("categoryselect").setAttribute("aria-expanded", "false")
  if (restore) select("categoryselect").focus()
}

function showpicker() {
  const menu = select("categorymenu")
  if (!menu.hidden) return closepicker()
  menu.hidden = false
  select("categoryselect").setAttribute("aria-expanded", "true")
  menu.querySelector('[aria-pressed="true"]')?.focus()
}

function renderpicker() {
  const {group, pack} = categories[mode]
  const choices = groups.get(group)
  const menu = select("categorymenu")
  gold(select("categoryname").querySelector("gold"), primary.get(group))
  select("packpicker").hidden = group === "all"
  select("chosenpack").replaceChildren(...packlabel(pack, metadata.get(pack)))
  menu.replaceChildren(...choices.map(id => {
    const button = node("button", "packchoice")
    button.type = "button"
    button.setAttribute("aria-pressed", String(id === pack))
    button.append(...packlabel(id, metadata.get(id)))
    button.addEventListener("click", () => {
      changepack(id)
      select("categoryselect").focus()
    })
    return button
  }))
}

function stepcard(amount) {
  const length = mode === "collection" ? matches.length : draws.length
  if (length < 2) return
  index = (index + amount + length) % length
  showcard()
}

/*//////////////////////////////////////////////////////////////////////*/

function iconfor(card) {
  if (card.difficulty === "demon-unknown") return "demon"
  if (card.difficulty === "demon-impossible") return "demon-extreme"
  return titles.has(card.difficulty) ? card.difficulty : "unrated"
}

async function showart(art, key) {
  try {
    const image = await thumbnail(data, key)
    if (!image || !art.isConnected) return
    const url = URL.createObjectURL(image)
    const img = node("img", "levelthumbnail")
    img.alt = ""
    img.decoding = "async"
    img.onload = img.onerror = () => URL.revokeObjectURL(url)
    img.src = url
    art.append(img)
  } catch {
    art.title = "thumbnail unavailable"
  }
}

function cardelement(card, draw, passive = false) {
  const saved = collection.get(card.key)
  const element = node(passive ? "div" : "button", "card")
  element.dataset.difficulty = card.difficulty
  if (!passive) {
    element.type = "button"
    element.addEventListener("click", () => details(card))
  }
  if (draw ? draw.foil : saved?.foil) element.dataset.foil = ""
  if (!draw && !saved?.count && !passive) element.dataset.missing = ""

  const icon = iconfor(card)
  const art = node("span", "cardart")
  art.append(sprite(icon, "cardfallback"))
  const body = node("span", "cardbody")
  body.append(node("span", "cardname", card.name))
  if (card.creator) body.append(node("span", "cardcreator", "by " + card.creator))
  const type = titles.get(card.difficulty) ?? "list level"
  const typebox = node("span", "cardtype")
  typebox.append(sprite(icon, "typeicon"), card.mode === "platformer" ? type + " · platformer" : type)
  if (card.mode === "platformer") typebox.append(sprite("platformer", "typeicon"))
  if (["featured", "epic", "legendary", "mythic"].includes(card.feature)) typebox.append(sprite(card.feature, "typeicon"))
  body.append(typebox)
  element.append(art, body)

  const tag = draw ? [draw.foil && "foil", draw.first && "new"].filter(Boolean).join(" · ") :
    saved?.count ? "×" + format.format(saved.count) + (saved.foil ? " · foil" : "") : ""
  if (tag) element.append(node("span", "cardtag", tag))
  queueMicrotask(() => { if (art.isConnected) void showart(art, card.key) })
  return element
}

function showcard() {
  const collecting = mode === "collection"
  const entries = collecting ? matches : draws
  const card = collecting ? entries[index] : entries[index]?.card
  const display = select("carddisplay")
  const position = select("cardposition")
  if (card) {
    display.replaceChildren(cardelement(card, collecting ? undefined : entries[index]))
    position.textContent = format.format(index + 1) + " / " + format.format(entries.length) +
      (collecting ? " · " + format.format(owned) + " collected" : "")
  } else if (collecting) {
    display.replaceChildren(node("p", "emptycollection", "no matching cards"))
    position.textContent = ""
  } else {
    const back = node("button", "packback")
    back.type = "button"
    const pack = categories.packs.pack
    const name = pack.startsWith("difficulty-") ? iconfor({difficulty: pack.slice(11)}) :
      ["platformer", "featured", "epic", "legendary", "mythic"].includes(pack) ? pack :
      pack === "all" ? "pack" : "demon"
    const image = sprite(name)
    image.alt = "open pack"
    back.append(image)
    back.addEventListener("click", openpack)
    display.replaceChildren(back)
    position.textContent = ""
  }
  select("previouscard").disabled = entries.length < 2
  select("nextcard").disabled = entries.length < 2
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
    let roll
    do { roll = randomint(deck.length) } while (keys.has(roll))
    keys.add(roll)
    return {card: deck[roll], foil: randomint(20) === 0}
  })
}

function merge(records) {
  for (const [key, value] of records) collection.set(key, value)
}

async function openpack() {
  if (opening || loading) return
  const button = select("openpack")
  const status = select("pullstatus")
  const category = categories.packs.pack
  opening = true
  button.disabled = true
  select("openrefresh").disabled = true
  try {
    const result = drawpack(pools.get(category))
    const {records, added} = await recordpull(database, result)
    merge(records)
    for (const draw of result) draw.first = added.delete(draw.card.key)
    if (category === categories.packs.pack) {
      draws = result
      if (mode === "packs") {
        index = 0
        showcard()
      }
    }
    if (mode === "collection") redraw(matches[index]?.key)
    status.classList.add("accessible")
    status.textContent = result.map(draw => draw.card.name).join(", ")
  } catch {
    status.classList.remove("accessible")
    status.textContent = "could not save this pack. try again."
  } finally {
    opening = false
    button.disabled = false
    select("openrefresh").disabled = loading
  }
}

function rank(card, id) {
  return card.packs.find(pack => pack.id === id)?.rank ?? Infinity
}

function searchcollection(preferred) {
  const id = categories.collection.pack
  const deck = id === "all" ? pools.get(id).concat(
    [...collection.values()].filter(record => record.card && !currentkeys.has(record.key) &&
      (record.count || record.favorite)).map(record => record.card)
  ) : pools.get(id)
  const filter = select("cardfilter").value
  const sort = select("cardsort").value
  const query = select("cardsearch").value.trim().toLocaleLowerCase()
  owned = 0
  matches = deck.filter(card => {
    const count = collection.get(card.key)
    if (count?.count) owned++
    if ((filter === "owned" && !count?.count) || (filter === "missing" && count?.count) ||
      (filter === "foil" && !count?.foil) || (filter === "favorites" && !count?.favorite)) return false
    return !query || [card.name, card.creator, card.levelid].some(value =>
      String(value ?? "").toLocaleLowerCase().includes(query))
  })
  matches.sort((left, right) => {
    const a = collection.get(left.key)
    const b = collection.get(right.key)
    let priority = 0
    if (sort === "rank") priority = rank(left, id) - rank(right, id)
    if (sort === "recent") priority = (b?.last ?? 0) - (a?.last ?? 0)
    if (sort === "count") priority = (b?.count ?? 0) - (a?.count ?? 0)
    return priority || left.name.localeCompare(right.name)
  })
  if (preferred) index = Math.max(0, matches.findIndex(card => card.key === preferred))
  index = Math.max(0, Math.min(index, matches.length - 1))
}

function redraw(preferred) {
  renderpicker()
  if (mode === "collection") searchcollection(preferred)
  showcard()
}

function details(card) {
  selected = card
  const dialog = select("carddialog")
  const body = select("dialogbody")
  const saved = collection.get(card.key)
  const ranks = node("ul", "cardranks")
  for (const {id, rank} of card.packs) {
    if (!metadata.has(id)) continue
    const entry = node("li")
    entry.append(...packlabel(id, metadata.get(id) + (rank != null ? " · #" + rank : "")))
    ranks.append(entry)
  }
  body.replaceChildren(cardelement(card, null, true))
  if (!currentkeys.has(card.key)) body.append(node("p", "", "retired card"))
  if (card.levelid != null) body.append(node("p", "", (card.server === "19gdps" ? "1.9 GDPS id " : "level id ") + card.levelid))
  body.append(node("p", "", format.format(saved?.count ?? 0) + " owned · " + format.format(saved?.foil ?? 0) + " foil"))
  if (ranks.childElementCount) body.append(ranks)
  select("favorite").setAttribute("aria-pressed", String(Boolean(saved?.favorite)))
  select("favoriteicon").src = saved?.favorite ? "assets/star.webp" : "assets/star-off.webp"
  gold(select("favorite").querySelector("gold"), saved?.favorite ? "remove favorite" : "favorite")
  if (!dialog.open) showdialog(dialog)
}

/*//////////////////////////////////////////////////////////////////////*/

select("categoryselect").addEventListener("click", showpicker)
for (const link of document.querySelectorAll(".sourcelinks a[data-list]")) link.prepend(listicon(link.dataset.list))
for (const dialog of document.querySelectorAll(".gddialog")) {
  if ("ariaLabelledByElements" in dialog) dialog.ariaLabelledByElements = [dialog.querySelector("h2")]
}
for (const eventname of ["click", "focusin"]) {
  document.addEventListener(eventname, event => {
    if (!select("categorymenu").hidden && !event.target.closest(".packpicker")) closepicker()
  })
}
select("openpack").addEventListener("click", openpack)
select("viewpacks").addEventListener("click", () => changeview("packs"))
select("viewcollection").addEventListener("click", () => changeview("collection"))
select("loadretry").addEventListener("click", start)
select("opensources").addEventListener("click", () => showdialog(select("sourcesdialog")))
select("openrefresh").addEventListener("click", () => showdialog(select("refreshdialog")))
select("confirmrefresh").addEventListener("click", manualrefresh)
for (const name of ["cardsearch", "cardfilter", "cardsort"]) {
  select(name).addEventListener("input", () => {
    index = 0
    redraw()
  })
}
const directions = [
  ["previouscard", "ArrowLeft", stepcard, -1], ["nextcard", "ArrowRight", stepcard, 1],
  ["previouscategory", "ArrowUp", stepcategory, -1], ["nextcategory", "ArrowDown", stepcategory, 1]
]
for (const [name, , action, amount] of directions) {
  select(name).addEventListener("click", () => action(amount))
}
document.addEventListener("keydown", event => {
  const menu = select("categorymenu")
  if (!menu.hidden) {
    if (event.key === "Escape") {
      event.preventDefault()
      closepicker(true)
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault()
      const buttons = [...menu.querySelectorAll(".packchoice")]
      const amount = event.key === "ArrowUp" ? -1 : 1
      buttons[(buttons.indexOf(document.activeElement) + amount + buttons.length) % buttons.length]?.focus()
    }
    return
  }
  if (loading || event.altKey || event.ctrlKey || event.metaKey ||
    event.target.closest?.("input, select, textarea, [contenteditable], dialog") ||
    document.querySelector(".gddialog[open]")) return
  const direction = directions.find(([, key]) => key === event.key)
  if (!direction) return
  event.preventDefault()
  direction[2](direction[3])
})
select("favorite").addEventListener("click", async () => {
  if (favoriting || !selected) return
  favoriting = true
  const card = selected
  try {
    merge(await togglefavorite(database, card))
    if (select("carddialog").open && selected === card) details(card)
    if (mode === "collection") redraw(card.key)
  } catch {
    gold(select("favorite").querySelector("gold"), "retry favorite")
  } finally {
    favoriting = false
  }
})
window.addEventListener("offline", () => { if (data) connection() })
window.addEventListener("online", () => { if (data) { connection(); void refresh() } })
window.addEventListener("pageshow", async event => {
  if (!event.persisted || !database) return
  collection = await readcollection(database)
  if (mode === "collection") redraw(matches[index]?.key)
  void refresh()
})
void start()
