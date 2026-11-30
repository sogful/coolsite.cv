import {searchmusic} from "./search.js"
import {timeline, maxoffset} from "./timeline.js"
import {schedule, wave, download} from "./audio.js"
import {stemcontrols} from "./stems.js"
import {floating} from "./windows.js"

const get = selector => document.querySelector(selector)
const tracks = []
let context
let sources = []
let playing = false
let position = 0
let started = 0
let rendering = false
const undo = []
const redo = []
const searchwindow = floating(get(".searchwindow"))
const stemwindow = floating(get(".stemwindow"))
const creditswindow = floating(get(".creditswindow"))
let selected
let inspected

function element(tag, text = "", classname = "") {
    const node = document.createElement(tag)
    node.textContent = text
    node.className = classname
    return node
}

function button(text, action) {
    const node = element("button", text, "btn")
    node.type = "button"
    node.addEventListener("click", action)
    return node
}

function link(text, url) {
    const node = element("a", text)
    node.href = url
    node.target = "_blank"
    node.rel = "noreferrer"
    return node
}

/*//////////////////////////////////////////////////////////////////////*/

const duration = () => Math.max(0, ...tracks.map(track => track.offset + (track.end - track.start) / track.rate))
const clock = time => Math.floor(time / 60) + ":" + String(Math.floor(time % 60)).padStart(2, "0")
const current = () => playing ? Math.max(position, context.currentTime - started) : position
const arrangement = timeline({get, element, duration, seek: time => changed(() => { position = Math.min(time, duration()) }, false)})

function refresh() {
    const length = duration()
    const time = Math.min(length, current())
    arrangement.position(time)
    get(".seek").max = length
    get(".seek").value = time
    get(".time").textContent = clock(time) + " / " + clock(length)
    get(".play").textContent = playing ? "pause" : "play"
    get(".empty").hidden = tracks.length > 0
    get('[data-command="export"]').disabled = !length || rendering
    get('[data-command="undo"]').disabled = !undo.length
    get('[data-command="redo"]').disabled = !redo.length
    for (const selector of [".play", ".stop", ".seek", ".export"]) {
        get(selector).disabled = !length || (selector === ".export" && rendering)
    }
}

function halt(time = current()) {
    position = Math.min(time, duration())
    playing = false
    for (const source of sources) source.stop()
    sources = []
    refresh()
}

function start() {
    if (!duration()) return
    if (position >= duration()) position = 0
    const when = context.currentTime + 0.025
    sources = schedule(context, context.destination, tracks, position, when)
    started = when - position
    playing = true
    refresh()
}

function snapshot() {
    return tracks.map(track => {
        const {start, end, offset, rate, pan, volume, muted, curve} = track
        return {track, state: {start, end, offset, rate, pan, volume, muted, curve: [...curve]}}
    })
}

function restore(from, to) {
    if (!from.length) return
    to.push(snapshot())
    const states = from.pop()
    changed(() => {
        const next = states.map(entry => entry.track)
        const structure = next.length !== tracks.length || next.some((track, index) => track !== tracks[index])
        if (structure) {
            for (const track of tracks) {
                if (!next.includes(track)) detach(track)
                else track.view.remove()
            }
            tracks.splice(0, tracks.length, ...next)
        }
        for (const {track, state} of states) {
            Object.assign(track, state, {curve: [...state.curve]})
            track.view.sync()
            if (structure) track.view.mount()
        }
    }, false)
}

function detach(track) {
    track.cancel?.()
    track.view.remove()
    if (selected === track) {
        get(".stembody").replaceChildren(element("p", "add an audio track to separate its stems.", "hint"))
        selected = null
    }
}

function inspect(track) {
    inspected = track
    get(".inspector").hidden = !track
    for (const entry of tracks) entry.view.inspect(entry === track)
    arrangement.select(track)
}

function changed(action, record = true) {
    const previous = record ? snapshot() : null
    const resume = playing
    if (resume) halt()
    action()
    if (previous) {
        undo.push(previous)
        if (undo.length > 30) undo.shift()
        redo.length = 0
    }
    if (!selected) tracks.find(track => track.openstems)?.openstems()
    inspect(tracks.includes(inspected) ? inspected : tracks[0])
    arrangement.layout()
    position = Math.min(position, duration())
    if (resume && position < duration()) start()
    refresh()
}

get(".play").addEventListener("click", async () => {
    if (playing) return halt()
    try {
        await context.resume()
        if (!playing) start()
    } catch (error) {
        get(".status").textContent = error.message
    }
})
get(".stop").addEventListener("click", () => halt(0))
get(".seek").addEventListener("input", event => {
    const target = event.target.valueAsNumber
    changed(() => { position = target }, false)
})
function tick() {
    if (playing) {
        if (current() >= duration()) halt(duration())
        else refresh()
    }
    requestAnimationFrame(tick)
}
requestAnimationFrame(tick)

get(".export").addEventListener("click", async () => {
    rendering = true
    refresh()
    get(".status").textContent = "rendering mix..."
    try {
        const rate = 44100
        const offline = new OfflineAudioContext(2, Math.ceil(duration() * rate), rate)
        schedule(offline, offline.destination, tracks, 0, 0)
        download(wave(await offline.startRendering(), true), "mashup.wav")
        get(".status").textContent = "wav exported"
    } catch (error) {
        get(".status").textContent = "export failed: " + error.message
    } finally {
        rendering = false
        refresh()
    }
})

/*//////////////////////////////////////////////////////////////////////*/

async function decode(blob) {
    context ||= new AudioContext()
    try {
        return await context.decodeAudioData(await blob.arrayBuffer())
    } catch {
        throw new Error("this browser could not decode the audio file")
    }
}

function numberfield(name, min, max, value, change, sync) {
    const label = element("label", name)
    const input = element("input")
    input.type = "number"
    input.min = min
    input.max = max
    input.step = "0.01"
    const update = () => { input.value = Number(value().toFixed(3)) }
    sync.push(update)
    update()
    input.addEventListener("change", () => {
        if (Number.isFinite(input.valueAsNumber)) change(Math.max(min, Math.min(max, input.valueAsNumber)))
        update()
    })
    label.append(input)
    return label
}

function add(name, buffer, blob, caption = "", parent = null) {
    const track = {
        buffer, blob, start: parent?.start ?? 0, end: Math.min(parent?.end ?? buffer.duration, buffer.duration),
        offset: parent?.offset ?? 0, rate: parent?.rate ?? 1, pan: parent?.pan ?? 0,
        volume: parent?.volume ?? 1, muted: false, curve: [1, 1, 1]
    }
    if (track.start >= track.end) track.start = 0
    const card = element("article", "", "track")
    const header = element("div", "", "row")
    const mute = element("label", "mute")
    const checkbox = element("input")
    checkbox.type = "checkbox"
    checkbox.addEventListener("change", () => changed(() => { track.muted = checkbox.checked }))
    mute.prepend(checkbox)
    header.append(element("h3", name, "grow"), mute, button("remove", () => changed(() => {
        tracks.splice(tracks.indexOf(track), 1)
        detach(track)
    })))
    const sync = [() => { checkbox.checked = track.muted }]
    const fields = element("div", "", "params")
    const geometry = [
        ["position (s)", "offset", 0, maxoffset], ["trim in (s)", "start", 0, buffer.duration],
        ["trim out (s)", "end", 0, buffer.duration], ["speed", "rate", 0.25, 4],
        ["volume", "volume", 0, 2], ["pan", "pan", -1, 1]
    ]
    for (const [label, key, min, max] of geometry) {
        fields.append(numberfield(label, min, max, () => track[key], value => changed(() => {
            if (key === "start") value = Math.min(value, track.end - Math.min(0.001, track.end))
            if (key === "end") value = Math.max(value, Math.min(buffer.duration, track.start + 0.001))
            track[key] = value
        }), sync))
    }
    const automation = element("details")
    const curve = element("div", "", "params")
    for (const [index, title] of ["start", "middle", "end"].entries()) {
        curve.append(numberfield(title, 0, 2, () => track.curve[index], value => changed(() => {
            track.curve[index] = value
        }), sync))
    }
    automation.append(element("summary", "volume curve"), curve)
    card.append(header, element("span", [clock(buffer.duration), caption].filter(Boolean).join(" · "), "caption hint"), fields, automation)
    if (!parent) {
        track.openstems = (focus = false) => {
            track.stems ||= stemcontrols({track, name, element, link, button, decode, add, wave, download, muted: () => {
                changed(() => {
                    track.muted = true
                    track.view.sync()
                })
            }})
            selected = track
            get(".stembody").replaceChildren(track.stems)
            if (focus) stemwindow.show(track.stems.querySelector("button"))
        }
        header.append(button("separate stems", () => track.openstems(true)))
    }
    track.view = {
        sync() {
            for (const update of sync) update()
        },
        remove() {
            arrangement.remove(track)
            card.remove()
        },
        inspect(value) {
            card.hidden = !value
        },
        mount() {
            arrangement.add(track, name, {inspect: () => inspect(track), move: offset => changed(() => {
                track.offset = offset
                track.view.sync()
            })})
            get(".tracks").append(card)
        }
    }
    changed(() => {
        tracks.push(track)
        track.view.mount()
        inspected = track
    })
    if (tracks.length === 1) arrangement.fit()
}

async function local(files) {
    for (const file of files) {
        get(".status").textContent = "loading " + file.name + "..."
        try {
            add(file.name, await decode(file), file, "local file")
            get(".status").textContent = "added " + file.name
        } catch (error) {
            get(".status").textContent = file.name + ": " + error.message
        }
    }
}

get(".files").addEventListener("change", event => {
    local([...event.target.files])
    event.target.value = ""
})
for (const zone of [get(".timeline")]) {
    zone.addEventListener("dragover", event => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        zone.classList.add("over")
    })
    zone.addEventListener("dragleave", event => {
        if (!zone.contains(event.relatedTarget)) zone.classList.remove("over")
    })
    zone.addEventListener("drop", event => {
        event.preventDefault()
        zone.classList.remove("over")
        local([...event.dataTransfer.files])
    })
}

/*//////////////////////////////////////////////////////////////////////*/

searchmusic({get, element, button, link, decode, add})

const commands = {
    upload: () => get(".files").click(),
    search: () => searchwindow.show(get(".query")),
    export: () => get(".export").click(),
    undo: () => restore(undo, redo),
    redo: () => restore(redo, undo),
    fit: () => get(".fit").click(),
    credits: () => creditswindow.show()
}
const menus = [...document.querySelectorAll(".menu")]

function closemenus(except) {
    for (const menu of menus) if (menu !== except) menu.open = false
}

document.addEventListener("click", event => {
    const command = event.target.closest("[data-command]")
    if (command) {
        const menu = command.closest(".menu")
        closemenus()
        menu?.querySelector("summary").focus()
        commands[command.dataset.command]()
        return
    }
    closemenus(event.target.closest(".menu"))
})

document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented) {
        const menu = menus.find(menu => menu.open)
        closemenus()
        menu?.querySelector("summary").focus()
    }
    if (event.defaultPrevented || event.target.closest("input, textarea, select, [contenteditable]")) return
    if (event.code === "Space" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
        && !event.target.closest("button, a, summary") && !get(".play").disabled) {
        event.preventDefault()
        if (!event.repeat) get(".play").click()
        return
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return
    const key = event.key.toLowerCase()
    if (key !== "z" && key !== "y") return
    event.preventDefault()
    if (key === "y" || event.shiftKey) commands.redo()
    else commands.undo()
})